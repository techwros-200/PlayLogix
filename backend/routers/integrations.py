import hashlib
import json
import secrets
from datetime import datetime, timezone
from typing import List, Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, status
from pydantic import AnyHttpUrl, BaseModel, Field
from sqlalchemy.orm import Session

from config.settings import settings
from database.connection import get_db
from database.models import CodingAssessment, IntegrationToken, Problem, User, utcnow
from core.assessments import complete_assessment, record_aptitude_score
from core.security import get_current_user
from core.webhooks import deliver_result_webhook, result_payload, validate_public_webhook_url

router = APIRouter(prefix="/api/integrations/v1", tags=["integrations"])
admin_router = APIRouter(prefix="/api/admin/integration-tokens", tags=["admin integrations"])


class CreateAssessment(BaseModel):
    candidate_id: str = Field(min_length=1, max_length=200, strip_whitespace=True)
    candidate_name: str = Field(min_length=1, max_length=200, strip_whitespace=True)
    difficulty_level: Literal["easy", "medium", "hard"]
    dsa_count: int = Field(default=2, ge=1, le=10)
    aptitude: bool
    callback_url: Optional[AnyHttpUrl] = None


class AptitudeSubmission(BaseModel):
    answers: List[int] = Field(min_items=5, max_items=5)


class CreateIntegrationToken(BaseModel):
    name: str = Field(min_length=1, max_length=120, strip_whitespace=True)
    request_limit: int = Field(ge=1, le=1_000_000_000)
    expires_at: datetime


class UpdateIntegrationToken(BaseModel):
    request_limit: Optional[int] = Field(default=None, ge=1, le=1_000_000_000)
    expires_at: Optional[datetime] = None


APTITUDE_ANSWER_KEY = [2, 2, 0, 1, 2]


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

    selected = secrets.SystemRandom().sample(problems, request.dsa_count)
    assessment_id = f"plx-{secrets.token_urlsafe(18)}"
    assessment = CodingAssessment(
        id=assessment_id,
        candidate_id=request.candidate_id.strip(),
        candidate_name=request.candidate_name.strip(),
        difficulty=difficulty,
        dsa_count=request.dsa_count,
        aptitude=request.aptitude,
        callback_url=callback_url,
        problem_ids=json.dumps([problem.id for problem in selected]),
    )
    db.add(assessment)
    db.commit()

    # The existing workspace requires a PlayLogix account. Its auth redirect preserves this URL.
    assessment_link = f"{settings.PLAYLOGIX_APP_URL}/assessment/{assessment_id}"
    return {"provider_assessment_id": assessment_id, "assessment_link": assessment_link}


@router.get("/assessments/{assessment_id}/results", dependencies=[Depends(require_playlogix_key)])
def get_assessment_results(assessment_id: str, db: Session = Depends(get_db)):
    assessment = db.query(CodingAssessment).filter(CodingAssessment.id == assessment_id).first()
    if not assessment:
        raise HTTPException(status_code=404, detail="Assessment not found.")

    result = {
        "assessment_id": assessment.id,
        "candidate_id": assessment.candidate_id,
        "status": assessment.status,
    }
    if assessment.status == "completed":
        return result_payload(assessment)
    return result


@router.get("/assessment-links/{assessment_id}")
def get_candidate_assessment(assessment_id: str, db: Session = Depends(get_db)):
    """The unguessable assessment ID in the candidate link grants access to its assigned problems."""
    assessment = db.query(CodingAssessment).filter(CodingAssessment.id == assessment_id).first()
    if not assessment:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    return {
        "status": assessment.status,
        "problem_ids": json.loads(assessment.problem_ids),
        "aptitude": assessment.aptitude,
        "candidate_name": assessment.candidate_name,
        "aptitude_completed": assessment.aptitude_score is not None,
    }


@router.post("/assessment-links/{assessment_id}/aptitude")
def submit_candidate_aptitude(
    assessment_id: str,
    submission: AptitudeSubmission,
    db: Session = Depends(get_db),
):
    assessment = db.query(CodingAssessment).filter(CodingAssessment.id == assessment_id).with_for_update().first()
    if not assessment:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    if not assessment.aptitude:
        raise HTTPException(status_code=409, detail="This assessment has no aptitude section.")
    if assessment.status == "completed" or assessment.aptitude_score is not None:
        raise HTTPException(status_code=409, detail="Aptitude answers have already been submitted.")
    if any(answer < 0 or answer > 3 for answer in submission.answers):
        raise HTTPException(status_code=422, detail="Each answer must select one of the four options.")

    correct = sum(answer == expected for answer, expected in zip(submission.answers, APTITUDE_ANSWER_KEY))
    score = round(correct * 100 / len(APTITUDE_ANSWER_KEY))
    record_aptitude_score(assessment, score)
    db.commit()
    return {"aptitude_score": score, "status": assessment.status}


@router.post("/assessment-links/{assessment_id}/complete")
def complete_candidate_assessment(
    assessment_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    candidate: User = Depends(get_current_user),
):
    assessment = db.query(CodingAssessment).filter(CodingAssessment.id == assessment_id).with_for_update().first()
    if not assessment:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    if assessment.status == "completed":
        raise HTTPException(status_code=409, detail="Assessment is already completed.")
    if assessment.candidate_user_id and assessment.candidate_user_id != candidate.id:
        raise HTTPException(status_code=409, detail="Assessment is linked to another candidate account.")
    if assessment.aptitude and assessment.aptitude_score is None:
        raise HTTPException(status_code=409, detail="Complete the aptitude section before finishing this assessment.")
    assessment.candidate_user_id = candidate.id
    complete_assessment(assessment)
    db.commit()
    if assessment.callback_url:
        background_tasks.add_task(deliver_result_webhook, assessment.callback_url, result_payload(assessment))
    return result_payload(assessment)

