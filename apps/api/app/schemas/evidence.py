from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field


AllowedCriterionStatus = Literal["Supported", "Partial", "Needs review"]


class CriterionEvidence(BaseModel):
    criterion_name: str
    status: AllowedCriterionStatus
    supporting_code_evidence: List[str] = Field(default_factory=list)
    supporting_viva_evidence: List[str] = Field(default_factory=list)
    practical_execution_evidence: str = ""
    explanation: str = ""
    confidence_limitations: str = "None"
    # Phase 7: `status` is always an AI/system *suggestion* (provisional).
    # Separate fields record the provenance and the faculty's final decision.
    evaluation_source: str = "rule_based"  # "rule_based" | "llm_enhanced" | "demo_cache"
    confidence: float = 0.0
    # False when the criterion could not be evaluated for reasons outside the
    # student's control (e.g. no practical task was generated). Such criteria are
    # shown but excluded from the provisional mark so the student is not penalised.
    counts_toward_mark: bool = True
    faculty_override_status: Optional[AllowedCriterionStatus] = None
    faculty_override_reason: Optional[str] = None


class FacultyDecision(BaseModel):
    overall_decision: Literal["approved", "overridden", "needs_followup", "pending"] = "pending"
    reviewer_note: str = ""
    # Structured, student-facing feedback captured during review.
    strengths: List[str] = Field(default_factory=list)
    improvements: List[str] = Field(default_factory=list)
    reviewed_at: Optional[datetime] = None


class CriterionOverrideInput(BaseModel):
    criterion_name: str
    override_status: AllowedCriterionStatus
    override_reason: str = Field(..., min_length=3, max_length=1000)


class EvidenceReviewRequest(BaseModel):
    overall_decision: Literal["approved", "overridden", "needs_followup"]
    reviewer_note: str = Field(default="", max_length=2000)
    strengths: List[str] = Field(default_factory=list, max_length=10)
    improvements: List[str] = Field(default_factory=list, max_length=10)
    criterion_overrides: List[CriterionOverrideInput] = Field(default_factory=list)


class MarkContribution(BaseModel):
    """One criterion's contribution to the provisional mark."""

    criterion_name: str
    status: str
    weight: float
    status_factor: float
    contribution: float


class MarkBreakdown(BaseModel):
    """Transparent, reproducible explanation of the provisional mark."""

    formula: str
    criteria: List[MarkContribution] = Field(default_factory=list)
    base_mark: float = 0.0
    total_weight: float = 0.0
    proctoring_penalty: float = 0.0
    final_mark: float = 0.0
    # Criteria shown but excluded from the mark (no evaluable evidence).
    excluded_criteria: List[str] = Field(default_factory=list)
    note: str = ""


class ProctoringEvent(BaseModel):
    event_type: str = "focus_lost"
    context: str = ""
    detail: str = ""
    occurred_at: datetime


class EvidenceReportResponse(BaseModel):
    id: str
    submission_id: str
    assessment_title: Optional[str] = None
    student_identifier: Optional[str] = None
    original_filename: Optional[str] = None
    rubric_results: List[CriterionEvidence]
    overall_summary: str
    faculty_decision: FacultyDecision
    llm_source: str = "live"
    proctoring_violation_count: int = 0
    proctoring_flagged: bool = False
    proctoring_suspended: bool = False
    proctoring_events: List[ProctoringEvent] = Field(default_factory=list)
    # Provisional 0–100 mark derived from the rubric statuses, minus the
    # per-violation proctoring penalty. Always requires faculty confirmation.
    provisional_mark: Optional[float] = None
    proctoring_penalty: int = 0
    # Per-criterion, reproducible explanation of how the provisional mark is built.
    mark_breakdown: Optional[MarkBreakdown] = None
    created_at: datetime
    updated_at: datetime
