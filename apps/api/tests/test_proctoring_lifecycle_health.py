"""Phase 15 regression tests: proctoring lifecycle, assessment lifecycle,
upload limits, and the enriched health/status endpoint.

These tests exercise REAL HTTP routes through the ASGI app (no mocked auth or
faked API responses) against an in-memory MongoDB.
"""

import pytest

from app.core.config import (
    PROCTORING_FLAG_THRESHOLD,
    PROCTORING_SUSPENSION_THRESHOLD,
    get_settings,
)

SOURCE = """
import heapq


def shortest_paths(graph, start):
    distances = {node: float("inf") for node in graph}
    distances[start] = 0
    heap = [(0, start)]
    while heap:
        current_dist, node = heapq.heappop(heap)
        if current_dist > distances[node]:
            continue
        for neighbor, weight in graph.get(node, []):
            candidate = current_dist + weight
            if candidate < distances.get(neighbor, float("inf")):
                distances[neighbor] = candidate
                heapq.heappush(heap, (candidate, neighbor))
    return distances
"""


def _rubric():
    return [
        {"name": "Algorithmic Correctness", "description": "Correct logic", "weight": 40},
        {"name": "Complexity Reasoning", "description": "Explains Big-O", "weight": 30},
        {"name": "Practical Modification", "description": "Sandbox change", "weight": 30},
    ]


async def _create_assessment(client, faculty_headers, *, status="published"):
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Proctoring Lab",
            "description": "Implement shortest paths and explain the edge cases.",
            "requirements": "Handle disconnected and empty graphs safely.",
            "rubric_criteria": _rubric(),
            "status": status,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def _make_submission(client, faculty_headers, student_headers, source=SOURCE):
    assessment_id = await _create_assessment(client, faculty_headers)
    resp = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": assessment_id,
            "student_identifier": "proctored.student",
            "explanation": "I implemented Dijkstra with a min-heap for the shortest paths.",
        },
        files={"file": ("shortest_paths.py", source.encode("utf-8"), "text/x-python")},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


@pytest.fixture(autouse=True)
def _offline_provider(monkeypatch):
    """No usable provider: the rule engine must produce everything offline."""
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("LLM_API_KEY", "")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_health_reports_all_dependencies(client):
    resp = await client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["mongodb"] == "connected"
    assert body["docker_sandbox"] in {"available", "unavailable"}
    assert "llm_provider" in body
    assert set(body["llm_provider"]) >= {"provider", "configured", "available"}
    assert body["llm_provider"]["configured"] is False  # key cleared by fixture
    assert body["checked_at"]


@pytest.mark.asyncio
async def test_proctoring_records_flag_and_suspension(client, faculty_headers, student_headers):
    submission_id = await _make_submission(client, faculty_headers, student_headers)

    seen = []
    for _ in range(PROCTORING_SUSPENSION_THRESHOLD):
        resp = await client.post(
            f"/submissions/{submission_id}/proctoring",
            headers=student_headers,
            json={"event_type": "visibility_change", "context": "viva", "detail": "tab hidden"},
        )
        assert resp.status_code == 200, resp.text
        seen.append(resp.json())

    # Flags on the 3rd violation, suspends on the 5th.
    assert seen[PROCTORING_FLAG_THRESHOLD - 1]["flagged"] is True
    assert seen[PROCTORING_FLAG_THRESHOLD - 1]["suspended"] is False
    assert seen[-1]["violation_count"] == PROCTORING_SUSPENSION_THRESHOLD
    assert seen[-1]["suspended"] is True

    detail = await client.get(f"/submissions/{submission_id}", headers=student_headers)
    assert detail.status_code == 200
    assert detail.json()["proctoring_violation_count"] == PROCTORING_SUSPENSION_THRESHOLD
    assert detail.json()["proctoring_flagged"] is True
    assert detail.json()["proctoring_suspended"] is True


@pytest.mark.asyncio
async def test_suspended_submission_blocks_viva_answers(client, faculty_headers, student_headers):
    submission_id = await _make_submission(client, faculty_headers, student_headers)

    start = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    assert start.status_code == 200, start.text
    session = start.json()
    assert len(session["questions"]) == 5

    for _ in range(PROCTORING_SUSPENSION_THRESHOLD):
        await client.post(
            f"/submissions/{submission_id}/proctoring",
            headers=student_headers,
            json={"event_type": "visibility_change", "context": "viva", "detail": "tab hidden"},
        )

    answer = await client.post(
        f"/viva/{session['id']}/answer",
        headers=student_headers,
        json={
            "question_id": session["questions"][0]["id"],
            "answer_text": "Some answer that would otherwise be accepted.",
            "is_followup": False,
        },
    )
    assert answer.status_code == 403, answer.text
    assert answer.json()["error_code"] == "SUBMISSION_SUSPENDED"


@pytest.mark.asyncio
async def test_student_cannot_see_or_submit_to_draft_assessment(client, faculty_headers, student_headers):
    draft_id = await _create_assessment(client, faculty_headers, status="draft")

    listing = await client.get("/assessments", headers=student_headers)
    assert listing.status_code == 200
    assert all(a["id"] != draft_id for a in listing.json())

    detail = await client.get(f"/assessments/{draft_id}", headers=student_headers)
    assert detail.status_code == 404

    # Faculty still sees it.
    faculty_listing = await client.get("/assessments", headers=faculty_headers)
    assert any(a["id"] == draft_id for a in faculty_listing.json())

    submit = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": draft_id,
            "student_identifier": "draft.student",
            "explanation": "Attempting to submit against an unpublished assessment.",
        },
        files={"file": ("sol.py", SOURCE.encode("utf-8"), "text/x-python")},
    )
    assert submit.status_code == 403, submit.text
    assert submit.json()["error_code"] == "ASSESSMENT_NOT_PUBLISHED"


@pytest.mark.asyncio
async def test_student_cannot_review_evidence(client, faculty_headers, student_headers):
    submission_id = await _make_submission(client, faculty_headers, student_headers)
    ev = await client.get(f"/evidence/{submission_id}", headers=faculty_headers)
    assert ev.status_code == 200, ev.text

    resp = await client.patch(
        f"/evidence/{submission_id}/review",
        headers=student_headers,
        json={"overall_decision": "approved", "reviewer_note": "n/a", "criterion_overrides": []},
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_oversized_upload_is_rejected(client, faculty_headers, student_headers):
    assessment_id = await _create_assessment(client, faculty_headers)
    big = b"# padding\n" + (b"x = 1\n" * 20000)  # ~120 KB, over the 100 KB limit

    resp = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": assessment_id,
            "student_identifier": "big.file",
            "explanation": "Testing the maximum upload size guard for source files.",
        },
        files={"file": ("big.py", big, "text/x-python")},
    )
    assert resp.status_code == 413, resp.text
    assert resp.json()["error_code"] == "FILE_TOO_LARGE"


@pytest.mark.asyncio
async def test_empty_upload_is_rejected(client, faculty_headers, student_headers):
    assessment_id = await _create_assessment(client, faculty_headers)

    resp = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": assessment_id,
            "student_identifier": "empty.file",
            "explanation": "Testing the empty file guard for source submissions.",
        },
        files={"file": ("empty.py", b"", "text/x-python")},
    )
    assert resp.status_code == 400, resp.text
    assert resp.json()["error_code"] == "EMPTY_FILE"


@pytest.mark.asyncio
async def test_non_python_upload_is_rejected(client, faculty_headers, student_headers):
    assessment_id = await _create_assessment(client, faculty_headers)

    resp = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": assessment_id,
            "student_identifier": "wrong.type",
            "explanation": "Testing the file-type guard for non-Python uploads.",
        },
        files={"file": ("notes.txt", b"print('hi')\n", "text/plain")},
    )
    assert resp.status_code == 400, resp.text
    assert resp.json()["error_code"] == "INVALID_FILE_TYPE"


@pytest.mark.asyncio
async def test_unhandled_error_is_generic_and_never_leaks_internals(caplog):
    """Part 6: unexpected failures log details server-side but return a safe message."""
    import json

    from starlette.requests import Request

    from app.core.errors import unhandled_exception_handler

    request = Request(
        {"type": "http", "method": "GET", "path": "/boom", "headers": []}
    )
    with caplog.at_level("ERROR", logger="veritas"):
        resp = await unhandled_exception_handler(
            request, RuntimeError("secret internal detail")
        )

    assert resp.status_code == 500
    body = json.loads(resp.body)
    assert body["error_code"] == "INTERNAL_ERROR"
    assert body["detail"] == "An unexpected server error occurred. Please try again."
    assert "secret internal detail" not in resp.body.decode()
    # The technical detail is still captured for operators.
    assert any("Unhandled error" in record.getMessage() for record in caplog.records)
