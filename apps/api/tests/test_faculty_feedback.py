"""Tests for the faculty feedback system (Part 2.B.9).

Faculty capture structured, student-facing feedback (strengths + improvements)
during review; students can read it back on their own evidence report.
"""

import pytest

SOURCE = '''
def clamp(value, low, high):
    if value < low:
        return low
    if value > high:
        return high
    return value
'''


async def _setup_submission(client, faculty_headers, student_headers):
    a = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Feedback Lab",
            "description": "Implement clamping logic and justify the bounds.",
            "requirements": "Return a value constrained to the inclusive range.",
            "rubric_criteria": [
                {"name": "Algorithmic Correctness", "description": "Correct logic", "weight": 50},
                {"name": "Complexity Reasoning", "description": "Explains Big-O", "weight": 30},
                {"name": "Practical Modification", "description": "Sandbox change", "weight": 20},
            ],
        },
    )
    assert a.status_code == 201, a.text
    assessment_id = a.json()["id"]
    s = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": assessment_id,
            "student_identifier": "feedback.student",
            "explanation": "I clamp the value by comparing it against the low and high bounds.",
        },
        files={"file": ("clamp.py", SOURCE.encode("utf-8"), "text/x-python")},
    )
    assert s.status_code == 201, s.text
    return assessment_id, s.json()["id"]


@pytest.mark.asyncio
async def test_feedback_is_stored_and_trimmed(client, faculty_headers, student_headers):
    _, submission_id = await _setup_submission(client, faculty_headers, student_headers)
    # Ensure an evidence report exists.
    await client.get(f"/evidence/{submission_id}", headers=faculty_headers)

    resp = await client.patch(
        f"/evidence/{submission_id}/review",
        headers=faculty_headers,
        json={
            "overall_decision": "approved",
            "reviewer_note": "Solid, bounds-safe implementation.",
            "strengths": ["Clear branching logic", "  Handles both bounds  ", ""],
            "improvements": ["Explain the time complexity"],
            "criterion_overrides": [],
        },
    )
    assert resp.status_code == 200, resp.text
    decision = resp.json()["faculty_decision"]
    assert decision["overall_decision"] == "approved"
    # Whitespace is trimmed and blank entries dropped.
    assert decision["strengths"] == ["Clear branching logic", "Handles both bounds"]
    assert decision["improvements"] == ["Explain the time complexity"]
    assert decision["reviewer_note"] == "Solid, bounds-safe implementation."


@pytest.mark.asyncio
async def test_student_can_read_their_feedback(client, faculty_headers, student_headers):
    _, submission_id = await _setup_submission(client, faculty_headers, student_headers)
    await client.get(f"/evidence/{submission_id}", headers=faculty_headers)
    await client.patch(
        f"/evidence/{submission_id}/review",
        headers=faculty_headers,
        json={
            "overall_decision": "overridden",
            "reviewer_note": "Reviewed manually.",
            "strengths": ["Clean solution"],
            "improvements": ["Add input validation"],
            "criterion_overrides": [],
        },
    )

    student_view = await client.get(f"/evidence/{submission_id}", headers=student_headers)
    assert student_view.status_code == 200, student_view.text
    decision = student_view.json()["faculty_decision"]
    assert decision["strengths"] == ["Clean solution"]
    assert decision["improvements"] == ["Add input validation"]
    assert decision["reviewer_note"] == "Reviewed manually."


@pytest.mark.asyncio
async def test_feedback_defaults_to_empty_before_review(client, faculty_headers, student_headers):
    _, submission_id = await _setup_submission(client, faculty_headers, student_headers)
    resp = await client.get(f"/evidence/{submission_id}", headers=faculty_headers)
    assert resp.status_code == 200, resp.text
    decision = resp.json()["faculty_decision"]
    assert decision["overall_decision"] == "pending"
    assert decision["strengths"] == []
    assert decision["improvements"] == []
