import hashlib
from datetime import timedelta

from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from database.connection import Base
import database.models  # noqa: F401  (registers every table on Base)

# Columns added after the first release. create_all() only creates missing tables, never missing
# columns, so existing databases (SQLite or Postgres) get them added here, idempotently.
_NEW_COLUMNS = {
    "users": [
        ("email_verified", "BOOLEAN NOT NULL DEFAULT FALSE"),
    ],
    "problems": [
        ("companies", "VARCHAR DEFAULT '[]'"),
        ("status", "VARCHAR DEFAULT 'published'"),
        ("collections", "VARCHAR DEFAULT '[]'"),
    ],
    "coding_assessments": [
        ("candidate_email", "VARCHAR"),
        ("aptitude_question_ids", "VARCHAR NOT NULL DEFAULT '[]'"),
        ("started_at", "TIMESTAMP"),
        ("guidelines_accepted_at", "TIMESTAMP"),
        ("current_section", "VARCHAR"),
        ("current_problem_index", "INTEGER NOT NULL DEFAULT 0"),
        ("section_started_at", "TIMESTAMP"),
        ("integrity_violation_count", "INTEGER NOT NULL DEFAULT 0"),
        ("proctor_events", "VARCHAR NOT NULL DEFAULT '[]'"),
        ("cancelled_at", "TIMESTAMP"),
    ],
}


def ensure_columns(engine) -> None:
    inspector = inspect(engine)
    with engine.begin() as conn:
        for table, columns in _NEW_COLUMNS.items():
            if table not in inspector.get_table_names():
                continue
            existing = {c["name"] for c in inspector.get_columns(table)}
            for name, ddl in columns:
                if name in existing:
                    continue
                # IF NOT EXISTS makes two instances starting together safe on Postgres.
                guard = "IF NOT EXISTS " if engine.dialect.name == "postgresql" else ""
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {guard}{name} {ddl}"))


def init_schema(engine) -> None:
    """Create missing tables and add columns introduced after the first release. Safe to call repeatedly."""
    Base.metadata.create_all(bind=engine)
    ensure_columns(engine)


def import_legacy_playlogix_key(engine, legacy_key: str) -> None:
    """Import the configured API key once so deployments keep working with managed auth."""
    if not legacy_key:
        return

    from database.models import IntegrationToken, IntegrationTokenImport, utcnow

    db = Session(bind=engine)
    try:
        marker_id = "playlogix-api-key-v1"
        if db.query(IntegrationTokenImport).filter_by(id=marker_id).first():
            return

        now = utcnow()
        db.add(IntegrationToken(
            id="legacy-playlogix-key",
            name="Legacy PlayLogix API key",
            key_hash=hashlib.sha256(legacy_key.encode()).hexdigest(),
            key_prefix="legacy",
            created_by="system:legacy-import",
            created_at=now,
            expires_at=now + timedelta(days=365),
            request_limit=100_000,
            request_count=0,
        ))
        db.add(IntegrationTokenImport(id=marker_id, imported_at=now))
        db.commit()
    except IntegrityError:
        # Multiple API workers may perform the one-time import at startup.
        db.rollback()
    finally:
        db.close()
