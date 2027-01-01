"""Response models for student performance analytics.

Every field is derived from real assessment evidence (submissions, viva
answers, practical runs and the evidence report). Nothing here is synthesised:
where a concept has never been assessed the mastery is reported as
``Insufficient evidence`` rather than an invented score.
"""

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field


class ConceptMasteryItem(BaseModel):
    concept: str
    # One of: "Strong" | "Developing" | "Needs improvement" | "Insufficient evidence"
    mastery: str
    evidence_sources: List[str] = Field(default_factory=list)
    viva_answered: int = 0
    viva_understood: int = 0
    detail: str = ""


class AssessmentActivityItem(BaseModel):
    submission_id: str
    assessment_id: str
    assessment_title: Optional[str] = None
    original_filename: Optional[str] = None
    submitted_at: datetime
    analysis_status: str
    viva_status: str
    practical_status: str
    evidence_status: str
    provisional_mark: Optional[float] = None
    practical_passed: bool = False
    reviewed: bool = False
    reviewer_note: str = ""


class RecommendationItem(BaseModel):
    concept: str
    # "strength" | "improve" | "unknown"
    focus: str
    message: str
    suggested_task: str
    evidence: List[str] = Field(default_factory=list)


class StudentPerformanceResponse(BaseModel):
    student_identifier: Optional[str] = None
    total_assessments: int
    started_assessments: int
    completed_assessments: int
    pending_assessments: int
    average_provisional_mark: Optional[float] = None
    viva_completion_rate: float
    practical_pass_rate: float
    concept_mastery: List[ConceptMasteryItem] = Field(default_factory=list)
    strengths: List[ConceptMasteryItem] = Field(default_factory=list)
    improvement_areas: List[ConceptMasteryItem] = Field(default_factory=list)
    recent_activity: List[AssessmentActivityItem] = Field(default_factory=list)
    recommendations: List[RecommendationItem] = Field(default_factory=list)
    generated_at: datetime


class AssessmentConceptStat(BaseModel):
    concept: str
    students_assessed: int = 0
    students_strong: int = 0
    # Fraction of assessed students who demonstrated strong understanding.
    mastery_rate: float = 0.0


class CommonMistake(BaseModel):
    criterion: str
    affected_submissions: int = 0
    needs_review: int = 0
    partial: int = 0
    detail: str = ""


class StudentAttentionItem(BaseModel):
    student_identifier: str
    submission_id: str
    provisional_mark: Optional[float] = None
    reason: str
    detail: str = ""


class AssessmentAnalyticsResponse(BaseModel):
    assessment_id: str
    assessment_title: str
    status: str
    total_students: int
    submission_count: int
    # Fraction of submissions whose result has been faculty-approved/overridden.
    completion_rate: float
    average_provisional_mark: Optional[float] = None
    viva_completion_rate: float
    practical_completion_rate: float
    # Concepts ranked from hardest to easiest, based on real viva evidence only.
    challenging_concepts: List[AssessmentConceptStat] = Field(default_factory=list)
    # Rubric criteria most often rated Partial / Needs review.
    common_mistakes: List[CommonMistake] = Field(default_factory=list)
    students_requiring_attention: List[StudentAttentionItem] = Field(default_factory=list)
    generated_at: datetime
