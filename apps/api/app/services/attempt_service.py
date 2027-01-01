"""Attempt lifecycle + language-agnostic grading for assessment questions.

Everything in here is derived from real execution: a question is only ever
marked as passed when the configured test cases (or the stored SQL answer key)
actually matched inside the sandbox. Nothing is simulated, and hidden test
cases / answer keys never leave this module.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.core.errors import VeritasError
from app.schemas.assessment import AttemptAnswer, AttemptSummary
from app.services.languages.registry import LANGUAGES, image_available
from app.services.sandbox_runner import sandbox

ATTEMPTS = "attempts"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _as_aware(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


# ---------------------------------------------------------------------------
# Assessment / question helpers
# ---------------------------------------------------------------------------


def normalize_assessment(doc: Dict[str, Any]) -> Dict[str, Any]:
    """Fill defaults so legacy Python-only assessments behave identically."""
    if not doc:
        return {}
    out = dict(doc)
    out.setdefault("assessment_type", "programming")
    out.setdefault("instructions", "")
    out.setdefault("duration_minutes", None)
    out.setdefault("questions", [])
    langs = out.get("allowed_languages")
    if not langs:
        legacy = str(out.get("programming_language") or "python").lower()
        out["allowed_languages"] = [legacy] if legacy in LANGUAGES else ["python"]
    return out


def find_question(assessment: Dict[str, Any], question_id: str) -> Dict[str, Any]:
    for q in normalize_assessment(assessment).get("questions") or []:
        if str(q.get("id")) == str(question_id):
            return q
    raise VeritasError("Question not found.", status_code=404, code="QUESTION_NOT_FOUND")


def question_permitted_languages(assessment: Dict[str, Any], question: Dict[str, Any]) -> List[str]:
    configured = [l for l in (question.get("allowed_languages") or []) if l in LANGUAGES]
    if configured:
        return configured
    return [l for l in (normalize_assessment(assessment).get("allowed_languages") or []) if l in LANGUAGES]


def available_permitted_languages(
    assessment: Dict[str, Any], question: Dict[str, Any]
) -> List[str]:
    """Configured languages whose runtime is actually provisioned right now."""
    return [
        lang
        for lang in question_permitted_languages(assessment, question)
        if lang in LANGUAGES and image_available(LANGUAGES[lang])
    ]


def visible_tests(question: Dict[str, Any]) -> List[Dict[str, Any]]:
    return [t for t in (question.get("test_cases") or []) if not t.get("hidden")]


def graded_tests(question: Dict[str, Any], include_hidden: bool = True) -> List[Dict[str, Any]]:
    tests = list(question.get("test_cases") or [])
    if not include_hidden:
        tests = [t for t in tests if not t.get("hidden")]
    return [
        {
            "name": t.get("name") or f"test {i + 1}",
            "stdin": t.get("stdin") or "",
            "expected_stdout": t.get("expected_stdout") or "",
            "marks": t.get("marks"),
        }
        for i, t in enumerate(tests)
    ]


def _marks_for(question: Dict[str, Any], tests: List[Dict[str, Any]], passed: int, passed_names: List[str]) -> float:
    """Award marks either from per-test weights or proportionally."""
    total_marks = float(question.get("marks") or 0)
    if not tests:
        return 0.0
    weighted = [t.get("marks") for t in tests]
    if all(w is not None for w in weighted) and sum(float(w) for w in weighted) > 0:
        earned = 0.0
        weight_sum = 0.0
        for t in tests:
            weight = float(t.get("marks") or 0)
            weight_sum += weight
            if t.get("name") in passed_names:
                earned += weight
        if weight_sum <= 0:
            return 0.0
        return round(total_marks * (earned / weight_sum), 2)
    return round(total_marks * (passed / len(tests)), 2)


# ---------------------------------------------------------------------------
# Attempt serialisation / timing
# ---------------------------------------------------------------------------


def attempt_seconds_remaining(attempt: Dict[str, Any], now: Optional[datetime] = None) -> Optional[int]:
    expires_at = _as_aware(attempt.get("expires_at"))
    if expires_at is None:
        return None
    now = now or _now()
    return max(0, int((expires_at - now).total_seconds()))


def attempt_is_expired(attempt: Dict[str, Any], now: Optional[datetime] = None) -> bool:
    remaining = attempt_seconds_remaining(attempt, now)
    return remaining is not None and remaining <= 0


def to_answer_model(raw: Dict[str, Any]) -> AttemptAnswer:
    return AttemptAnswer(
        question_id=str(raw.get("question_id")),
        language=raw.get("language"),
        code=raw.get("code"),
        query=raw.get("query"),
        text_answer=raw.get("text_answer"),
        updated_at=_as_aware(raw.get("updated_at")),
    )


def attempt_to_summary(
    attempt: Dict[str, Any], now: Optional[datetime] = None, include_answers: bool = True
) -> AttemptSummary:
    now = now or _now()
    answers = [to_answer_model(a) for a in (attempt.get("question_answers") or [])] if include_answers else []
    return AttemptSummary(
        id=str(attempt.get("_id")),
        assessment_id=str(attempt.get("assessment_id")),
        status=attempt.get("status", "active"),
        started_at=_as_aware(attempt.get("started_at")) or now,
        expires_at=_as_aware(attempt.get("expires_at")),
        submitted_at=_as_aware(attempt.get("submitted_at")),
        seconds_remaining=attempt_seconds_remaining(attempt, now),
        answers=answers,
    )


def answer_map(attempt: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    return {str(a.get("question_id")): a for a in (attempt.get("question_answers") or [])}


# ---------------------------------------------------------------------------
# Grading
# ---------------------------------------------------------------------------


def _status_from_execution(result) -> str:
    if getattr(result, "compile_failed", False):
        return "compile_error"
    if result.status == "timeout":
        return "timeout"
    if result.status == "infrastructure_error":
        return "infrastructure_error"
    if result.tests_total > 0:
        return "passed" if result.passed else "failed"
    if result.exit_code != 0:
        return "runtime_error"
    return "completed"


def _question_result(
    question: Dict[str, Any],
    *,
    status: str,
    language: Optional[str] = None,
    tests_total: int = 0,
    tests_passed: int = 0,
    marks_awarded: Optional[float] = None,
    detail: str = "",
    execution_time: float = 0.0,
) -> Dict[str, Any]:
    return {
        "question_id": str(question.get("id")),
        "title": question.get("title") or "Question",
        "submission_type": question.get("submission_type") or "code",
        "language": language,
        "status": status,
        "tests_total": tests_total,
        "tests_passed": tests_passed,
        "marks_available": float(question.get("marks") or 0),
        "marks_awarded": marks_awarded,
        "detail": detail,
        "execution_time": execution_time,
    }


def _sql_source(cfg: Dict[str, Any]) -> str:
    parts = [cfg.get("schema_sql") or "", cfg.get("sample_data_sql") or ""]
    return "\n".join(p for p in parts if p.strip())


async def run_question(
    assessment: Dict[str, Any],
    question: Dict[str, Any],
    answer: Dict[str, Any],
    *,
    include_hidden: bool = True,
) -> Tuple[Dict[str, Any], Any]:
    """Execute one question's answer and return (result dict, raw outcome)."""
    qtype = question.get("submission_type") or "code"

    if qtype == "theory":
        text = (answer or {}).get("text_answer") or ""
        if not text.strip():
            return _question_result(question, status="not_attempted", detail="No answer was saved."), None
        return (
            _question_result(
                question,
                status="recorded",
                detail="Written answer recorded for faculty review.",
            ),
            None,
        )

    if qtype == "sql":
        query = (answer or {}).get("query") or ""
        if not query.strip():
            return _question_result(question, status="not_attempted", detail="No query was saved."), None
        cfg = question.get("sql") or {}
        expected = cfg.get("expected_rows") or []
        outcome = await sandbox.run_sql(
            _sql_source(cfg),
            query,
            expected_rows=expected if (expected and include_hidden) else None,
        )
        if outcome.status == "timeout":
            return (
                _question_result(question, status="timeout", language="sql", detail="Query timed out."),
                outcome,
            )
        if outcome.status in ("error", "infrastructure_error"):
            return (
                _question_result(
                    question,
                    status=outcome.status,
                    language="sql",
                    detail=outcome.error or "Query failed.",
                    execution_time=outcome.execution_time,
                ),
                outcome,
            )
        tests_total = outcome.tests_total
        tests_passed = outcome.tests_passed
        if tests_total == 0:
            return (
                _question_result(
                    question,
                    status="completed",
                    language="sql",
                    detail="Query executed. No stored answer key — manual review required.",
                    execution_time=outcome.execution_time,
                ),
                outcome,
            )
        passed = bool(outcome.passed)
        return (
            _question_result(
                question,
                status="passed" if passed else "failed",
                language="sql",
                tests_total=tests_total,
                tests_passed=tests_passed,
                marks_awarded=float(question.get("marks") or 0) if passed else 0.0,
                detail="Result set matched the expected output." if passed else "Result set did not match the expected output.",
                execution_time=outcome.execution_time,
            ),
            outcome,
        )

    # code question
    code = (answer or {}).get("code") or ""
    if not code.strip():
        return _question_result(question, status="not_attempted", detail="No code was saved."), None

    language = (answer or {}).get("language") or ""
    permitted = question_permitted_languages(assessment, question)
    if language not in permitted:
        language = permitted[0] if permitted else "python"
    if language not in LANGUAGES:
        raise VeritasError(
            f"Language '{language}' is not supported by VERITAS.",
            status_code=400,
            code="UNSUPPORTED_LANGUAGE",
        )

    tests = graded_tests(question, include_hidden)
    result = await sandbox.run(language=language, student_code=code, test_cases=tests)
    status = _status_from_execution(result)
    passed_names = [t.name for t in (result.test_results or []) if getattr(t, "passed", False)]
    marks = None
    if result.tests_total > 0:
        marks = _marks_for(question, tests, result.tests_passed, passed_names)
    detail = ""
    if status == "compile_error":
        detail = (result.compile_output or result.stderr or "Compilation failed.").strip()
    elif status in ("timeout", "infrastructure_error"):
        detail = result.stderr or "Execution did not complete."
    elif result.tests_total:
        detail = f"{result.tests_passed}/{result.tests_total} test cases passed."
    else:
        detail = "Program executed. No test cases configured."
    return (
        _question_result(
            question,
            status=status,
            language=language,
            tests_total=result.tests_total,
            tests_passed=result.tests_passed,
            marks_awarded=marks,
            detail=detail,
            execution_time=result.execution_time,
        ),
        result,
    )


async def grade_attempt(
    assessment: Dict[str, Any], answers: Dict[str, Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """Grade every configured question of an assessment against saved answers."""
    results: List[Dict[str, Any]] = []
    for question in normalize_assessment(assessment).get("questions") or []:
        answer = answers.get(str(question.get("id"))) or {}
        result, _ = await run_question(assessment, question, answer, include_hidden=True)
        results.append(result)
    return results


def primary_answer(
    assessment: Dict[str, Any], answers: Dict[str, Dict[str, Any]]
) -> Tuple[str, str, str]:
    """Derive (source_code, language, filename_extension) for the legacy submission."""
    questions = normalize_assessment(assessment).get("questions") or []
    code_question = next(
        (q for q in questions if (q.get("submission_type") or "code") == "code"), None
    )
    sql_question = next((q for q in questions if q.get("submission_type") == "sql"), None)
    theory_question = next((q for q in questions if q.get("submission_type") == "theory"), None)

    if len(questions) <= 1:
        if code_question:
            a = answers.get(str(code_question.get("id"))) or {}
            lang = a.get("language") or "python"
            ext = LANGUAGES[lang].extension if lang in LANGUAGES else ".txt"
            return (a.get("code") or ""), lang, ext
        if sql_question:
            a = answers.get(str(sql_question.get("id"))) or {}
            return (a.get("query") or ""), "sql", ".sql"
        if theory_question:
            a = answers.get(str(theory_question.get("id"))) or {}
            return (a.get("text_answer") or ""), "text", ".txt"
        return "", "python", ".py"

    blocks: List[str] = []
    for question in questions:
        answer = answers.get(str(question.get("id"))) or {}
        title = question.get("title") or question.get("id")
        qtype = question.get("submission_type") or "code"
        if qtype == "sql":
            body = answer.get("query") or ""
        elif qtype == "theory":
            body = answer.get("text_answer") or ""
        else:
            body = answer.get("code") or ""
        if body.strip():
            blocks.append(f"-- {title} ({qtype})\n{body}")
    combined = "\n\n".join(blocks)
    if code_question:
        a = answers.get(str(code_question.get("id"))) or {}
        lang = a.get("language") or "python"
        ext = LANGUAGES[lang].extension if lang in LANGUAGES else ".txt"
        return combined, lang, ext
    if sql_question:
        return combined, "sql", ".sql"
    return combined, "text", ".txt"
