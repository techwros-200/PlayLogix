import json
from typing import Literal, Optional
from fastapi import FastAPI, Depends, HTTPException, UploadFile, Form, File
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session, joinedload

from database.connection import get_db, engine, Base
from database.models import CodingAssessment, HackathonProblem, HackathonSubmission, Problem, TestCase, User, UserSolve
from schemas.problem import ProblemCreate
from database.migrate import import_legacy_playlogix_key, init_schema
from routers.ai import router as ai_router
from routers.hackathons import router as hackathons_router, check_contest_submission, record_contest_submission
from routers.integrations import admin_router as integration_admin_router, router as integrations_router
from core.serialize import serialize_problem
from schemas.user import UserCreate, UserLogin, Token, UserResponse, ProfileUpdate
from core.driver import generate_driver
from core.assessments import record_problem_score, round_score
from core.assessment_sessions import apply_elapsed_time, problem_ids
from core.judge import evaluate_against_sandbox, JUDGE_OFFLINE
from core.ratelimit import rate_limit
from core.security import get_current_user
from config.settings import settings
import os
import resend

# Create all tables (useful for when we switch DBs)
init_schema(engine)
import_legacy_playlogix_key(engine, settings.PLAYLOGIX_API_KEY)

resend.api_key = os.getenv("RESEND_API_KEY", "")

app = FastAPI(title="PlayLogix Hybrid Engine API")
app.include_router(ai_router)
app.include_router(hackathons_router)
app.include_router(integrations_router)
app.include_router(integration_admin_router)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.post("/api/evaluate")
async def process_candidate_submission(
    problem_key: str = Form(...),
    language: str = Form(...),
    user_code: Optional[str] = Form(None),                 
    code_file: Optional[UploadFile] = File(None),
    hackathon_id: Optional[int] = Form(None),
    assessment_id: Optional[str] = Form(None),
    evaluation_type: Literal["run", "submit"] = Form("submit"),
    db: Session = Depends(get_db),
    current_user: User = Depends(rate_limit("evaluate", 30, 60))
):

    final_user_code = ""

    if code_file and code_file.filename:
        try:
            file_bytes = await code_file.read()
            final_user_code = file_bytes.decode("utf-8")
        except Exception:
            raise HTTPException(status_code=400, detail="Corrupted file transmission stream.")
    elif user_code and user_code.strip():
        final_user_code = user_code
    else:
        raise HTTPException(
            status_code=422, 
            detail="Evaluation payload missing code inputs. Provide a 'user_code' string or attach a 'code_file'."
        )

    active_assessment = (
        db.query(CodingAssessment)
        .filter(
            CodingAssessment.candidate_user_id == current_user.id,
            CodingAssessment.status.in_(("pending", "in_progress")),
        )
        .first()
    )
    if active_assessment and assessment_id != active_assessment.id:
        raise HTTPException(status_code=403, detail="Use the active assessment workspace to evaluate code.")

    problem = db.query(Problem).filter(Problem.problem_key == problem_key).first()
    if not problem or (problem.status == "draft" and current_user.role != "admin"):
        raise HTTPException(status_code=404, detail=f"Challenge key '{problem_key}' not discovered.")

    assessment = None
    if assessment_id:
        assessment = db.query(CodingAssessment).filter(CodingAssessment.id == assessment_id).with_for_update().first()
        if not assessment:
            raise HTTPException(status_code=404, detail="Assessment not found.")
        if apply_elapsed_time(assessment):
            db.commit()
            raise HTTPException(status_code=409, detail="The question timer expired. The next assessment section is ready.")
        if assessment.status != "in_progress":
            raise HTTPException(status_code=409, detail="This assessment is no longer active.")
        if assessment.candidate_user_id != current_user.id:
            raise HTTPException(status_code=409, detail="This assessment is bound to another candidate account.")
        if assessment.current_section != "coding":
            raise HTTPException(status_code=409, detail="The coding section is not active.")
        assigned = problem_ids(assessment)
        if assessment.current_problem_index >= len(assigned) or problem.id != assigned[assessment.current_problem_index]:
            raise HTTPException(status_code=403, detail="Only the current assessment question can be evaluated.")

    contest = check_contest_submission(db, hackathon_id, current_user, problem) if hackathon_id is not None else None

    from concurrent.futures import ThreadPoolExecutor

    def eval_case(case):
        try:
            parsed_inputs = json.loads(case.inputs)
            prefix, suffix = generate_driver(language, problem.target_function, parsed_inputs)
            unified_execution_package = prefix + "\n" + final_user_code + "\n" + suffix
            metric_results = evaluate_against_sandbox(unified_execution_package, language, case.expected)
            return {
                "case_id": case.id,
                "inputs": parsed_inputs,
                "expected": case.expected,
                "observed": metric_results["observed_output"],
                "time_taken": metric_results["time_taken"],
                "memory_alloc": metric_results["memory_alloc"],
                "status": metric_results["status"],
                "is_correct": metric_results["is_correct"]
            }
        except Exception as error:
            return {
                "case_id": case.id,
                "status": "💥 PROCESSING_FAULT",
                "error_log": str(error),
                "is_correct": False
            }

    cases_to_evaluate = (
        problem.test_cases[:3]
        if assessment is not None and evaluation_type == "run"
        else problem.test_cases
    )
    with ThreadPoolExecutor(max_workers=min(4, len(cases_to_evaluate))) as executor:
        report_matrix = list(executor.map(eval_case, cases_to_evaluate))

    if report_matrix and all(r.get("status") == JUDGE_OFFLINE for r in report_matrix):
        raise HTTPException(status_code=503, detail="The code judge is offline. Try again later.")

    total_passed = sum(1 for r in report_matrix if r.get("is_correct"))
    if assessment is not None:
        assessment_test_results = [
            {
                "input": result.get("inputs"),
                "expected": result.get("expected"),
                "actual": result.get("observed"),
                "status": result.get("status"),
                "passed": bool(result.get("is_correct")),
            }
            for result in report_matrix
        ]
    for r in report_matrix:
        r.pop("is_correct", None)

    pass_percentage = (total_passed / len(problem.test_cases)) * 100 if len(problem.test_cases) > 0 else 0

    if assessment is not None:
        if evaluation_type == "submit":
            record_problem_score(assessment, problem.id, problem.title, round_score(pass_percentage))
            db.commit()

    if contest is not None:
        record_contest_submission(db, contest, current_user, problem, passed=pass_percentage == 100)

    if assessment is None and pass_percentage == 100:
        # Points and the solved tick are awarded once per problem, however often it is resubmitted.
        already = db.query(UserSolve).filter(UserSolve.user_id == current_user.id, UserSolve.problem_id == problem.id).first()
        if not already:
            db.add(UserSolve(user_id=current_user.id, problem_id=problem.id))
            current_user.questions_solved += 1
            current_user.score += 100 # Arbitrary 100 points per problem
            db.commit()

    if assessment is not None:
        return {
            "problem_title": problem.title,
            "submission_type": evaluation_type,
            "submission_received": evaluation_type == "submit",
            **({"test_results": assessment_test_results} if evaluation_type == "run" else {}),
        }

    return {
        "problem_title": problem.title,
        "score": f"{total_passed} / {len(problem.test_cases)}",
        "pass_percentage": pass_percentage,
        "results": report_matrix
    }

# --- Auth Endpoints ---
@app.get("/api/me")
async def get_my_profile(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "email": current_user.email,
        "name": current_user.name,
        "score": current_user.score,
        "questions_solved": current_user.questions_solved,
        "location": current_user.location,
        "linkedin": current_user.linkedin,
        "github": current_user.github,
        "skills": current_user.skills,
        "photo_url": current_user.photo_url,
        "role": current_user.role
    }

@app.put("/api/me")
async def update_my_profile(
    profile_data: ProfileUpdate, 
    db: Session = Depends(get_db), 
    current_user: User = Depends(get_current_user)
):
    if profile_data.name is not None:
        current_user.name = profile_data.name
    if profile_data.location is not None:
        current_user.location = profile_data.location
    if profile_data.linkedin is not None:
        current_user.linkedin = profile_data.linkedin
    if profile_data.github is not None:
        current_user.github = profile_data.github
    if profile_data.skills is not None:
        current_user.skills = profile_data.skills
    if profile_data.photo_url is not None:
        current_user.photo_url = profile_data.photo_url
        
    db.commit()
    db.refresh(current_user)
    return {"message": "Profile updated successfully"}

# --- Problem Endpoints ---
@app.post("/api/problems")
async def create_problem(problem_data: ProblemCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Not authorized to create problems")
    
    existing_problem = db.query(Problem).filter(Problem.problem_key == problem_data.problem_key).first()
    if existing_problem:
        raise HTTPException(status_code=400, detail=f"Challenge key '{problem_data.problem_key}' already exists.")

    new_problem = Problem(
        problem_key=problem_data.problem_key,
        title=problem_data.title,
        target_function=problem_data.target_function,
        difficulty=problem_data.difficulty,
        acceptance=problem_data.acceptance,
        frequency=problem_data.frequency,
        tags=problem_data.tags,
        description=problem_data.description,
        examples=problem_data.examples,
        constraints=problem_data.constraints,
        starter_code=problem_data.starter_code,
        solution_code=problem_data.solution_code,
        companies=problem_data.companies,
        status="published"
    )
    db.add(new_problem)
    db.commit()
    db.refresh(new_problem)

    test_cases_to_add = [
        TestCase(problem_id=new_problem.id, inputs=tc.inputs, expected=tc.expected)
        for tc in problem_data.test_cases
    ]
    db.add_all(test_cases_to_add)
    db.commit()

    return {"message": "Problem created successfully", "problem_id": new_problem.id}

@app.get("/api/problems")
async def get_problems(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    active_assessment = db.query(CodingAssessment).filter(
        CodingAssessment.candidate_user_id == current_user.id,
        CodingAssessment.status.in_(("pending", "in_progress")),
    ).first()
    if active_assessment:
        raise HTTPException(status_code=403, detail="Problem browsing is disabled while you have an assessment to complete.")
    problems = db.query(Problem).options(joinedload(Problem.test_cases)).filter(Problem.status != "draft").all()
    serialized = [serialize_problem(p) for p in problems]
    for problem in serialized:
        problem.pop("solution_code", None)
    return serialized


@app.get("/api/problems/{problem_id}/solution")
async def get_problem_solution(
    problem_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    active_assessment = db.query(CodingAssessment).filter(
        CodingAssessment.candidate_user_id == current_user.id,
        CodingAssessment.status.in_(("pending", "in_progress")),
    ).first()
    if active_assessment:
        raise HTTPException(status_code=403, detail="Solutions are disabled while you have an assessment to complete.")
    problem = db.query(Problem).filter(Problem.id == problem_id, Problem.status != "draft").first()
    if not problem:
        raise HTTPException(status_code=404, detail="Problem not found.")
    try:
        return {"solution_code": json.loads(problem.solution_code or "{}")}
    except ValueError:
        return {"solution_code": {}}

@app.delete("/api/problems/{problem_id}")
async def delete_problem(problem_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Not authorized to delete problems")
    problem = db.query(Problem).filter(Problem.id == problem_id).first()
    if not problem:
        raise HTTPException(status_code=404, detail="Problem not found")
    
    # Rows that point at this problem go first, so Postgres foreign keys never block the delete.
    for model in (HackathonProblem, HackathonSubmission, UserSolve):
        db.query(model).filter(model.problem_id == problem.id).delete()
    db.delete(problem)
    db.commit()
    return {"message": "Problem deleted successfully"}
