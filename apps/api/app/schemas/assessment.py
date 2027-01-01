from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

from app.services.languages.registry import LANGUAGE_IDS, SQL_LANGUAGE_ID

# Submission granularity for a single question inside an assessment.
SubmissionType = Literal["code", "sql", "theory"]
# Assessment-level shape. ``programming`` assessments are the legacy behaviour
# (one language, one code artefact); ``mixed`` may combine all three kinds.
AssessmentType = Literal["programming", "sql", "theory", "mixed"]

CODE_LANGUAGE_IDS = tuple(lid for lid in LANGUAGE_IDS if lid != SQL_LANGUAGE_ID)


class RubricCriterion(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    description: str = Field(..., min_length=5, max_length=500)
    weight: Optional[float] = Field(default=None, ge=0, le=100)


def _validate_weights(criteria: List[RubricCriterion]) -> List[RubricCriterion]:
    """If any weight is provided, require all to be provided and total 100%."""
    weights = [c.weight for c in criteria]
    if all(w is None for w in weights):
        return criteria
    if any(w is None for w in weights):
        raise ValueError("Either provide weights for every criterion or for none.")
    total = sum(w for w in weights if w is not None)
    if abs(total - 100) > 0.01:
        raise ValueError(f"Rubric weights must total 100%. Current total: {total}%.")
    return criteria


# ---------------------------------------------------------------------------
# Question configuration (faculty authored)
# ---------------------------------------------------------------------------


class QuestionSample(BaseModel):
    """A worked example shown to students in the question preview."""

    input: str = Field(default="", max_length=4000)
    output: str = Field(default="", max_length=4000)
    explanation: str = Field(default="", max_length=2000)


class QuestionTestCase(BaseModel):
    """An executable IO test case.

    ``hidden`` cases are used for grading only and are never returned to
    students — neither by the preview nor by the workspace endpoints.
    """

    name: str = Field(..., min_length=1, max_length=120)
    stdin: str = Field(default="", max_length=20000)
    expected_stdout: str = Field(default="", max_length=20000)
    hidden: bool = False
    marks: Optional[float] = Field(default=None, ge=0)


class SqlColumnSpec(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    type: str = Field(default="TEXT", max_length=40)
    description: str = Field(default="", max_length=400)


class SqlTableSpec(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    description: str = Field(default="", max_length=1000)
    columns: List[SqlColumnSpec] = Field(default_factory=list)


class SqlQuestionConfig(BaseModel):
    """Faculty-defined database for a SQL question.

    ``schema_sql`` / ``sample_data_sql`` are executed inside a throwaway,
    in-memory SQLite database in the sandbox — never against production data.
    ``expected_columns`` / ``expected_rows`` are the answer key and are never
    exposed to students.
    """

    tables: List[SqlTableSpec] = Field(default_factory=list, max_length=30)
    schema_sql: str = Field(default="", max_length=40000)
    sample_data_sql: str = Field(default="", max_length=40000)
    expected_columns: List[str] = Field(default_factory=list, max_length=80)
    expected_rows: List[List[str]] = Field(default_factory=list, max_length=500)
    allowed_keywords: List[str] = Field(default_factory=list, max_length=40)


class AssessmentQuestion(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1, max_length=200)
    statement: str = Field(..., min_length=1, max_length=20000)
    submission_type: SubmissionType = "code"
    marks: float = Field(default=10, gt=0, le=1000)
    # Permitted languages for *this* question. Empty means "inherit the
    # assessment-level allowed_languages".
    allowed_languages: List[str] = Field(default_factory=list, max_length=20)
    input_format: str = Field(default="", max_length=4000)
    output_format: str = Field(default="", max_length=4000)
    constraints: str = Field(default="", max_length=4000)
    samples: List[QuestionSample] = Field(default_factory=list, max_length=20)
    test_cases: List[QuestionTestCase] = Field(default_factory=list, max_length=100)
    sql: Optional[SqlQuestionConfig] = None
    # Theory questions may carry faculty-only marking guidance.
    expected_answer_notes: str = Field(default="", max_length=8000)
    time_limit_seconds: Optional[int] = Field(default=None, ge=1, le=600)

    @model_validator(mode="after")
    def _check(self):
        unknown = [l for l in self.allowed_languages if l not in CODE_LANGUAGE_IDS]
        if unknown:
            raise ValueError(
                f"Question '{self.id}' lists unsupported languages: {', '.join(sorted(unknown))}."
            )
        if self.submission_type == "sql" and self.sql is None:
            raise ValueError(f"Question '{self.id}' is a SQL question but has no database configured.")
        return self


def _validate_questions(questions: List[AssessmentQuestion], assessment_type: str) -> None:
    seen = set()
    for q in questions:
        if q.id in seen:
            raise ValueError(f"Duplicate question id: '{q.id}'.")
        seen.add(q.id)
    if not questions:
        return
    expected = {"programming": "code", "sql": "sql", "theory": "theory"}.get(assessment_type)
    if expected and any(q.submission_type != expected for q in questions):
        raise ValueError(
            f"A '{assessment_type}' assessment may only contain '{expected}' questions. "
            "Use the 'mixed' assessment type to combine submission types."
        )


class AssessmentCreate(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    description: str = Field(..., min_length=10, max_length=3000)
    # Retained for backward compatibility with legacy Python assessments.
    programming_language: Literal["python"] = "python"
    assessment_type: AssessmentType = "programming"
    instructions: str = Field(default="", max_length=20000)
    requirements: str = Field(default="", max_length=3000)
    allowed_languages: List[str] = Field(default=["python"], max_length=20)
    duration_minutes: Optional[int] = Field(default=None, ge=1, le=1440)
    rubric_criteria: List[RubricCriterion] = Field(..., min_length=3, max_length=5)
    questions: List[AssessmentQuestion] = Field(default_factory=list, max_length=50)
    status: Literal["draft", "published", "archived"] = "published"
    deadline: Optional[datetime] = None

    @model_validator(mode="after")
    def _check(self):
        _validate_weights(self.rubric_criteria)
        unknown = [l for l in self.allowed_languages if l not in CODE_LANGUAGE_IDS]
        if unknown and self.assessment_type != "sql":
            raise ValueError(
                f"Unsupported languages: {', '.join(sorted(unknown))}. "
                f"Supported code languages: {', '.join(CODE_LANGUAGE_IDS)}."
            )
        _validate_questions(self.questions, self.assessment_type)
        return self


class AssessmentUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=3, max_length=200)
    description: Optional[str] = Field(default=None, min_length=10, max_length=3000)
    assessment_type: Optional[AssessmentType] = None
    instructions: Optional[str] = Field(default=None, max_length=20000)
    requirements: Optional[str] = Field(default=None, max_length=3000)
    allowed_languages: Optional[List[str]] = Field(default=None, max_length=20)
    duration_minutes: Optional[int] = Field(default=None, ge=1, le=1440)
    rubric_criteria: Optional[List[RubricCriterion]] = Field(default=None, min_length=3, max_length=5)
    questions: Optional[List[AssessmentQuestion]] = Field(default=None, max_length=50)
    status: Optional[Literal["draft", "published", "archived"]] = None
    deadline: Optional[datetime] = None

    @model_validator(mode="after")
    def _check(self):
        if self.rubric_criteria is not None:
            _validate_weights(self.rubric_criteria)
        if self.allowed_languages is not None:
            unknown = [l for l in self.allowed_languages if l not in CODE_LANGUAGE_IDS]
            if unknown and self.assessment_type != "sql":
                raise ValueError(f"Unsupported languages: {', '.join(sorted(unknown))}.")
        if self.questions is not None:
            _validate_questions(self.questions, self.assessment_type or "mixed")
        return self


class AssessmentResponse(BaseModel):
    id: str
    title: str
    description: str
    programming_language: str
    requirements: str = ""
    rubric_criteria: List[RubricCriterion]
    created_at: datetime
    deadline: Optional[datetime] = None
    status: str
    submission_count: Optional[int] = 0
    # Ownership, surfaced so reviewers can tell which queue an assessment
    # belongs to (their own vs unassigned/institution-wide).
    created_by: Optional[str] = None
    created_by_name: Optional[str] = None
    # Multi-language / SQL / mixed assessment configuration.
    assessment_type: str = "programming"
    instructions: str = ""
    allowed_languages: List[str] = Field(default_factory=list)
    duration_minutes: Optional[int] = None
    questions: List[AssessmentQuestion] = Field(default_factory=list)
    total_marks: float = 0.0


# ---------------------------------------------------------------------------
# Student-facing preview (no hidden tests, no answer keys)
# ---------------------------------------------------------------------------


class PreviewSample(BaseModel):
    input: str = ""
    output: str = ""
    explanation: str = ""


class PreviewQuestion(BaseModel):
    id: str
    title: str
    statement: str
    submission_type: str
    marks: float
    allowed_languages: List[str] = Field(default_factory=list)
    input_format: str = ""
    output_format: str = ""
    constraints: str = ""
    samples: List[PreviewSample] = Field(default_factory=list)
    visible_tests: List[Dict[str, Any]] = Field(default_factory=list)
    hidden_test_count: int = 0
    sql_tables: List[SqlTableSpec] = Field(default_factory=list)
    sql_schema: str = ""
    sql_sample_data: str = ""


class AttemptSummary(BaseModel):
    id: str
    assessment_id: str
    status: str
    started_at: datetime
    expires_at: Optional[datetime] = None
    submitted_at: Optional[datetime] = None
    seconds_remaining: Optional[int] = None
    answers: List["AttemptAnswer"] = Field(default_factory=list)


class AttemptAnswer(BaseModel):
    question_id: str
    language: Optional[str] = None
    code: Optional[str] = None
    query: Optional[str] = None
    text_answer: Optional[str] = None
    updated_at: Optional[datetime] = None


class AssessmentPreview(BaseModel):
    id: str
    title: str
    description: str
    instructions: str = ""
    requirements: str = ""
    assessment_type: str = "programming"
    status: str
    deadline: Optional[datetime] = None
    duration_minutes: Optional[int] = None
    rubric_criteria: List[RubricCriterion] = Field(default_factory=list)
    total_marks: float = 0.0
    allowed_languages: List[str] = Field(default_factory=list)
    questions: List[PreviewQuestion] = Field(default_factory=list)
    submission_count: int = 0
    # Active attempt is reported but *not* created by the preview endpoint.
    active_attempt: Optional[AttemptSummary] = None
    submitted_attempt_count: int = 0
    generated_at: datetime


AttemptSummary.model_rebuild()


class AttemptStartResponse(BaseModel):
    attempt: AttemptSummary
    server_time: datetime
    resumed: bool = False


class AttemptAnswerUpdate(BaseModel):
    language: Optional[str] = None
    code: Optional[str] = Field(default=None, max_length=200000)
    query: Optional[str] = Field(default=None, max_length=50000)
    text_answer: Optional[str] = Field(default=None, max_length=50000)


class AttemptSubmitRequest(BaseModel):
    explanation: str = Field(default="", max_length=5000)
    cloud_ai_consent: bool = False
    proctoring_violation_count: int = 0


class QuestionResult(BaseModel):
    question_id: str
    title: str
    submission_type: str
    language: Optional[str] = None
    status: str
    tests_total: int = 0
    tests_passed: int = 0
    marks_available: float = 0.0
    marks_awarded: Optional[float] = None
    detail: str = ""
    execution_time: float = 0.0


class AttemptSubmitResponse(BaseModel):
    attempt_id: str
    submission_id: str
    status: str
    submitted_at: datetime
    results: List[QuestionResult] = Field(default_factory=list)
    total_marks_available: float = 0.0
    total_marks_awarded: float = 0.0
    provisional_note: str
