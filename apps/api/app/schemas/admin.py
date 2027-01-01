"""Schemas for the institution administration console."""

import re
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

InvitationStatus = Literal["pending", "accepted", "expired", "revoked"]
ServiceState = Literal["operational", "degraded", "down", "not_configured"]


def _validate_email(value: str) -> str:
    value = (value or "").strip().lower()
    if not _EMAIL_RE.match(value):
        raise ValueError("A valid email address is required.")
    return value


class DashboardCounts(BaseModel):
    students: int = 0
    students_active: int = 0
    students_suspended: int = 0
    teachers: int = 0
    teachers_active: int = 0
    teachers_suspended: int = 0
    pending_invitations: int = 0
    assessments: int = 0
    submissions: int = 0
    reviews_pending: int = 0


class ActivityItem(BaseModel):
    kind: str  # "account" | "invitation" | "action"
    label: str
    detail: Optional[str] = None
    occurred_at: datetime


class ServiceHealth(BaseModel):
    key: str
    label: str
    status: ServiceState
    detail: Optional[str] = None
    remediation: Optional[str] = None
    response_ms: Optional[float] = None
    checked_at: Optional[datetime] = None


class AdminOverviewResponse(BaseModel):
    institution_name: Optional[str] = None
    counts: DashboardCounts
    recent_activity: List[ActivityItem] = Field(default_factory=list)
    services: List[ServiceHealth] = Field(default_factory=list)
    generated_at: datetime


class TeacherResponse(BaseModel):
    id: str
    name: str
    email: str
    department: Optional[str] = None
    status: str = "active"
    university_id: Optional[str] = None
    university_name: Optional[str] = None
    assessments_owned: int = 0
    assigned_courses: List[str] = Field(default_factory=list)
    created_at: datetime
    last_login_at: Optional[datetime] = None


class AccountStatusUpdate(BaseModel):
    status: Literal["active", "suspended"]
    reason: str = Field(..., min_length=3, max_length=300)


class InvitationCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., max_length=200)
    department: Optional[str] = Field(default=None, max_length=120)
    role: Literal["faculty", "admin"] = "faculty"
    university_id: Optional[str] = None

    _norm_email = field_validator("email")(_validate_email)


class InvitationRevokeRequest(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300)


class InvitationSummary(BaseModel):
    id: str
    role: str
    name: Optional[str] = None
    email: Optional[str] = None
    department: Optional[str] = None
    issuer_name: Optional[str] = None
    university_id: Optional[str] = None
    university_name: Optional[str] = None
    status: InvitationStatus
    expires_at: datetime
    created_at: datetime
    accepted_at: Optional[datetime] = None
    revoked_at: Optional[datetime] = None
    revoke_reason: Optional[str] = None


class InvitationCreated(InvitationSummary):
    # The one-time activation token. Returned exactly once, at creation time;
    # only its hash is persisted, so it can never be re-read afterwards.
    token: str


class AuditEntry(BaseModel):
    id: str
    action: str
    target_type: str
    target_id: Optional[str] = None
    target_label: Optional[str] = None
    reason: Optional[str] = None
    actor_id: Optional[str] = None
    actor_name: Optional[str] = None
    actor_email: Optional[str] = None
    actor_role: Optional[str] = None
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class RubricOutcome(BaseModel):
    criterion_name: str
    supported: int = 0
    partial: int = 0
    needs_review: int = 0
    total: int = 0


class EngagementItem(BaseModel):
    assessment_id: str
    assessment_title: str
    submissions: int = 0
    students: int = 0
    viva_completed: int = 0


class TeacherWorkload(BaseModel):
    teacher_id: str
    teacher_name: str
    assessments_owned: int = 0
    submissions_in_owned: int = 0
    last_active_at: Optional[datetime] = None


class ReviewStatusSummary(BaseModel):
    pending: int = 0
    approved: int = 0
    overridden: int = 0
    needs_followup: int = 0


class InstitutionAnalyticsResponse(BaseModel):
    date_from: Optional[datetime] = None
    date_to: Optional[datetime] = None
    assessment_id: Optional[str] = None
    department: Optional[str] = None
    total_students: int = 0
    total_teachers: int = 0
    total_assessments: int = 0
    total_submissions: int = 0
    submission_completion_rate: float = 0.0
    viva_completion_rate: float = 0.0
    practical_completion_rate: float = 0.0
    review_turnaround_hours: Optional[float] = None
    rubric_outcomes: List[RubricOutcome] = Field(default_factory=list)
    student_engagement: List[EngagementItem] = Field(default_factory=list)
    teacher_workload: List[TeacherWorkload] = Field(default_factory=list)
    review_status: ReviewStatusSummary = Field(default_factory=ReviewStatusSummary)
    # Provisional AI signals (submission/viva/practical/rubric metrics) versus the
    # subset of results that a faculty member has explicitly approved.
    faculty_approved_reviews: int = 0
    provisional_note: str = (
        "Completion, engagement and rubric metrics are provisional AI-derived "
        "signals. Only reviews a faculty member has approved or overridden are "
        "counted as faculty-confirmed results."
    )
    generated_at: datetime


class SystemStatusResponse(BaseModel):
    status: Literal["operational", "degraded", "down"]
    services: List[ServiceHealth] = Field(default_factory=list)
    intelligence: Dict[str, Any] = Field(default_factory=dict)
    checked_at: datetime
