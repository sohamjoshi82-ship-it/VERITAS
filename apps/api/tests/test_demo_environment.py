"""Phase 25 (Part 8) — the demo environment must be repeatable and idempotent.

These tests run the REAL seeding endpoint against an in-memory MongoDB and then
sign in with the documented demo credentials to prove the accounts are usable.
"""

import pytest


@pytest.mark.asyncio
async def test_demo_seed_creates_accounts_and_is_idempotent(client, faculty_headers):
    first = await client.post("/demo/seed", headers=faculty_headers)
    assert first.status_code == 200, first.text
    body1 = first.json()
    assert len(body1["seeded_submissions"]) == 3
    assert len(body1["assessment_ids"]) == 2

    # Seed guidelines: demo accounts are created for each role.
    assert body1["demo_accounts"]["faculty"]["email"] == "faculty@university.edu"
    assert len(body1["demo_accounts"]["students"]) == 3

    # Running it a second time creates no duplicates.
    second = await client.post("/demo/seed", headers=faculty_headers)
    assert second.status_code == 200, second.text
    body2 = second.json()
    assert body2["assessment_id"] == body1["assessment_id"]
    assert {s["id"] for s in body2["seeded_submissions"]} == {
        s["id"] for s in body1["seeded_submissions"]
    }

    # Documented demo credentials actually authenticate.
    faculty_login = await client.post(
        "/auth/login",
        json={"email": "faculty@university.edu", "password": "Faculty@12345"},
    )
    assert faculty_login.status_code == 200, faculty_login.text
    assert faculty_login.json()["user"]["role"] == "faculty"

    student_login = await client.post(
        "/auth/login",
        json={"email": "alex.chen@university.edu", "password": "Student@12345"},
    )
    assert student_login.status_code == 200, student_login.text
    assert student_login.json()["user"]["role"] == "student"


@pytest.mark.asyncio
async def test_demo_seed_publishes_multiple_assessments(client, faculty_headers):
    await client.post("/demo/seed", headers=faculty_headers)

    # The demo assessments are owned by the demo faculty account, so they appear
    # in that account's default review scope.
    login = await client.post(
        "/auth/login",
        json={"email": "faculty@university.edu", "password": "Faculty@12345"},
    )
    assert login.status_code == 200, login.text
    demo_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    listing = await client.get("/assessments", headers=demo_headers)
    assert listing.status_code == 200
    titles = {a["title"] for a in listing.json()}
    assert "CS201: Algorithms & Data Structures Verification" in titles
    assert "CS202: Data Structures Practical Verification" in titles

    # A different faculty member does not own these, so the default queue hides
    # them, but the institution-wide scope still exposes them.
    mine = await client.get("/assessments", headers=faculty_headers)
    assert "CS202: Data Structures Practical Verification" not in {
        a["title"] for a in mine.json()
    }
    everything = await client.get("/assessments?scope=all", headers=faculty_headers)
    assert "CS202: Data Structures Practical Verification" in {
        a["title"] for a in everything.json()
    }


@pytest.mark.asyncio
async def test_demo_seed_requires_privileged_role(client, student_headers):
    resp = await client.post("/demo/seed", headers=student_headers)
    assert resp.status_code == 403
