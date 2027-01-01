from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class ConceptItem(BaseModel):
    name: str
    functions: List[str] = Field(default_factory=list)
    line_range: str = ""
    explanation: str = ""


class ProctoringEventInput(BaseModel):
    """A single focus/tab-switch violation reported by the student's browser."""

    event_type: str = Field(default="focus_lost", max_length=64)
    context: str = Field(default="", max_length=64)
    detail: str = Field(default="", max_length=500)


class ProctoringStatusResponse(BaseModel):
    violation_count: int = 0
    flagged: bool = False
    suspended: bool = False


class SubmissionResponse(BaseModel):
    id: str
    assessment_id: str
    assessment_title: Optional[str] = None
    user_id: Optional[str] = None
    student_identifier: str
    student_name: Optional[str] = None
    original_filename: str
    source_code: str
    explanation: str
    artifact_summary: Optional[Dict[str, Any]] = None
    identified_concepts: List[ConceptItem] = Field(default_factory=list)
    ai_summary: Optional[str] = None
    submitted_at: datetime
    analysis_status: Literal["pending", "completed", "syntax_error", "failed"] = "pending"
    is_demo_sample: bool = False
    demo_sample_key: Optional[str] = None
    viva_status: Optional[str] = None
    practical_status: Optional[str] = None
    evidence_status: Optional[str] = None
    proctoring_violation_count: int = 0
    proctoring_flagged: bool = False
    proctoring_suspended: bool = False
    proctoring_flagged_at: Optional[datetime] = None
    proctoring_suspended_at: Optional[datetime] = None
    practical_latest_run_at: Optional[datetime] = None
    evidence_created_at: Optional[datetime] = None
    evidence_updated_at: Optional[datetime] = None
    evidence_reviewed_at: Optional[datetime] = None
