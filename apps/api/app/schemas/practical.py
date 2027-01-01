from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class PracticalTestCase(BaseModel):
    name: str
    description: str
    test_code: str


class PracticalTaskPublic(BaseModel):
    id: str
    submission_id: str
    task_description: str
    task_type: Literal["modification", "debugging"] = "modification"
    original_code: str
    test_summary: List[str] = Field(default_factory=list)
    llm_source: str = "live"
    # "validated" only when the generated tests were confirmed to pass against the task's own
    # reference solution. Unvalidated tasks must never be auto-graded as a failure.
    validation_status: Literal["validated", "unvalidated"] = "unvalidated"
    created_at: datetime


class PracticalRunRequest(BaseModel):
    submitted_code: str = Field(..., min_length=1, max_length=100000)


class PracticalRunResponse(BaseModel):
    id: str
    practical_task_id: str
    execution_status: Literal["completed", "timeout", "error", "infrastructure_error"]
    exit_code: int
    stdout: str
    stderr: str
    execution_time: float
    passed: bool
    tests_total: int = 0
    tests_passed: int = 0
    created_at: datetime
