import json
from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, Integer, String, ForeignKey, Float
from sqlalchemy.orm import relationship
from database.connection import Base


def utcnow() -> datetime:
    """Naive UTC, the one time convention for every DateTime column."""
    return datetime.now(timezone.utc).replace(tzinfo=None)

class User(Base):
    __tablename__ = "users"

    id = Column(String, primary_key=True, index=True) # Supabase UUID
    email = Column(String, unique=True, index=True, nullable=False)
    email_verified = Column(Boolean, nullable=False, default=False)
    name = Column(String, nullable=True)
    score = Column(Integer, default=0)
    questions_solved = Column(Integer, default=0)
    
    # Dynamic Profile fields
    location = Column(String, nullable=True)
    linkedin = Column(String, nullable=True)
    github = Column(String, nullable=True)
    skills = Column(String, nullable=True) # Comma separated or JSON string
    photo_url = Column(String, nullable=True)
    role = Column(String, default="user")

class Problem(Base):
    __tablename__ = "problems"

    id = Column(Integer, primary_key=True, index=True)
    problem_key = Column(String, unique=True, index=True, nullable=False)
    title = Column(String, nullable=False)
    target_function = Column(String, nullable=False)
    
    # Rich fields for dynamic rendering
    difficulty = Column(String, default="Easy")
    acceptance = Column(String, default="0%")
    frequency = Column(String, default="Low")
    tags = Column(String, default="[]") # JSON string array
    description = Column(String, default="")
    examples = Column(String, default="[]") # JSON string array of examples
    constraints = Column(String, default="[]") # JSON string array
    starter_code = Column(String, default="{}") # JSON string of lang:code
    solution_code = Column(String, default="{}") # JSON string of lang:code
    companies = Column(String, default="[]") # JSON string array of company-style labels
    collections = Column(String, default="[]") # JSON string array of study-list names, e.g. ["Blind 75"]
    status = Column(String, default="published") # "published" or "draft" (AI-generated, awaiting review)

    # Relationship link to child test cases
    test_cases = relationship("TestCase", back_populates="problem", cascade="all, delete-orphan")

class ComplexityAnalysis(Base):
    """Cached Gemini complexity analysis, keyed by a hash of language + code."""
    __tablename__ = "complexity_analyses"

    code_hash = Column(String, primary_key=True)
    result = Column(String, nullable=False)  # JSON string


class CodingAssessment(Base):
    """Assessment sessions created by hiring integrations."""
    __tablename__ = "coding_assessments"

    id = Column(String, primary_key=True)  # opaque provider assessment ID
    candidate_id = Column(String, nullable=False, index=True)
    candidate_name = Column(String, nullable=False)
    candidate_email = Column(String, nullable=True)
    difficulty = Column(String, nullable=False)
    dsa_count = Column(Integer, nullable=False)
    aptitude = Column(Boolean, nullable=False, default=False)
    callback_url = Column(String, nullable=True)
    problem_ids = Column(String, nullable=False)  # JSON array
    aptitude_question_ids = Column(String, nullable=False, default="[]")  # JSON array of server-owned aptitude question IDs
    candidate_user_id = Column(String, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    status = Column(String, nullable=False, default="pending")
    started_at = Column(DateTime, nullable=True)
    guidelines_accepted_at = Column(DateTime, nullable=True)
    current_section = Column(String, nullable=True)  # coding, aptitude, or null after completion
    current_problem_index = Column(Integer, nullable=False, default=0)
    section_started_at = Column(DateTime, nullable=True)
    integrity_violation_count = Column(Integer, nullable=False, default=0)
    proctor_events = Column(String, nullable=False, default="[]")
    cancelled_at = Column(DateTime, nullable=True)
    score = Column(Float, nullable=True)
    aptitude_score = Column(Float, nullable=True)
    details = Column(String, nullable=True)  # JSON result details
    created_at = Column(DateTime, default=utcnow, nullable=False)
    completed_at = Column(DateTime, nullable=True)


class IntegrationToken(Base):
    """A partner credential for the server-to-server hiring assessment API."""
    __tablename__ = "integration_tokens"

    id = Column(String, primary_key=True)
    name = Column(String, nullable=False)
    key_hash = Column(String, unique=True, nullable=False, index=True)
    key_prefix = Column(String, nullable=False)
    created_by = Column(String, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    revoked_at = Column(DateTime, nullable=True)
    request_limit = Column(Integer, nullable=False)
    request_count = Column(Integer, nullable=False, default=0)
    last_used_at = Column(DateTime, nullable=True)


class IntegrationTokenImport(Base):
    """One-time marker preventing a revoked environment key from being re-imported."""
    __tablename__ = "integration_token_imports"

    id = Column(String, primary_key=True)
    imported_at = Column(DateTime, default=utcnow, nullable=False)

class TestCase(Base):
    __tablename__ = "test_cases"

    id = Column(Integer, primary_key=True, index=True)
    problem_id = Column(Integer, ForeignKey("problems.id", ondelete="CASCADE"), nullable=False)
    inputs = Column(String, nullable=False)      # JSON string representation like "[5, 3]"
    expected = Column(String, nullable=False)    # Raw expected answer string like "8"

    problem = relationship("Problem", back_populates="test_cases")



class UserSolve(Base):
    """The first time a user fully solved a problem: drives solved ticks, list progress and one-time scoring."""
    __tablename__ = "user_solves"

    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    problem_id = Column(Integer, ForeignKey("problems.id", ondelete="CASCADE"), primary_key=True)
    solved_at = Column(DateTime, default=utcnow, nullable=False)


class Hackathon(Base):
    """A timed contest: a fixed set of problems solved inside a time window, ranked on a leaderboard."""
    __tablename__ = "hackathons"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String, nullable=False)
    description = Column(String, default="")
    starts_at = Column(DateTime, nullable=False)
    ends_at = Column(DateTime, nullable=False)
    created_by = Column(String, nullable=True)

    problems = relationship("HackathonProblem", cascade="all, delete-orphan", order_by="HackathonProblem.position")
    participants = relationship("HackathonParticipant", cascade="all, delete-orphan")
    submissions = relationship("HackathonSubmission", cascade="all, delete-orphan")


class HackathonProblem(Base):
    __tablename__ = "hackathon_problems"

    id = Column(Integer, primary_key=True)
    hackathon_id = Column(Integer, ForeignKey("hackathons.id", ondelete="CASCADE"), nullable=False, index=True)
    problem_id = Column(Integer, ForeignKey("problems.id", ondelete="CASCADE"), nullable=False)
    position = Column(Integer, default=0)
    points = Column(Integer, default=100)

    problem = relationship("Problem")


class HackathonParticipant(Base):
    __tablename__ = "hackathon_participants"

    hackathon_id = Column(Integer, ForeignKey("hackathons.id", ondelete="CASCADE"), primary_key=True)
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    joined_at = Column(DateTime, default=utcnow, nullable=False)

    user = relationship("User")


class HackathonSubmission(Base):
    __tablename__ = "hackathon_submissions"

    id = Column(Integer, primary_key=True)
    hackathon_id = Column(Integer, ForeignKey("hackathons.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    problem_id = Column(Integer, ForeignKey("problems.id", ondelete="CASCADE"), nullable=False)
    passed = Column(Boolean, default=False, nullable=False)
    submitted_at = Column(DateTime, default=utcnow, nullable=False)
