import hashlib
import json
import re
import secrets
from collections import Counter
from datetime import datetime, timezone
from typing import List, Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, status
from pydantic import AnyHttpUrl, BaseModel, Field
from sqlalchemy.orm import Session

from config.settings import settings
from database.connection import get_db
from database.models import CodingAssessment, IntegrationToken, Problem, User, utcnow
from core.assessment_sessions import (
    MAX_INTEGRITY_VIOLATIONS,
    apply_elapsed_time,
    advance_assessment,
    problem_ids,
    section_deadline,
)
from core.aptitude_questions import (
    APTITUDE_QUESTION_COUNT,
    LEGACY_APTITUDE_QUESTION_IDS,
    aptitude_answer_key,
    aptitude_question_ids,
    is_valid_aptitude_question_ids,
    public_aptitude_questions,
)
from core.assessments import record_aptitude_score
from core.security import get_current_user
from core.webhooks import deliver_result_webhook, result_payload, validate_public_webhook_url

router = APIRouter(prefix="/api/integrations/v1", tags=["integrations"])
admin_router = APIRouter(prefix="/api/admin/integration-tokens", tags=["admin integrations"])


class CreateAssessment(BaseModel):
    candidate_id: str = Field(min_length=1, max_length=200, strip_whitespace=True)
    candidate_name: str = Field(min_length=1, max_length=200, strip_whitespace=True)
    candidate_email: str = Field(min_length=3, max_length=320, strip_whitespace=True)
    difficulty_level: Literal["easy", "medium", "hard"]
    dsa_count: int = Field(default=2, ge=1, le=10)
    aptitude: bool
    callback_url: Optional[AnyHttpUrl] = None


class AptitudeSubmission(BaseModel):
    answers: List[int] = Field(min_items=5, max_items=5)


class StartAssessmentRequest(BaseModel):
    guidelines_accepted: Literal[True]


class IntegrityViolation(BaseModel):
    event_id: str = Field(min_length=8, max_length=80)
    event_type: Literal["page_refresh", "tab_hidden", "fullscreen_exit"]


class CreateIntegrationToken(BaseModel):
    name: str = Field(min_length=1, max_length=120, strip_whitespace=True)
    request_limit: int = Field(ge=1, le=1_000_000_000)
    expires_at: datetime


class UpdateIntegrationToken(BaseModel):
    request_limit: Optional[int] = Field(default=None, ge=1, le=1_000_000_000)
    expires_at: Optional[datetime] = None


def _candidate_assessment(db: Session, assessment_id: str, candidate: User, *, lock: bool = False) -> CodingAssessment:
    query = db.query(CodingAssessment).filter(CodingAssessment.id == assessment_id)
    if lock:
        query = query.with_for_update()
    assessment = query.first()
    if not assessment:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    if not candidate.email_verified:
        raise HTTPException(status_code=403, detail="Verify your PlayLogix account email before opening this assessment.")
    if assessment.candidate_user_id and assessment.candidate_user_id != candidate.id:
        raise HTTPException(status_code=409, detail="This assessment is bound to another candidate account.")
    if assessment.candidate_email and assessment.candidate_email.casefold() != (candidate.email or "").strip().casefold():
        raise HTTPException(status_code=403, detail="Sign in with the email address invited to this assessment.")
    return assessment


def _json_value(value: Optional[str], fallback):
    try:
        return json.loads(value) if value else fallback
    except (TypeError, ValueError):
        return fallback


def _assessment_session(db: Session, assessment: CodingAssessment, candidate: User) -> dict:
    if apply_elapsed_time(assessment):
        db.commit()
    deadline = section_deadline(assessment)
    remaining = max(0, int((deadline - utcnow()).total_seconds() + 0.999)) if deadline else None
    question = None
    aptitude_questions = []
    if assessment.status == "in_progress" and assessment.current_section == "coding":
        ids = problem_ids(assessment)
        if assessment.current_problem_index < len(ids):
            problem = db.query(Problem).filter(Problem.id == ids[assessment.current_problem_index]).first()
            if problem:
                question = {
                    "id": problem.id,
                    "problem_key": problem.problem_key,
                    "title": problem.title,
                    "difficulty": problem.difficulty,
                    "target_function": problem.target_function,
                    "description": problem.description,
                    "examples": _json_value(problem.examples, []),
                    "constraints": _json_value(problem.constraints, []),
                    "starter_code": _json_value(problem.starter_code, {}),
                }
    if assessment.aptitude and assessment.current_section == "aptitude":
        selected_aptitude_ids = _json_value(assessment.aptitude_question_ids, [])
        if not is_valid_aptitude_question_ids(selected_aptitude_ids):
            selected_aptitude_ids = LEGACY_APTITUDE_QUESTION_IDS.copy()
            assessment.aptitude_question_ids = json.dumps(selected_aptitude_ids)
            db.commit()
        aptitude_questions = public_aptitude_questions(selected_aptitude_ids)
    return {
        "assessment_id": assessment.id,
        "candidate_name": assessment.candidate_name,
        "candidate_email": candidate.email,
        "status": assessment.status,
        "current_section": assessment.current_section,
        "current_problem_index": assessment.current_problem_index,
        "question_count": len(problem_ids(assessment)),
        "question": question,
        "deadline_at": deadline.isoformat() + "Z" if deadline else None,
        "remaining_seconds": remaining,
        "aptitude": assessment.aptitude,
        "aptitude_questions": aptitude_questions,
        "aptitude_completed": assessment.aptitude_score is not None,
        "integrity_violation_count": assessment.integrity_violation_count,
        "max_integrity_violations": MAX_INTEGRITY_VIOLATIONS,
    }


def _queue_completion_webhook(background_tasks: BackgroundTasks, assessment: CodingAssessment, was_completed: bool) -> None:
    if not was_completed and assessment.status == "completed" and assessment.callback_url:
        background_tasks.add_task(deliver_result_webhook, assessment.callback_url, result_payload(assessment))


def require_playlogix_key(
    authorization: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
) -> None:
    scheme, _, supplied_key = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not supplied_key:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API credentials.")

    key_hash = hashlib.sha256(supplied_key.encode()).hexdigest()
    token = db.query(IntegrationToken).filter(IntegrationToken.key_hash == key_hash).first()
    now = utcnow()
    if not token or token.revoked_at is not None or token.expires_at <= now:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired API credentials.")

    # The conditional update is the quota gate: concurrent requests cannot spend the same last request.
    updated = (
        db.query(IntegrationToken)
        .filter(
            IntegrationToken.id == token.id,
            IntegrationToken.revoked_at.is_(None),
            IntegrationToken.expires_at > now,
            IntegrationToken.request_count < IntegrationToken.request_limit,
        )
        .update({
            IntegrationToken.request_count: IntegrationToken.request_count + 1,
            IntegrationToken.last_used_at: now,
        }, synchronize_session=False)
    )
    if not updated:
        db.expire_all()
        token = db.query(IntegrationToken).filter(IntegrationToken.id == token.id).first()
        if token and token.revoked_at is None and token.expires_at > now and token.request_count >= token.request_limit:
            raise HTTPException(status_code=429, detail="API token request limit has been reached.")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired API credentials.")
    db.commit()


def _require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required.")
    return user


def _admin_token(token: IntegrationToken) -> dict:
    return {
        "id": token.id,
        "name": token.name,
        "key_prefix": token.key_prefix,
        "created_by": token.created_by,
        "created_at": token.created_at.isoformat() + "Z",
        "expires_at": token.expires_at.isoformat() + "Z",
        "revoked_at": token.revoked_at.isoformat() + "Z" if token.revoked_at else None,
        "request_limit": token.request_limit,
        "request_count": token.request_count,
        "last_used_at": token.last_used_at.isoformat() + "Z" if token.last_used_at else None,
    }


def _parse_expiry(value: datetime) -> datetime:
    if value.tzinfo is None:
        raise HTTPException(status_code=422, detail="expires_at must include a timezone.")
    expiry = value.astimezone(timezone.utc).replace(tzinfo=None)
    if expiry <= utcnow():
        raise HTTPException(status_code=422, detail="expires_at must be in the future.")
    return expiry


def _select_rotating_aptitude_ids(db: Session) -> list[str]:
    usage = Counter()
    for (raw_ids,) in db.query(CodingAssessment.aptitude_question_ids).filter(CodingAssessment.aptitude.is_(True)).all():
        prior_ids = _json_value(raw_ids, [])
        if not is_valid_aptitude_question_ids(prior_ids):
            prior_ids = LEGACY_APTITUDE_QUESTION_IDS
        for question_id in prior_ids:
            usage[question_id] += 1
    candidates = aptitude_question_ids()
    secrets.SystemRandom().shuffle(candidates)
    candidates.sort(key=lambda question_id: usage[question_id])
    return candidates[:APTITUDE_QUESTION_COUNT]


@admin_router.get("")
def list_integration_tokens(db: Session = Depends(get_db), _: User = Depends(_require_admin)):
    tokens = db.query(IntegrationToken).order_by(IntegrationToken.created_at.desc()).all()
    return [_admin_token(token) for token in tokens]


@admin_router.post("", status_code=201)
def create_integration_token(
    request: CreateIntegrationToken,
    db: Session = Depends(get_db),
    admin: User = Depends(_require_admin),
):
    secret = "plx_live_" + secrets.token_urlsafe(32)
    now = utcnow()
    token = IntegrationToken(
        id=str(uuid4()),
        name=request.name,
        key_hash=hashlib.sha256(secret.encode()).hexdigest(),
        key_prefix=secret[:16],
        created_by=admin.email,
        created_at=now,
        expires_at=_parse_expiry(request.expires_at),
        request_limit=request.request_limit,
        request_count=0,
    )
    db.add(token)
    db.commit()
    return {**_admin_token(token), "token": secret}


@admin_router.patch("/{token_id}")
def update_integration_token(
    token_id: str,
    request: UpdateIntegrationToken,
    db: Session = Depends(get_db),
    _: User = Depends(_require_admin),
):
    token = db.query(IntegrationToken).filter(IntegrationToken.id == token_id).first()
    if not token:
        raise HTTPException(status_code=404, detail="API token not found.")
    updates = request.dict(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=422, detail="Provide a request_limit or expires_at to update.")
    if "request_limit" in updates:
        token.request_limit = updates["request_limit"]
    if "expires_at" in updates:
        if updates["expires_at"] is None:
            raise HTTPException(status_code=422, detail="expires_at cannot be cleared.")
        token.expires_at = _parse_expiry(updates["expires_at"])
    db.commit()
    return _admin_token(token)


@admin_router.post("/{token_id}/revoke")
def revoke_integration_token(
    token_id: str,
    db: Session = Depends(get_db),
    _: User = Depends(_require_admin),
):
    token = db.query(IntegrationToken).filter(IntegrationToken.id == token_id).first()
    if not token:
        raise HTTPException(status_code=404, detail="API token not found.")
    if token.revoked_at is None:
        token.revoked_at = utcnow()
        db.commit()
    return _admin_token(token)


@router.post("/assessments", dependencies=[Depends(require_playlogix_key)])
def create_assessment(request: CreateAssessment, db: Session = Depends(get_db)):
    candidate_email = request.candidate_email.casefold() if request.candidate_email else None
    if not candidate_email or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", candidate_email):
        raise HTTPException(status_code=422, detail="candidate_email must be a valid email address.")
    callback_url = str(request.callback_url) if request.callback_url else None
    if callback_url:
        if not settings.PLAYLOGIX_WEBHOOK_SECRET:
            raise HTTPException(status_code=503, detail="Webhook delivery is not configured.")
        validate_public_webhook_url(callback_url)

    difficulty = request.difficulty_level.title()
    problems = (
        db.query(Problem)
        .filter(Problem.status != "draft", Problem.difficulty.ilike(difficulty))
        .order_by(Problem.id)
        .all()
    )
    if len(problems) < request.dsa_count:
        raise HTTPException(status_code=422, detail=f"Not enough published {difficulty} problems to create this assessment.")

    problem_usage = Counter()
    for (raw_ids,) in db.query(CodingAssessment.problem_ids).filter(CodingAssessment.difficulty.ilike(difficulty)).all():
        for problem_id in _json_value(raw_ids, []):
            try:
                problem_usage[int(problem_id)] += 1
            except (TypeError, ValueError):
                continue
    secrets.SystemRandom().shuffle(problems)
    problems.sort(key=lambda problem: problem_usage[problem.id])
    selected = problems[:request.dsa_count]
    selected_aptitude_ids = _select_rotating_aptitude_ids(db) if request.aptitude else []
    assessment_id = f"plx-{secrets.token_urlsafe(18)}"
    assessment = CodingAssessment(
        id=assessment_id,
        candidate_id=request.candidate_id.strip(),
        candidate_name=request.candidate_name.strip(),
        candidate_email=candidate_email,
        difficulty=difficulty,
        dsa_count=request.dsa_count,
        aptitude=request.aptitude,
        callback_url=callback_url,
        problem_ids=json.dumps([problem.id for problem in selected]),
        aptitude_question_ids=json.dumps(selected_aptitude_ids),
        current_problem_index=0,
        integrity_violation_count=0,
        proctor_events="[]",
    )
    db.add(assessment)
    db.commit()

    # The existing workspace requires a PlayLogix account. Its auth redirect preserves this URL.
    assessment_link = f"{settings.PLAYLOGIX_APP_URL}/assessment/{assessment_id}"
    return {"provider_assessment_id": assessment_id, "assessment_link": assessment_link}


@router.get("/assessments/{assessment_id}/results", dependencies=[Depends(require_playlogix_key)])
def get_assessment_results(assessment_id: str, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    assessment = db.query(CodingAssessment).filter(CodingAssessment.id == assessment_id).first()
    if not assessment:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    was_completed = assessment.status == "completed"
    if apply_elapsed_time(assessment):
        db.commit()
    _queue_completion_webhook(background_tasks, assessment, was_completed)

    result = {
        "assessment_id": assessment.id,
        "candidate_id": assessment.candidate_id,
        "candidate_email": assessment.candidate_email,
        "status": assessment.status,
        "integrity_violation_count": assessment.integrity_violation_count,
    }
    if assessment.status == "completed":
        return {**result_payload(assessment), "integrity_violation_count": assessment.integrity_violation_count}
    return result


@router.get("/assessment-links/{assessment_id}")
def get_candidate_assessment(
    assessment_id: str,
    db: Session = Depends(get_db),
    candidate: User = Depends(get_current_user),
):
    assessment = _candidate_assessment(db, assessment_id, candidate)
    return {
        "status": assessment.status,
        "aptitude": assessment.aptitude,
        "candidate_name": assessment.candidate_name,
        "aptitude_completed": assessment.aptitude_score is not None,
        "integrity_violation_count": assessment.integrity_violation_count,
    }


@router.get("/assessment-links/{assessment_id}/session")
def get_assessment_session(
    assessment_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    candidate: User = Depends(get_current_user),
):
    assessment = _candidate_assessment(db, assessment_id, candidate, lock=True)
    if assessment.status == "pending":
        active_other = db.query(CodingAssessment).filter(
            CodingAssessment.candidate_user_id == candidate.id,
            CodingAssessment.status == "in_progress",
            CodingAssessment.id != assessment.id,
        ).first()
        if active_other:
            raise HTTPException(status_code=409, detail="Finish your active assessment before opening another.")
        if assessment.candidate_user_id is None:
            db.query(CodingAssessment).filter(
                CodingAssessment.id == assessment.id,
                CodingAssessment.status == "pending",
                CodingAssessment.candidate_user_id.is_(None),
            ).update({CodingAssessment.candidate_user_id: candidate.id}, synchronize_session=False)
            db.commit()
            db.refresh(assessment)
            if assessment.candidate_user_id != candidate.id:
                raise HTTPException(status_code=409, detail="This assessment was claimed by another candidate account.")
    was_completed = assessment.status == "completed"
    session = _assessment_session(db, assessment, candidate)
    _queue_completion_webhook(background_tasks, assessment, was_completed)
    return session


@router.post("/assessment-links/{assessment_id}/start")
def start_candidate_assessment(
    assessment_id: str,
    request: StartAssessmentRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    candidate: User = Depends(get_current_user),
):
    if not request.guidelines_accepted:
        raise HTTPException(status_code=422, detail="Accept the assessment guidelines before starting.")
    assessment = _candidate_assessment(db, assessment_id, candidate, lock=True)
    if assessment.status == "pending":
        active_other = (
            db.query(CodingAssessment)
            .filter(
                CodingAssessment.candidate_user_id == candidate.id,
                CodingAssessment.status == "in_progress",
                CodingAssessment.id != assessment.id,
            )
            .first()
        )
        if active_other:
            raise HTTPException(status_code=409, detail="Finish your active assessment before starting another.")
        assessment.candidate_user_id = candidate.id
        assessment.started_at = utcnow()
        assessment.guidelines_accepted_at = assessment.started_at
        assessment.current_section = "coding"
        assessment.current_problem_index = 0
        assessment.section_started_at = assessment.started_at
        assessment.status = "in_progress"
        db.commit()
    elif assessment.status not in ("in_progress", "completed", "cancelled"):
        raise HTTPException(status_code=409, detail="This assessment cannot be started.")
    was_completed = assessment.status == "completed"
    session = _assessment_session(db, assessment, candidate)
    _queue_completion_webhook(background_tasks, assessment, was_completed)
    return session


@router.post("/assessment-links/{assessment_id}/integrity-violations")
def record_integrity_violation(
    assessment_id: str,
    violation: IntegrityViolation,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    candidate: User = Depends(get_current_user),
):
    assessment = _candidate_assessment(db, assessment_id, candidate, lock=True)
    was_completed = assessment.status == "completed"
    if apply_elapsed_time(assessment):
        db.commit()
        session = _assessment_session(db, assessment, candidate)
        _queue_completion_webhook(background_tasks, assessment, was_completed)
        return session
    if assessment.status != "in_progress":
        return _assessment_session(db, assessment, candidate)

    events = _json_value(assessment.proctor_events, [])
    if any(event.get("event_id") == violation.event_id for event in events):
        return _assessment_session(db, assessment, candidate)

    now = utcnow()
    events.append({"event_id": violation.event_id, "type": violation.event_type, "at": now.isoformat() + "Z"})
    assessment.proctor_events = json.dumps(events[-MAX_INTEGRITY_VIOLATIONS:])
    assessment.integrity_violation_count += 1
    if assessment.integrity_violation_count >= MAX_INTEGRITY_VIOLATIONS:
        assessment.status = "cancelled"
        assessment.cancelled_at = now
        assessment.current_section = None
        assessment.section_started_at = None
    db.commit()
    return _assessment_session(db, assessment, candidate)


@router.post("/assessment-links/{assessment_id}/advance")
def advance_candidate_assessment(
    assessment_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    candidate: User = Depends(get_current_user),
):
    assessment = _candidate_assessment(db, assessment_id, candidate, lock=True)
    was_completed = assessment.status == "completed"
    if apply_elapsed_time(assessment):
        db.commit()
        session = _assessment_session(db, assessment, candidate)
        _queue_completion_webhook(background_tasks, assessment, was_completed)
        return session
    if assessment.status != "in_progress":
        return _assessment_session(db, assessment, candidate)
    if assessment.current_section != "coding":
        raise HTTPException(status_code=409, detail="The coding section is no longer active.")

    advance_assessment(assessment)
    db.commit()
    session = _assessment_session(db, assessment, candidate)
    _queue_completion_webhook(background_tasks, assessment, was_completed)
    return session


@router.post("/assessment-links/{assessment_id}/aptitude")
def submit_candidate_aptitude(
    assessment_id: str,
    submission: AptitudeSubmission,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    candidate: User = Depends(get_current_user),
):
    assessment = _candidate_assessment(db, assessment_id, candidate, lock=True)
    was_completed = assessment.status == "completed"
    if apply_elapsed_time(assessment):
        db.commit()
        _queue_completion_webhook(background_tasks, assessment, was_completed)
    if assessment.status != "in_progress" or assessment.current_section != "aptitude":
        raise HTTPException(status_code=409, detail="The aptitude section is not active or its time has expired.")
    if not assessment.aptitude:
        raise HTTPException(status_code=409, detail="This assessment has no aptitude section.")
    if assessment.aptitude_score is not None:
        raise HTTPException(status_code=409, detail="Aptitude answers have already been submitted.")
    if any(answer < 0 or answer > 3 for answer in submission.answers):
        raise HTTPException(status_code=422, detail="Each answer must select one of the four options.")

    selected_aptitude_ids = _json_value(assessment.aptitude_question_ids, [])
    if not is_valid_aptitude_question_ids(selected_aptitude_ids):
        raise HTTPException(status_code=409, detail="This assessment's aptitude questions are unavailable.")
    try:
        answer_key = aptitude_answer_key(selected_aptitude_ids)
    except KeyError as error:
        raise HTTPException(status_code=409, detail="This assessment's aptitude questions are unavailable.") from error
    correct = sum(answer == expected for answer, expected in zip(submission.answers, answer_key))
    score = round(correct * 100 / len(answer_key))
    record_aptitude_score(assessment, score)
    advance_assessment(assessment)
    db.commit()
    session = _assessment_session(db, assessment, candidate)
    _queue_completion_webhook(background_tasks, assessment, was_completed)
    return session


@router.post("/assessment-links/{assessment_id}/complete")
def complete_candidate_assessment(
    assessment_id: str,
    db: Session = Depends(get_db),
    candidate: User = Depends(get_current_user),
):
    assessment = _candidate_assessment(db, assessment_id, candidate)
    if assessment.status != "completed":
        raise HTTPException(status_code=409, detail="Complete each timed assessment section before finishing.")
    return {**result_payload(assessment), "integrity_violation_count": assessment.integrity_violation_count}

