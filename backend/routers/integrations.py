import hmac
import json
import secrets
from typing import List, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, status
from pydantic import AnyHttpUrl, BaseModel, Field
from sqlalchemy.orm import Session

from config.settings import settings
from database.connection import get_db
from database.models import CodingAssessment, Problem, User
from core.assessments import complete_assessment, record_aptitude_score
from core.security import get_current_user
from core.webhooks import deliver_result_webhook, result_payload, validate_public_webhook_url

router = APIRouter(prefix="/api/integrations/v1", tags=["integrations"])


class CreateAssessment(BaseModel):
    candidate_id: str = Field(min_length=1, max_length=200, strip_whitespace=True)
    candidate_name: str = Field(min_length=1, max_length=200, strip_whitespace=True)
    difficulty_level: Literal["easy", "medium", "hard"]
    dsa_count: int = Field(default=2, ge=1, le=10)
    aptitude: bool
    callback_url: Optional[AnyHttpUrl] = None


class AptitudeSubmission(BaseModel):
    answers: List[int] = Field(min_items=5, max_items=5)


APTITUDE_ANSWER_KEY = [2, 2, 0, 1, 2]


def require_playlogix_key(authorization: Optional[str] = Header(default=None)) -> None:
    configured_key = settings.PLAYLOGIX_API_KEY
    if not configured_key:
        raise HTTPException(status_code=503, detail="PlayLogix integration is not configured.")
    scheme, _, supplied_key = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(supplied_key, configured_key):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API credentials.")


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

