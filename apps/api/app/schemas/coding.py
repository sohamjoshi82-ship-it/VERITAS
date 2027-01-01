"""Schemas for the language-agnostic execution API (code + SQL)."""

from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class LanguageInfo(BaseModel):
    """Public description of one execution runtime.

    ``available`` is only ever ``False`` for privileged (faculty/admin) callers
    that explicitly ask for the full catalog — students only ever receive the
    runtimes that are actually provisioned.
    """

    id: str
    label: str
    monaco_id: str
    extension: str
    kind: str  # "interpreted" | "compiled" | "sql"
    starter_code: str = ""
    notes: str = ""
    available: bool = True


class RunCodeRequest(BaseModel):
    language: str = Field(..., min_length=1, max_length=32)
    code: str = Field(..., min_length=1, max_length=200_000)
    # "run" executes the program once with ``stdin``; "tests" executes the
    # question's configured test cases (requires assessment_id + question_id).
    mode: Literal["run", "tests"] = "run"
    stdin: str = Field(default="", max_length=50_000)
    # When supplied together with ``question_id`` the run is validated against
    # the question's configuration (permitted languages, visible tests).
    assessment_id: Optional[str] = None
    question_id: Optional[str] = None
    # Faculty-only: include the question's hidden test cases in the run.
    include_hidden: bool = False


class TestResultItem(BaseModel):
    name: str
    passed: bool
    status: str
    exit_code: int
    stdin: str = ""
    expected_stdout: str = ""
    actual_stdout: str = ""
    stderr: str = ""


class RunCodeResponse(BaseModel):
    language: str
    status: str  # completed | timeout | error | infrastructure_error
    exit_code: int
    stdout: str = ""
    stderr: str = ""
    compile_output: str = ""
    execution_time: float = 0.0
    passed: bool = False
    tests_total: int = 0
    tests_passed: int = 0
    test_results: List[TestResultItem] = Field(default_factory=list)


class RunSqlRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=2000)
    # Preferred: an assessment question id whose isolated database is used.
    assessment_id: Optional[str] = None
    question_id: Optional[str] = None
    # Ad-hoc runs (faculty/testing a schema) may supply the DDL directly.
    schema_sql: Optional[str] = Field(default=None, max_length=40_000)
    sample_data_sql: Optional[str] = Field(default=None, max_length=40_000)


class RunSqlResponse(BaseModel):
    status: str  # completed | error | timeout | infrastructure_error
    columns: List[str] = Field(default_factory=list)
    rows: List[List[str]] = Field(default_factory=list)
    row_count: int = 0
    truncated: bool = False
    error: str = ""
    execution_time: float = 0.0
    # Only populated for faculty runs against a question with a stored answer key.
    passed: Optional[bool] = None
    tests_total: int = 0
    tests_passed: int = 0
