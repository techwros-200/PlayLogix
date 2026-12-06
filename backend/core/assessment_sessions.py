import json
from datetime import datetime, timedelta

from core.assessments import complete_assessment, record_aptitude_score
from database.models import CodingAssessment, utcnow


CODING_QUESTION_TIME = timedelta(minutes=30)
APTITUDE_SECTION_TIME = timedelta(minutes=5)
MAX_INTEGRITY_VIOLATIONS = 5


def problem_ids(assessment: CodingAssessment) -> list[int]:
    return json.loads(assessment.problem_ids)


def section_deadline(assessment: CodingAssessment) -> datetime | None:
    if not assessment.section_started_at:
        return None
    duration = APTITUDE_SECTION_TIME if assessment.current_section == "aptitude" else CODING_QUESTION_TIME
    return assessment.section_started_at + duration


def _advance_coding(assessment: CodingAssessment, at: datetime) -> None:
    assessment.current_problem_index += 1
    if assessment.current_problem_index < len(problem_ids(assessment)):
        assessment.section_started_at = at
        return

    if assessment.aptitude:
        assessment.current_section = "aptitude"
        assessment.section_started_at = at
        return

    complete_assessment(assessment)
    assessment.current_section = None
    assessment.section_started_at = None


def advance_assessment(assessment: CodingAssessment, at: datetime | None = None) -> None:
    """Move to the next section or finish after candidate action or a timed-out question."""
    at = at or utcnow()
    if assessment.current_section == "coding":
        _advance_coding(assessment, at)
    elif assessment.current_section == "aptitude":
        complete_assessment(assessment)
        assessment.current_section = None
        assessment.section_started_at = None


def apply_elapsed_time(assessment: CodingAssessment, now: datetime | None = None) -> bool:
    """Consume expired sections using their stored deadlines, so reloads never reset time."""
    now = now or utcnow()
    changed = False
    while assessment.status == "in_progress":
        deadline = section_deadline(assessment)
        if deadline is None or now < deadline:
            break
        if assessment.current_section == "aptitude":
            if assessment.aptitude_score is None:
                record_aptitude_score(assessment, 0)
            complete_assessment(assessment)
            assessment.current_section = None
            assessment.section_started_at = None
        else:
            _advance_coding(assessment, deadline)
        changed = True
    return changed
