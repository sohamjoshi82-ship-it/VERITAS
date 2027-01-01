"""Assessment-intelligence read models (Part 2.C).

Everything here is derived from real stored evidence — code analysis, viva
sessions, sandbox runs, evidence reports and proctoring events. No value is
fabricated; where the underlying signal is missing the models report zeroes or
``None`` rather than guessing.
"""

from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel, Field


class TimelineEvent(BaseModel):
    """A single, timestamped step in a submission's verification lifecycle."""

    event_type: str
    label: str
    detail: str = ""
    status: Optional[str] = None
    occurred_at: datetime


class SubmissionTimeline(BaseModel):
    submission_id: str
    student_identifier: Optional[str] = None
    assessment_title: Optional[str] = None
    events: List[TimelineEvent] = Field(default_factory=list)
    generated_at: datetime


class QuestionQualityItem(BaseModel):
    """A recurring question theme with an evidence-based quality indicator.

    Questions are grouped by ``(concept, question_type)`` so faculty can see how
    each theme performs across the cohort rather than as isolated prompts.
    """

    concept: str
    question_type: str
    difficulty: str
    times_generated: int = 0
    times_answered: int = 0
    answer_rate: float = 0.0
    understanding_rate: float = 0.0
    followups_required: int = 0
    followup_rate: float = 0.0
    avg_answer_length: int = 0
    quality_score: float = 0.0
    quality_label: str = "insufficient data"
    notes: List[str] = Field(default_factory=list)


class QuestionBankResponse(BaseModel):
    assessment_id: Optional[str] = None
    assessment_title: Optional[str] = None
    total_questions: int = 0
    total_submissions: int = 0
    items: List[QuestionQualityItem] = Field(default_factory=list)
    generated_at: datetime
