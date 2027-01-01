"""Tests for faculty assessment analytics & student comparison (Part 2.B).

These prove the faculty analytics dashboard is built from *real* cohort evidence:
counts come from real submissions, and the concept ranking / common-mistake list
only ever reflect actual viva answers and rubric evidence.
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


async def _create_published_assessment(client, faculty_headers, title="Cohort Lab"):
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


async def _submit(client, student_headers, assessment_id, identifier):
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
async def test_assessment_analytics_reflects_real_cohort(
    client, faculty_headers, student_headers
):
    assessment_id = await _create_published_assessment(client, faculty_headers)
    sub_a = await _submit(client, student_headers, assessment_id, "cohort.student.a")
    sub_b = await _submit(client, student_headers, assessment_id, "cohort.student.b")
    await _complete_viva(client, student_headers, sub_a)
    await _complete_viva(client, student_headers, sub_b)

    resp = await client.get(
        f"/analytics/assessment/{assessment_id}", headers=faculty_headers
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["assessment_id"] == assessment_id
    assert data["total_students"] == 2
    assert data["submission_count"] == 2
    assert data["viva_completion_rate"] == 1.0
    # No evidence generated yet, so nothing is graded and completion is 0.
    assert data["completion_rate"] == 0.0
    assert data["average_provisional_mark"] is None
    assert data["practical_completion_rate"] == 0.0

    # The concept ranking is derived from real viva evidence.
    assert data["challenging_concepts"], "expected concepts from completed vivas"
    for c in data["challenging_concepts"]:
        assert c["students_assessed"] >= 1
        assert 0.0 <= c["mastery_rate"] <= 1.0


@pytest.mark.asyncio
async def test_assessment_analytics_empty_cohort(client, faculty_headers):
    assessment_id = await _create_published_assessment(client, faculty_headers, "Empty Lab")
    resp = await client.get(
        f"/analytics/assessment/{assessment_id}", headers=faculty_headers
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["total_students"] == 0
    assert data["submission_count"] == 0
    assert data["completion_rate"] == 0.0
    assert data["challenging_concepts"] == []
    assert data["common_mistakes"] == []
    assert data["students_requiring_attention"] == []


@pytest.mark.asyncio
async def test_assessment_analytics_unknown_assessment_is_404(client, faculty_headers):
    resp = await client.get(
        "/analytics/assessment/64b7f8f8f8f8f8f8f8f8f8f8", headers=faculty_headers
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_assessment_analytics_requires_privilege(client, faculty_headers, student_headers):
    assessment_id = await _create_published_assessment(client, faculty_headers, "Priv Lab")
    denied = await client.get(
        f"/analytics/assessment/{assessment_id}", headers=student_headers
    )
    assert denied.status_code == 403


@pytest.mark.asyncio
async def test_compare_students_is_evidence_based(client, faculty_headers, student_headers):
    # A student cannot use the faculty comparison endpoint.
    denied = await client.get(
        "/analytics/compare",
        headers=student_headers,
        params=[("student_identifier", "cmp.a")],
    )
    assert denied.status_code == 403

    assessment_id = await _create_published_assessment(client, faculty_headers, "Compare Lab")
    await _submit(client, student_headers, assessment_id, "cmp.a")

    ok = await client.get(
        "/analytics/compare",
        headers=faculty_headers,
        params=[("student_identifier", "cmp.a"), ("student_identifier", "cmp.missing")],
    )
    assert ok.status_code == 200, ok.text
    snapshots = ok.json()
    assert len(snapshots) == 2

    by_id = {s["student_identifier"]: s for s in snapshots}
    assert by_id["cmp.a"]["started_assessments"] == 1
    # A student with no submissions yields an empty, honest snapshot (not a zero score).
    assert by_id["cmp.missing"]["started_assessments"] == 0
    assert by_id["cmp.missing"]["average_provisional_mark"] is None
    assert by_id["cmp.missing"]["concept_mastery"] == []
