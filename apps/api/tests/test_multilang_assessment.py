"""Tests for multi-language assessments, SQL execution and the attempt lifecycle.

Docker is never required: the sandbox execution facade is stubbed so the tests
assert the *wiring* (which runtime is called, with which payload, and how the
result is graded / persisted) without fabricating execution inside production
code. Runtime *availability* is likewise simulated by patching the registry's
image probe.
"""

import pytest

from app.services.languages.registry import CATALOG_ORDER, SQL_LANGUAGE_ID
from app.services.languages.runner import ProgramTestResult, SqlOutcome
from app.services.sandbox_runner import SandboxResult, sandbox


# ---------------------------------------------------------------------------
# Helpers / fixtures
# ---------------------------------------------------------------------------


def _availability(*ids):
    def _fn(spec):
        return spec.id in ids

    return _fn


@pytest.fixture
def language_availability(monkeypatch):
    def _set(*ids):
        fn = _availability(*ids)
        monkeypatch.setattr("app.routers.coding.image_available", fn)
        monkeypatch.setattr("app.services.attempt_service.image_available", fn)

    return _set


@pytest.fixture
def stub_sandbox(monkeypatch):
    """Replace the Docker execution facade with deterministic, in-process stubs."""
    calls = {}

    async def fake_run(language, student_code, test_cases):
        calls["run"] = {"language": language, "code": student_code, "tests": test_cases}
        total = len(test_cases)
        results = [
            ProgramTestResult(name=t.get("name") or f"test {i + 1}", passed=True, status="passed")
            for i, t in enumerate(test_cases)
        ]
        return SandboxResult(
            status="completed",
            exit_code=0,
            stdout="stub-output",
            stderr="",
            execution_time=0.02,
            passed=total > 0,
            tests_total=total,
            tests_passed=total,
            test_results=results,
        )

    async def fake_run_input(language, code, stdin=""):
        calls["run_input"] = {"language": language, "code": code, "stdin": stdin}
        return SandboxResult(
            status="completed",
            exit_code=0,
            stdout=f"echo:{stdin}",
            stderr="",
            execution_time=0.01,
            passed=False,
            tests_total=0,
            tests_passed=0,
        )

    async def fake_run_sql(schema_sql, query, expected_rows=None):
        calls["run_sql"] = {
            "schema_sql": schema_sql,
            "query": query,
            "expected_rows": expected_rows,
        }
        passed = None
        total = 0
        matched = 0
        if expected_rows is not None:
            total = 1
            matched = 1
            passed = True
        return SqlOutcome(
            status="completed",
            columns=["name"],
            rows=[["Ada"]],
            row_count=1,
            execution_time=0.01,
            passed=passed,
            tests_total=total,
            tests_passed=matched,
        )

    monkeypatch.setattr(sandbox, "run", fake_run)
    monkeypatch.setattr(sandbox, "run_input", fake_run_input)
    monkeypatch.setattr(sandbox, "run_sql", fake_run_sql)
    return calls


def _rubric():
    return [
        {"name": "Correctness", "description": "Passes the test cases", "weight": 50},
        {"name": "Design", "description": "Reasonable approach", "weight": 30},
        {"name": "Style", "description": "Readable code", "weight": 20},
    ]


def _code_question(**over):
    q = {
        "id": "q1",
        "title": "Add two numbers",
        "statement": "Read two integers and print their sum.",
        "submission_type": "code",
        "marks": 10,
        "allowed_languages": [],
        "input_format": "Two integers",
        "output_format": "Their sum",
        "constraints": "0 <= n <= 10^9",
        "samples": [{"input": "1 2", "output": "3", "explanation": "1 + 2"}],
        "test_cases": [
            {"name": "sample", "stdin": "1 2", "expected_stdout": "3", "hidden": False},
            {"name": "secret", "stdin": "5 7", "expected_stdout": "12", "hidden": True},
        ],
    }
    q.update(over)
    return q


def _sql_question(**over):
    q = {
        "id": "s1",
        "title": "List students",
        "statement": "Return every student name.",
        "submission_type": "sql",
        "marks": 20,
        "input_format": "",
        "output_format": "",
        "constraints": "",
        "samples": [],
        "test_cases": [],
        "sql": {
            "tables": [
                {
                    "name": "students",
                    "description": "One row per student",
                    "columns": [{"name": "name", "type": "TEXT", "description": "Student name"}],
                }
            ],
            "schema_sql": "CREATE TABLE students (name TEXT);",
            "sample_data_sql": "INSERT INTO students VALUES ('Ada');",
            "expected_columns": ["name"],
            "expected_rows": [["SECRET_ANSWER_KEY"]],
            "allowed_keywords": ["SELECT"],
        },
    }
    q.update(over)
    return q


@pytest.fixture
def make_assessment(client, faculty_headers):
    async def _make(**over):
        payload = {
            "title": "Multi-language Lab",
            "description": "Solve the tasks using any permitted language.",
            "assessment_type": "programming",
            "allowed_languages": ["python", "cpp"],
            "duration_minutes": 30,
            "rubric_criteria": _rubric(),
            "questions": [_code_question()],
            "status": "published",
        }
        payload.update(over)
        resp = await client.post("/assessments", headers=faculty_headers, json=payload)
        assert resp.status_code == 201, resp.text
        return resp.json()

    return _make


# ---------------------------------------------------------------------------
# 1. Language catalog gating
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_language_catalog_only_shows_provisioned_runtimes(
    client, student_headers, language_availability
):
    language_availability("python")
    resp = await client.get("/coding/languages", headers=student_headers)
    assert resp.status_code == 200, resp.text
    assert {l["id"] for l in resp.json()} == {"python"}

    # A student cannot reveal unprovisioned runtimes, even by asking.
    resp = await client.get(
        "/coding/languages?include_unavailable=true", headers=student_headers
    )
    assert {l["id"] for l in resp.json()} == {"python"}


@pytest.mark.asyncio
async def test_faculty_can_inspect_full_catalog(client, faculty_headers, language_availability):
    language_availability("python")
    resp = await client.get(
        "/coding/languages?include_unavailable=true", headers=faculty_headers
    )
    assert resp.status_code == 200, resp.text
    ids = [l["id"] for l in resp.json()]
    assert ids == list(CATALOG_ORDER)
    unavailable = {l["id"] for l in resp.json() if not l["available"]}
    assert "cpp" in unavailable and "python" not in unavailable


# ---------------------------------------------------------------------------
# 2. Code execution
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_run_code_uses_configured_runtime(
    client, student_headers, language_availability, stub_sandbox
):
    language_availability("python")
    resp = await client.post(
        "/coding/run",
        headers=student_headers,
        json={"language": "python", "code": "print(1)", "mode": "run", "stdin": "hi"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["stdout"] == "echo:hi"
    assert stub_sandbox["run_input"]["language"] == "python"


@pytest.mark.asyncio
async def test_run_code_rejects_unsupported_language(client, student_headers):
    resp = await client.post(
        "/coding/run",
        headers=student_headers,
        json={"language": "brainfuck", "code": "++", "mode": "run"},
    )
    assert resp.status_code == 400
    assert resp.json()["error_code"] == "UNSUPPORTED_LANGUAGE"


@pytest.mark.asyncio
async def test_run_code_rejects_unprovisioned_runtime(
    client, student_headers, language_availability
):
    language_availability("python")
    resp = await client.post(
        "/coding/run",
        headers=student_headers,
        json={"language": "cpp", "code": "int main(){}", "mode": "run"},
    )
    assert resp.status_code == 503
    assert resp.json()["error_code"] == "RUNTIME_UNAVAILABLE"


@pytest.mark.asyncio
async def test_run_tests_enforces_permitted_language(
    client, student_headers, make_assessment, language_availability, stub_sandbox
):
    # java is provisioned but not permitted for the question, so the request
    # must be refused on permission grounds rather than runtime availability.
    language_availability("python", "cpp", "java")
    assessment = await make_assessment()  # allows python + cpp
    ok = await client.post(
        "/coding/run",
        headers=student_headers,
        json={
            "language": "python",
            "code": "print(3)",
            "mode": "tests",
            "assessment_id": assessment["id"],
            "question_id": "q1",
        },
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["tests_total"] == 1  # only the visible test is run for students

    denied = await client.post(
        "/coding/run",
        headers=student_headers,
        json={
            "language": "java",
            "code": "class Main{}",
            "mode": "tests",
            "assessment_id": assessment["id"],
            "question_id": "q1",
        },
    )
    assert denied.status_code == 403
    assert denied.json()["error_code"] == "LANGUAGE_NOT_PERMITTED"


# ---------------------------------------------------------------------------
# 3. SQL execution
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_sql_rejects_mutating_statements(client, student_headers, language_availability):
    language_availability(SQL_LANGUAGE_ID)
    resp = await client.post(
        "/coding/sql/run",
        headers=student_headers,
        json={"query": "INSERT INTO students VALUES ('Mallory');"},
    )
    assert resp.status_code == 400
    assert resp.json()["error_code"] == "INVALID_SQL"


@pytest.mark.asyncio
async def test_sql_requires_question_context_for_students(
    client, student_headers, language_availability
):
    language_availability(SQL_LANGUAGE_ID)
    resp = await client.post(
        "/coding/sql/run",
        headers=student_headers,
        json={"query": "SELECT 1;", "schema_sql": "CREATE TABLE t (a INT);"},
    )
    assert resp.status_code == 403
    assert resp.json()["error_code"] == "QUESTION_CONTEXT_REQUIRED"


@pytest.mark.asyncio
async def test_sql_runs_against_isolated_question_database(
    client, student_headers, faculty_headers, make_assessment, language_availability, stub_sandbox
):
    language_availability(SQL_LANGUAGE_ID)
    assessment = await make_assessment(
        assessment_type="sql",
        allowed_languages=[],
        questions=[_sql_question()],
    )
    resp = await client.post(
        "/coding/sql/run",
        headers=student_headers,
        json={
            "query": "SELECT name FROM students;",
            "assessment_id": assessment["id"],
            "question_id": "s1",
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["columns"] == ["name"]
    # The faculty-configured schema/data are what actually got executed.
    assert "CREATE TABLE students" in stub_sandbox["run_sql"]["schema_sql"]
    assert "INSERT INTO students" in stub_sandbox["run_sql"]["schema_sql"]
    # Students never receive the answer key for grading.
    assert stub_sandbox["run_sql"]["expected_rows"] is None


# ---------------------------------------------------------------------------
# 4. Complete, side-effect-free preview
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_preview_exposes_no_hidden_tests_or_answer_keys(
    client, student_headers, make_assessment, mock_db
):
    assessment = await make_assessment()
    resp = await client.get(f"/assessments/{assessment['id']}/preview", headers=student_headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()

    q = body["questions"][0]
    assert [t["name"] for t in q["visible_tests"]] == ["sample"]
    assert q["hidden_test_count"] == 1
    assert "secret" not in resp.text
    assert "12" not in {t["expected_stdout"] for t in q["visible_tests"]}

    # Preview never creates an attempt or starts a timer.
    assert body["active_attempt"] is None
    assert await mock_db.attempts.count_documents({"assessment_id": assessment["id"]}) == 0


@pytest.mark.asyncio
async def test_preview_hides_sql_answer_key(client, student_headers, make_assessment):
    assessment = await make_assessment(
        assessment_type="sql", allowed_languages=[], questions=[_sql_question()]
    )
    resp = await client.get(f"/assessments/{assessment['id']}/preview", headers=student_headers)
    body = resp.json()
    q = body["questions"][0]
    assert q["sql_tables"][0]["name"] == "students"
    assert "SECRET_ANSWER_KEY" not in resp.text


@pytest.mark.asyncio
async def test_preview_is_read_only_for_attempt_count(
    client, student_headers, make_assessment, mock_db
):
    assessment = await make_assessment()
    for _ in range(3):
        resp = await client.get(
            f"/assessments/{assessment['id']}/preview", headers=student_headers
        )
        assert resp.status_code == 200
    assert await mock_db.attempts.count_documents({"assessment_id": assessment["id"]}) == 0


# ---------------------------------------------------------------------------
# 5. Attempt lifecycle + grading
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_attempt_lifecycle_start_save_submit(
    client, student_headers, make_assessment, language_availability, stub_sandbox, mock_db
):
    language_availability("python")
    assessment = await make_assessment()

    started = await client.post(
        f"/assessments/{assessment['id']}/attempts", headers=student_headers
    )
    assert started.status_code == 201, started.text
    attempt = started.json()["attempt"]
    assert started.json()["resumed"] is False
    assert attempt["status"] == "active"
    assert 0 < attempt["seconds_remaining"] <= 30 * 60
    # The attempt seeded the first permitted, provisioned language.
    assert attempt["answers"][0]["language"] == "python"

    # Reopening resumes rather than creating a second attempt (no timer reset).
    again = await client.post(
        f"/assessments/{assessment['id']}/attempts", headers=student_headers
    )
    assert again.json()["resumed"] is True
    assert again.json()["attempt"]["id"] == attempt["id"]
    assert await mock_db.attempts.count_documents({"assessment_id": assessment["id"]}) == 1

    active = await client.get(
        f"/assessments/{assessment['id']}/attempts/active", headers=student_headers
    )
    assert active.json()["id"] == attempt["id"]

    # Autosave a per-language answer and preserve a disallowed-language rejection.
    saved = await client.patch(
        f"/attempts/{attempt['id']}/answers/q1",
        headers=student_headers,
        json={"language": "python", "code": "print(3)"},
    )
    assert saved.status_code == 200, saved.text

    denied = await client.patch(
        f"/attempts/{attempt['id']}/answers/q1",
        headers=student_headers,
        json={"language": "go", "code": "package main"},
    )
    assert denied.status_code == 403
    assert denied.json()["error_code"] == "LANGUAGE_NOT_PERMITTED"

    submitted = await client.post(
        f"/attempts/{attempt['id']}/submit",
        headers=student_headers,
        json={"proctoring_violation_count": 0},
    )
    assert submitted.status_code == 200, submitted.text
    body = submitted.json()
    assert body["total_marks_available"] == 10
    assert body["total_marks_awarded"] == 10  # both visible + hidden tests passed
    assert body["results"][0]["status"] == "passed"
    # Grading executed the hidden test too.
    assert len(stub_sandbox["run"]["tests"]) == 2

    # Submission persisted the selected language, code and execution results.
    doc = await mock_db.submissions.find_one({"assessment_id": assessment["id"]})
    assert doc["language"] == "python"
    assert doc["question_submissions"][0]["code"] == "print(3)"
    assert doc["execution_results"][0]["status"] == "passed"

    # A second submit is refused.
    duplicate = await client.post(
        f"/attempts/{attempt['id']}/submit", headers=student_headers, json={}
    )
    assert duplicate.status_code == 409


@pytest.mark.asyncio
async def test_autosave_blocked_after_expiry(
    client, student_headers, make_assessment, language_availability, mock_db
):
    from datetime import datetime, timedelta, timezone

    from bson import ObjectId

    language_availability("python")
    assessment = await make_assessment()
    started = await client.post(
        f"/assessments/{assessment['id']}/attempts", headers=student_headers
    )
    attempt_id = started.json()["attempt"]["id"]

    await mock_db.attempts.update_one(
        {"_id": ObjectId(attempt_id)},
        {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(seconds=1)}},
    )
    resp = await client.patch(
        f"/attempts/{attempt_id}/answers/q1",
        headers=student_headers,
        json={"language": "python", "code": "print(1)"},
    )
    assert resp.status_code == 409
    assert resp.json()["error_code"] == "ATTEMPT_EXPIRED"


@pytest.mark.asyncio
async def test_student_cannot_access_another_students_attempt(
    client, student_headers, make_assessment, language_availability, faculty_headers
):
    language_availability("python")
    assessment = await make_assessment()
    started = await client.post(
        f"/assessments/{assessment['id']}/attempts", headers=student_headers
    )
    attempt_id = started.json()["attempt"]["id"]

    # Faculty (privileged) may read it for review.
    assert (
        await client.get(f"/attempts/{attempt_id}", headers=faculty_headers)
    ).status_code == 200

    # A different student may not.
    other = await client.post(
        "/auth/register",
        json={
            "name": "Other Student",
            "email": "other.student@university.edu",
            "password": "Student@12345",
            "student_number": "S-2002",
        },
    )
    assert other.status_code == 201, other.text
    other_headers = {"Authorization": f"Bearer {other.json()['access_token']}"}
    resp = await client.get(f"/attempts/{attempt_id}", headers=other_headers)
    assert resp.status_code == 403


# ---------------------------------------------------------------------------
# 6. Faculty configuration validation
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_unsupported_language_rejected(client, faculty_headers):
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Bad language",
            "description": "Uses an unsupported language.",
            "assessment_type": "programming",
            "allowed_languages": ["ruby"],
            "rubric_criteria": _rubric(),
            "questions": [],
        },
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_sql_question_requires_database_config(client, faculty_headers):
    bad = _sql_question()
    bad["sql"] = None
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "SQL without schema",
            "description": "Missing the database configuration.",
            "assessment_type": "sql",
            "allowed_languages": [],
            "rubric_criteria": _rubric(),
            "questions": [bad],
        },
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_homogeneous_type_cannot_mix_submission_types(client, faculty_headers):
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Mixed under programming",
            "description": "Programming assessment holding a SQL question.",
            "assessment_type": "programming",
            "allowed_languages": ["python"],
            "rubric_criteria": _rubric(),
            "questions": [_sql_question()],
        },
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_mixed_assessment_accepts_all_submission_types(client, faculty_headers):
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Mixed assessment",
            "description": "Combines code, SQL and written answers.",
            "assessment_type": "mixed",
            "allowed_languages": ["python"],
            "rubric_criteria": _rubric(),
            "questions": [
                _code_question(),
                _sql_question(),
                {
                    "id": "t1",
                    "title": "Explain your approach",
                    "statement": "Describe the algorithm you used.",
                    "submission_type": "theory",
                    "marks": 5,
                    "allowed_languages": [],
                    "samples": [],
                    "test_cases": [],
                },
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["total_marks"] == 35


# ---------------------------------------------------------------------------
# 7. Backward compatibility with legacy Python assessments
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_legacy_assessment_without_questions_still_previews(
    client, student_headers, faculty_headers
):
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Legacy Python Lab",
            "description": "An older Python-only assessment with no questions.",
            "rubric_criteria": _rubric(),
            "status": "published",
        },
    )
    assert resp.status_code == 201, resp.text
    assessment = resp.json()
    assert assessment["assessment_type"] == "programming"
    assert assessment["allowed_languages"] == ["python"]
    assert assessment["total_marks"] == 100  # legacy default

    preview = await client.get(
        f"/assessments/{assessment['id']}/preview", headers=student_headers
    )
    assert preview.status_code == 200, preview.text
    assert preview.json()["questions"] == []
