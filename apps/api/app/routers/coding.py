"""Language-agnostic execution API.

Students run code against the languages their assessment permits; faculty can
additionally inspect the full runtime catalog (including runtimes whose Docker
image is not provisioned) and run a question's hidden test cases.
"""

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, Query

from app.core.database import get_database
from app.core.deps import get_current_user, require_roles
from app.core.errors import VeritasError
from app.schemas.coding import (
    LanguageInfo,
    RunCodeRequest,
    RunCodeResponse,
    RunSqlRequest,
    RunSqlResponse,
    TestResultItem,
)
from app.services.attempt_service import (
    find_question,
    graded_tests,
    normalize_assessment,
    question_permitted_languages,
)
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY, ROLE_STUDENT
from app.services.languages.registry import CATALOG_ORDER, LANGUAGES, image_available
from app.services.languages.runner import validate_read_only_query
from app.services.sandbox_runner import sandbox
from app.utils.access import is_privileged
from app.utils.oid import parse_object_id

router = APIRouter(prefix="/coding", tags=["coding"])

RUNNERS = (ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)


def _spec_or_404(language: str):
    spec = LANGUAGES.get((language or "").strip().lower())
    if spec is None:
        raise VeritasError(
            f"Language '{language}' is not supported by VERITAS.",
            status_code=400,
            code="UNSUPPORTED_LANGUAGE",
        )
    return spec


def _require_runtime(spec) -> None:
    """Never route work to a runtime whose execution image is not provisioned."""
    if not image_available(spec):
        raise VeritasError(
            f"The {spec.label} runtime is not available on this deployment.",
            status_code=503,
            code="RUNTIME_UNAVAILABLE",
        )


@router.get("/languages", response_model=List[LanguageInfo])
async def list_languages(
    user: Dict[str, Any] = Depends(get_current_user),
    include_unavailable: bool = Query(
        default=False,
        description="Faculty/admin only: include runtimes whose execution image is not provisioned.",
    ),
):
    """The languages a caller may actually use right now.

    Students only ever see provisioned runtimes, so a language that cannot be
    executed is never presented as available.
    """
    show_all = include_unavailable and is_privileged(user)
    catalog: List[LanguageInfo] = []
    for lang_id in CATALOG_ORDER:
        spec = LANGUAGES[lang_id]
        available = image_available(spec)
        if not available and not show_all:
            continue
        catalog.append(
            LanguageInfo(
                id=spec.id,
                label=spec.label,
                monaco_id=spec.monaco_id,
                extension=spec.extension,
                kind=spec.kind,
                starter_code=spec.starter_code,
                notes=spec.notes,
                available=available,
            )
        )
    return catalog


async def _load_question_context(
    assessment_id: str, question_id: str, user: Dict[str, Any]
) -> Dict[str, Any]:
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    doc = await db.assessments.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    if not is_privileged(user) and doc.get("status") != "published":
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    assessment = normalize_assessment(doc)
    question = find_question(assessment, question_id)
    return {"assessment": assessment, "question": question}


@router.post("/run", response_model=RunCodeResponse)
async def run_code(
    payload: RunCodeRequest,
    user: Dict[str, Any] = Depends(require_roles(*RUNNERS)),
):
    """Compile (if required) and execute code in the isolated sandbox."""
    spec = _spec_or_404(payload.language)
    if spec.is_sql:
        raise VeritasError(
            "Use the SQL execution endpoint for SQL submissions.",
            status_code=400,
            code="USE_SQL_ENDPOINT",
        )
    _require_runtime(spec)

    tests: List[Dict[str, Any]] = []
    if payload.mode == "tests":
        if not (payload.assessment_id and payload.question_id):
            raise VeritasError(
                "Test-case runs require an assessment and question id.",
                status_code=400,
                code="MISSING_QUESTION_CONTEXT",
            )
        ctx = await _load_question_context(payload.assessment_id, payload.question_id, user)
        question = ctx["question"]
        if (question.get("submission_type") or "code") != "code":
            raise VeritasError(
                "This question is not a programming question.",
                status_code=400,
                code="NOT_A_CODE_QUESTION",
            )
        permitted = question_permitted_languages(ctx["assessment"], question)
        if payload.language not in permitted:
            raise VeritasError(
                f"{spec.label} is not permitted for this question. "
                f"Permitted: {', '.join(permitted) or 'none'}.",
                status_code=403,
                code="LANGUAGE_NOT_PERMITTED",
            )
        include_hidden = bool(payload.include_hidden) and is_privileged(user)
        tests = graded_tests(question, include_hidden=include_hidden)
        if not tests:
            raise VeritasError(
                "This question has no executable test cases configured.",
                status_code=400,
                code="NO_TEST_CASES",
            )

    result = (
        await sandbox.run(language=spec.id, student_code=payload.code, test_cases=tests)
        if tests
        else await sandbox.run_input(language=spec.id, code=payload.code, stdin=payload.stdin)
    )

    return RunCodeResponse(
        language=spec.id,
        status=result.status,
        exit_code=result.exit_code,
        stdout=result.stdout,
        stderr=result.stderr,
        compile_output=result.compile_output,
        execution_time=result.execution_time,
        passed=result.passed,
        tests_total=result.tests_total,
        tests_passed=result.tests_passed,
        test_results=[
            TestResultItem(
                name=t.name,
                passed=t.passed,
                status=t.status,
                exit_code=t.exit_code,
                stdin=t.stdin,
                expected_stdout=t.expected_stdout,
                actual_stdout=t.actual_stdout,
                stderr=t.stderr,
            )
            for t in (result.test_results or [])
        ],
    )


@router.post("/sql/run", response_model=RunSqlResponse)
async def run_sql(
    payload: RunSqlRequest,
    user: Dict[str, Any] = Depends(require_roles(*RUNNERS)),
):
    """Execute a read-only query against a throwaway, isolated assessment database."""
    spec = _spec_or_404("sql")
    _require_runtime(spec)

    error = validate_read_only_query(payload.query)
    if error:
        raise VeritasError(error, status_code=400, code="INVALID_SQL")

    question = None
    if payload.assessment_id and payload.question_id:
        ctx = await _load_question_context(payload.assessment_id, payload.question_id, user)
        question = ctx["question"]
        if question.get("submission_type") != "sql":
            raise VeritasError(
                "This question is not a SQL question.",
                status_code=400,
                code="NOT_A_SQL_QUESTION",
            )
    elif not is_privileged(user):
        # Students may only ever query the database configured for their question.
        raise VeritasError(
            "Students must query an assessment question's database.",
            status_code=403,
            code="QUESTION_CONTEXT_REQUIRED",
        )

    if question is not None:
        cfg = question.get("sql") or {}
        schema_sql = "\n".join(
            part for part in [(cfg.get("schema_sql") or ""), (cfg.get("sample_data_sql") or "")] if part.strip()
        )
        expected_rows = cfg.get("expected_rows") or None
    else:
        schema_sql = "\n".join(
            part
            for part in [(payload.schema_sql or ""), (payload.sample_data_sql or "")]
            if part.strip()
        )
        expected_rows = None

    if not schema_sql.strip():
        raise VeritasError(
            "No schema was configured for this query.",
            status_code=400,
            code="NO_SCHEMA",
        )

    outcome = await sandbox.run_sql(
        schema_sql,
        payload.query,
        expected_rows=expected_rows if is_privileged(user) else None,
    )
    return RunSqlResponse(
        status=outcome.status,
        columns=outcome.columns,
        rows=outcome.rows,
        row_count=outcome.row_count,
        truncated=outcome.truncated,
        error=outcome.error,
        execution_time=outcome.execution_time,
        passed=outcome.passed,
        tests_total=outcome.tests_total,
        tests_passed=outcome.tests_passed,
    )
