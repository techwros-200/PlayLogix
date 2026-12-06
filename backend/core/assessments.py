import json

from database.models import CodingAssessment, utcnow


def round_score(value: float) -> int:
    """Round non-negative percentage scores to the nearest integer (half up)."""
    return int(value + 0.5)


def record_problem_score(assessment: CodingAssessment, problem_id: int, title: str, score: int) -> None:
    details = json.loads(assessment.details or "{}")
    previous = details.get(str(problem_id), {}).get("score", 0)
    details[str(problem_id)] = {"problem_title": title, "score": max(previous, score)}
    scores = [details.get(str(assigned_id), {}).get("score", 0) for assigned_id in json.loads(assessment.problem_ids)]
    details["dsa_score"] = round_score(sum(scores) / len(scores))
    assessment.details = json.dumps(details)


def record_aptitude_score(assessment: CodingAssessment, score: int) -> None:
    assessment.aptitude_score = score
    details = json.loads(assessment.details or "{}")
    details["aptitude_score"] = score
    assessment.details = json.dumps(details)


def complete_assessment(assessment: CodingAssessment) -> None:
    details = json.loads(assessment.details or "{}")
    scores = [details.get(str(problem_id), {}).get("score", 0) for problem_id in json.loads(assessment.problem_ids)]
    dsa_score = round_score(sum(scores) / len(scores))
    details["dsa_score"] = dsa_score
    assessment.score = dsa_score
    summary = f"Completed the coding assessment ({sum(score == 100 for score in scores)}/{len(scores)} problems fully solved)."
    if assessment.aptitude:
        aptitude_score = assessment.aptitude_score or 0
        details["aptitude_score"] = aptitude_score
        assessment.score = round_score((dsa_score + aptitude_score) / 2)
        summary += " Aptitude section completed." if assessment.aptitude_score is not None else " Aptitude section not submitted."
    details["summary"] = summary
    assessment.details = json.dumps(details)
    assessment.status = "completed"
    assessment.completed_at = utcnow()
