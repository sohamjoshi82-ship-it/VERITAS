import ast
from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, status

from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.schemas.practical import (
    PracticalRunRequest,
    PracticalRunResponse,
    PracticalTaskPublic,
)
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY, ROLE_STUDENT
from app.services.practical_service import (
    VALIDATION_RETRY_INSTRUCTIONS,
    generate_practical_task,
)
from app.services.sandbox_runner import sandbox
from app.utils.access import ensure_not_suspended, ensure_submission_access
from app.utils.oid import parse_object_id, serialize_doc

router = APIRouter(prefix="/practical", tags=["practical"])

ANY_ROLE = (ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)


def _to_public_task(doc: dict) -> PracticalTaskPublic:
    s = serialize_doc(doc)
    test_summary = [
        f"{tc.get('name', 'test')}: {tc.get('description', '')}"
        for tc in s.get("test_cases", [])
    ]
    return PracticalTaskPublic(
        id=s["id"],
        submission_id=s["submission_id"],
        task_description=s["task_description"],
        task_type=s.get("task_type", "modification"),
        original_code=s["original_code"],
        test_summary=test_summary,
        llm_source=s.get("llm_source", "live"),
        validation_status=s.get("validation_status", "unvalidated"),
        created_at=s["created_at"],
    )


def _passing_test_names(stdout: str) -> set:
    """Names the harness reported with a `[PASS]` line for the reference run."""
    names = set()
    for line in (stdout or "").splitlines():
        line = line.strip()
        if line.startswith("[PASS] "):
            names.add(line[len("[PASS] "):].strip())
    return names


def _defined_names(code: str) -> set:
    """Top-level class/function names a snippet defines."""
    try:
        module = ast.parse(code or "")
    except SyntaxError:
        return set()
    return {
        node.name
        for node in module.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
    }


def _uniform_test_names(generated: dict, result) -> list:
    """Keep only tests the reference solution passed AND that actually exercise it.

    A test that redefines the submission's own classes/functions never runs the student's code,
    so it passes no matter what was submitted. Such tests are dropped as unusable.
    """
    passing = _passing_test_names(result.stdout)
    reference_names = _defined_names(generated["reference_solution"])
    kept = []
    for tc in generated["test_cases"]:
        if (tc.get("name") or "").strip() not in passing:
            continue
        if reference_names & _defined_names(tc.get("test_code", "")):
            continue
        kept.append(tc)
    return kept


async def _validate_against_reference(
    generated: dict, llm_source: str, sub: dict
) -> tuple[dict, str, str]:
    """Keep only the generated tests that the reference solution actually passes and exercises.

    Tests the reference fails, or that redefine the submission instead of calling it, are unusable:
    a correct submission would be marked wrong (or any submission wrongly marked right). We drop
    them, retry once with stricter instructions if nothing survived, and if the result is still
    unusable we tag the task ``unvalidated`` so it is never auto-graded as a failure.
    """
    result = await sandbox.run(
        student_code=generated["reference_solution"],
        test_cases=generated["test_cases"],
    )
    kept = _uniform_test_names(generated, result)
    if kept:
        return {**generated, "test_cases": kept}, llm_source, "validated"
    # Retrying the model cannot help when the sandbox itself is unavailable.
    if result.status == "infrastructure_error":
        return generated, llm_source, "unvalidated"

    retry, retry_source = await generate_practical_task(
        source_code=sub["source_code"],
        ast_summary=sub["artifact_summary"],
        demo_sample_key=sub.get("demo_sample_key"),
        extra_instructions=VALIDATION_RETRY_INSTRUCTIONS,
        cloud_consent=bool(sub.get("cloud_ai_consent", False)),
    )
    retry_result = await sandbox.run(
        student_code=retry["reference_solution"],
        test_cases=retry["test_cases"],
    )
    retry_kept = _uniform_test_names(retry, retry_result)
    if retry_kept:
        return {**retry, "test_cases": retry_kept}, retry_source, "validated"
    return retry, retry_source, "unvalidated"


async def _ensure_access_for_submission(db, user: Dict[str, Any], submission_id: str) -> dict:
    sub_oid = parse_object_id(submission_id, "submission_id")
    sub = await db.submissions.find_one({"_id": sub_oid})
    if not sub:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, sub)
    return sub


@router.get("/{submission_id}", response_model=PracticalTaskPublic)
async def get_practical_task(
    submission_id: str, user: Dict[str, Any] = Depends(require_roles(*ANY_ROLE))
):
    db = get_database()
    await _ensure_access_for_submission(db, user, submission_id)
    task = await db.practical_tasks.find_one({"submission_id": submission_id})
    if not task:
        raise VeritasError("Practical task not found.", status_code=404, code="NOT_FOUND")
    return _to_public_task(task)


@router.post("/{submission_id}/generate", response_model=PracticalTaskPublic)
async def create_practical_task(
    submission_id: str,
    force: bool = False,
    user: Dict[str, Any] = Depends(require_roles(*ANY_ROLE)),
):
    db = get_database()
    sub = await _ensure_access_for_submission(db, user, submission_id)

    existing = await db.practical_tasks.find_one({"submission_id": submission_id})
    if existing and not force:
        return _to_public_task(existing)
    if existing and force:
        await db.practical_tasks.delete_many({"submission_id": submission_id})
        await db.runs.delete_many({"practical_task_id": str(existing["_id"])})

    if not sub.get("artifact_summary"):
        raise VeritasError(
            "Run code analysis before generating a practical task.",
            status_code=400,
            code="ANALYSIS_REQUIRED",
        )

    generated, llm_source = await generate_practical_task(
        source_code=sub["source_code"],
        ast_summary=sub["artifact_summary"],
        demo_sample_key=sub.get("demo_sample_key"),
        cloud_consent=bool(sub.get("cloud_ai_consent", False)),
    )
    generated, llm_source, validation_status = await _validate_against_reference(
        generated, llm_source, sub
    )

    doc = {
        "submission_id": submission_id,
        "task_description": generated["task_description"],
        "task_type": generated.get("task_type", "modification"),
        "original_code": generated.get("starter_code") or sub["source_code"],
        "reference_solution": generated["reference_solution"],
        "test_cases": generated["test_cases"],
        "llm_source": llm_source,
        "validation_status": validation_status,
        "created_at": datetime.now(timezone.utc),
    }
    res = await db.practical_tasks.insert_one(doc)
    created = await db.practical_tasks.find_one({"_id": res.inserted_id})
    return _to_public_task(created)


async def _ensure_access_for_task(db, user: Dict[str, Any], task_id: str) -> dict:
    task_oid = parse_object_id(task_id, "task_id")
    task = await db.practical_tasks.find_one({"_id": task_oid})
    if not task:
        raise VeritasError("Practical task not found.", status_code=404, code="NOT_FOUND")
    await _ensure_access_for_submission(db, user, task["submission_id"])
    return task


@router.post("/{task_id}/run", response_model=PracticalRunResponse)
async def run_practical_code(
    task_id: str,
    payload: PracticalRunRequest,
    user: Dict[str, Any] = Depends(require_roles(*ANY_ROLE)),
):
    db = get_database()
    task = await _ensure_access_for_task(db, user, task_id)

    # A suspended submission (repeated proctoring violations) blocks further work.
    sub = await db.submissions.find_one(
        {"_id": parse_object_id(task["submission_id"], "submission_id")}
    )
    if sub:
        ensure_not_suspended(sub)

    result = await sandbox.run(
        student_code=payload.submitted_code,
        test_cases=task.get("test_cases", []),
    )

    run_doc = {
        "practical_task_id": task_id,
        "submitted_code": payload.submitted_code,
        "execution_status": result.status,
        "stdout": result.stdout,
        "stderr": result.stderr,
        "execution_time": result.execution_time,
        "exit_code": result.exit_code,
        "passed": result.passed,
        "tests_total": result.tests_total,
        "tests_passed": result.tests_passed,
        "created_at": datetime.now(timezone.utc),
    }
    res = await db.runs.insert_one(run_doc)
    created = await db.runs.find_one({"_id": res.inserted_id})
    return PracticalRunResponse(**serialize_doc(created))


@router.get("/{task_id}/runs", response_model=List[PracticalRunResponse])
async def list_practical_runs(
    task_id: str, user: Dict[str, Any] = Depends(require_roles(*ANY_ROLE))
):
    db = get_database()
    await _ensure_access_for_task(db, user, task_id)
    cursor = db.runs.find({"practical_task_id": task_id}).sort("created_at", -1)
    runs: List[PracticalRunResponse] = []
    async for doc in cursor:
        runs.append(PracticalRunResponse(**serialize_doc(doc)))
    return runs
