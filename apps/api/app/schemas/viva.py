from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class SourcePointer(BaseModel):
    function_name: Optional[str] = None
    start_line: int = Field(..., ge=1)
    end_line: int = Field(..., ge=1)


class VivaQuestion(BaseModel):
    id: str
    submission_id: str
    question_text: str
    question_type: Literal[
        "explain_implementation",
        "predict_output",
        "design_choice",
        "logical_issue",
        "complexity_tradeoff",
    ]
    category: Optional[str] = None
    source_pointer: SourcePointer
    related_concept: str
    difficulty: Literal["foundational", "intermediate", "advanced"] = "intermediate"
    evaluation_focus: str = ""
    created_at: Optional[datetime] = None


class VivaAnswerEntry(BaseModel):
    question_id: str
    answer_text: str
    is_followup: bool = False
    demonstrates_understanding: Optional[bool] = None
    assessment_note: Optional[str] = None
    # Phase 7 evidence trail (advisory only — faculty remain authoritative).
    evaluation_source: Optional[str] = None
    confidence: Optional[float] = None
    evidence: List[str] = Field(default_factory=list)
    submitted_at: datetime


class VivaFollowupEntry(BaseModel):
    question_id: str
    followup_question: str
    answered: bool = False
    created_at: datetime


class VivaAnswerRequest(BaseModel):
    question_id: str
    answer_text: str = Field(..., min_length=2, max_length=4000)
    is_followup: bool = False


class VivaSessionResponse(BaseModel):
    id: str
    submission_id: str
    questions: List[VivaQuestion]
    answers: List[VivaAnswerEntry] = Field(default_factory=list)
    followups: List[VivaFollowupEntry] = Field(default_factory=list)
    current_question_index: int = 0
    pending_followup: Optional[VivaFollowupEntry] = None
    session_status: Literal["in_progress", "completed"] = "in_progress"
    llm_source: str = "rule_based"
    generation_metadata: Optional[Dict[str, Any]] = None
    created_at: datetime


class VivaAnswerResponse(BaseModel):
    session: VivaSessionResponse
    needs_followup: bool
    followup_question: Optional[str] = None
    assessment_note: Optional[str] = None
    advance_to_next: bool
    session_completed: bool
