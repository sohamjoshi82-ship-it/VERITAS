"""Tests for the student performance analytics endpoint (Part 2.A).

These assert that the dashboard is built from *real* evidence: totals come from
real assessments/submissions, and concept mastery only reflects viva answers
that actually demonstrated understanding.
"""

import pytest

SOURCE = '''
def running_total(values):
    total = 0
    for value in values:
        if value is None:
            continue
        total += value
    return total
'''


async def _create_published_assessment(client, faculty_headers, title="Analytics Lab"):
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": title,
            "description": "Implement accumulation logic and explain the edge cases.",
            "requirements": "Handle empty and partially invalid inputs safely.",
            "rubric_criteria": [
                {"name": "Algorithmic Correctness", "description": "Correct logic", "weight": 40},
                {"name": "Complexity Reasoning", "description": "Explains Big-O", "weight": 30},
                {"name": "Practical Modification", "description": "Sandbox change", "weight": 30},
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def _submit(client, student_headers, assessment_id, identifier="analytics.student"):
    resp = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": assessment_id,
            "student_identifier": identifier,
            "explanation": "I accumulate values while skipping None entries.",
        },
        files={"file": ("running_total.py", SOURCE.encode("utf-8"), "text/x-python")},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def _strong_answer(pointer):
    fn = pointer.get("function_name") or "the module"
    return (
        f"In `{fn}` the function iterates over the values, checks each condition, "
        f"updates the running total, and returns the computed result; skipping invalid "
        f"cases prevents an incorrect output."
    )


async def _complete_viva(client, student_headers, submission_id):
    start = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    assert start.status_code == 200, start.text
    session = start.json()
    session_id = session["id"]
    status = "in_progress"
    for _ in range(6):
        if status == "completed":
            break
        idx = session["current_question_index"]
        q = session["questions"][idx]
        resp = await client.post(
            f"/viva/{session_id}/answer",
            headers=student_headers,
            json={
                "question_id": q["id"],
                "answer_text": _strong_answer(q["source_pointer"]),
                "is_followup": False,
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        session = body["session"]
        if body["needs_followup"]:
            fu = await client.post(
                f"/viva/{session_id}/answer",
                headers=student_headers,
                json={
                    "question_id": q["id"],
                    "answer_text": _strong_answer(q["source_pointer"]),
                    "is_followup": True,
                },
            )
            assert fu.status_code == 200, fu.text
            session = fu.json()["session"]
        status = session["session_status"]
    return session


@pytest.mark.asyncio
async def test_student_performance_reflects_real_evidence(
    client, faculty_headers, student_headers
):
    assessment_id = await _create_published_assessment(client, faculty_headers)
    submission_id = await _submit(client, student_headers, assessment_id)
    await _complete_viva(client, student_headers, submission_id)

    resp = await client.get("/analytics/student/me", headers=student_headers)
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["total_assessments"] >= 1
    assert data["started_assessments"] == 1
    assert data["completed_assessments"] == 0  # not faculty-approved yet
    assert data["viva_completion_rate"] == 1.0
    assert data["average_provisional_mark"] is None  # no evidence report yet

    assert len(data["recent_activity"]) == 1
    activity = data["recent_activity"][0]
    assert activity["submission_id"] == submission_id
    assert activity["viva_status"] == "completed"
    assert activity["analysis_status"] == "completed"

    # Concept mastery must be derived from the real viva questions.
    assert data["concept_mastery"], "expected concept mastery from viva evidence"
    for item in data["concept_mastery"]:
        assert item["mastery"] in {
            "Strong",
            "Developing",
            "Needs improvement",
            "Insufficient evidence",
        }
        assert item["evidence_sources"]


@pytest.mark.asyncio
async def test_student_with_no_submissions_has_empty_snapshot(client, student_headers):
    resp = await client.get("/analytics/student/me", headers=student_headers)
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["started_assessments"] == 0
    assert data["recent_activity"] == []
    assert data["concept_mastery"] == []
    assert data["recommendations"] == []
    assert data["average_provisional_mark"] is None


@pytest.mark.asyncio
async def test_analytics_role_boundaries(client, faculty_headers, student_headers):
    # A student cannot use the faculty-only by-identifier view.
    denied = await client.get(
        "/analytics/student/by-identifier",
        headers=student_headers,
        params={"student_identifier": "analytics.student"},
    )
    assert denied.status_code == 403

    # Faculty cannot use the student-only personal view.
    forbidden = await client.get("/analytics/student/me", headers=faculty_headers)
    assert forbidden.status_code == 403

    # Faculty can view a specific student's real evidence.
    assessment_id = await _create_published_assessment(client, faculty_headers, "Boundary Lab")
    await _submit(client, student_headers, assessment_id, identifier="boundary.student")
    ok = await client.get(
        "/analytics/student/by-identifier",
        headers=faculty_headers,
        params={"student_identifier": "boundary.student"},
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["started_assessments"] == 1
