"""Tests for the assessment lifecycle (Part 2.B.8).

Covers publish/unpublish/archive transitions, cloning, and the guarantee that
only *published* assessments are ever visible or submittable for students.
"""

import pytest

PASSING_SOURCE = "def add(a, b):\n    return a + b\n"


async def _create_assessment(client, faculty_headers, *, status="published", title="Lifecycle Lab"):
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": title,
            "description": "Implement and explain a small Python task.",
            "requirements": "Return the correct value.",
            "rubric_criteria": [
                {"name": "Algorithmic Correctness", "description": "Correct logic", "weight": 50},
                {"name": "Complexity Reasoning", "description": "Explains Big-O", "weight": 30},
                {"name": "Practical Modification", "description": "Sandbox change", "weight": 20},
            ],
            "status": status,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_archive_hides_from_students_but_not_faculty(
    client, faculty_headers, student_headers
):
    assessment = await _create_assessment(client, faculty_headers, title="Archive Me")

    # Published → visible to the student.
    student_list = await client.get("/assessments", headers=student_headers)
    assert assessment["id"] in {a["id"] for a in student_list.json()}

    resp = await client.patch(
        f"/assessments/{assessment['id']}",
        headers=faculty_headers,
        json={"status": "archived"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "archived"

    # Archived → gone from the student's list, still present for faculty.
    student_list = await client.get("/assessments", headers=student_headers)
    assert assessment["id"] not in {a["id"] for a in student_list.json()}
    faculty_list = await client.get("/assessments", headers=faculty_headers)
    assert assessment["id"] in {a["id"] for a in faculty_list.json()}

    # A student fetching it directly gets a 404, not the archived content.
    direct = await client.get(f"/assessments/{assessment['id']}", headers=student_headers)
    assert direct.status_code == 404


@pytest.mark.asyncio
async def test_archived_assessment_rejects_submissions(client, faculty_headers, student_headers):
    assessment = await _create_assessment(client, faculty_headers, title="Closed Lab")
    await client.patch(
        f"/assessments/{assessment['id']}",
        headers=faculty_headers,
        json={"status": "archived"},
    )
    resp = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": assessment["id"],
            "student_identifier": "late.student",
            "explanation": "I implemented the addition and verified it against edge cases.",
        },
        files={"file": ("add.py", PASSING_SOURCE.encode("utf-8"), "text/x-python")},
    )
    assert resp.status_code == 403
    assert resp.json()["error_code"] == "ASSESSMENT_NOT_PUBLISHED"


@pytest.mark.asyncio
async def test_unpublish_returns_to_draft(client, faculty_headers, student_headers):
    assessment = await _create_assessment(client, faculty_headers, title="Unpublish Me")
    resp = await client.patch(
        f"/assessments/{assessment['id']}",
        headers=faculty_headers,
        json={"status": "draft"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "draft"

    student_list = await client.get("/assessments", headers=student_headers)
    assert assessment["id"] not in {a["id"] for a in student_list.json()}


@pytest.mark.asyncio
async def test_duplicate_creates_hidden_independent_draft(client, faculty_headers, student_headers):
    original = await _create_assessment(client, faculty_headers, title="Original Lab")

    resp = await client.post(
        f"/assessments/{original['id']}/duplicate", headers=faculty_headers
    )
    assert resp.status_code == 201, resp.text
    clone = resp.json()

    # A fresh, independent draft that carries the original's rubric.
    assert clone["id"] != original["id"]
    assert clone["status"] == "draft"
    assert clone["title"] == "Original Lab (Copy)"
    assert [c["name"] for c in clone["rubric_criteria"]] == [
        c["name"] for c in original["rubric_criteria"]
    ]
    # No submissions are copied across.
    assert clone["submission_count"] == 0

    # The clone is a draft, so students never see it.
    student_list = await client.get("/assessments", headers=student_headers)
    assert clone["id"] not in {a["id"] for a in student_list.json()}


@pytest.mark.asyncio
async def test_student_cannot_manage_lifecycle(client, faculty_headers, student_headers):
    assessment = await _create_assessment(client, faculty_headers, title="Locked Lab")
    archive = await client.patch(
        f"/assessments/{assessment['id']}",
        headers=student_headers,
        json={"status": "archived"},
    )
    assert archive.status_code == 403
    duplicate = await client.post(
        f"/assessments/{assessment['id']}/duplicate", headers=student_headers
    )
    assert duplicate.status_code == 403


@pytest.mark.asyncio
async def test_duplicate_unknown_assessment_is_404(client, faculty_headers):
    resp = await client.post(
        "/assessments/64b7f8f8f8f8f8f8f8f8f8f8/duplicate", headers=faculty_headers
    )
    assert resp.status_code == 404
