"""Tests for faculty/admin bulk student management (Part 2.B.10)."""

import pytest


@pytest.mark.asyncio
async def test_bulk_create_and_roster(client, faculty_headers):
    resp = await client.post(
        "/students/bulk",
        headers=faculty_headers,
        json={
            "students": [
                {"name": "Ada Lovelace", "email": "ada@university.edu", "student_number": "S-2001"},
                {"name": "Alan Turing", "email": "alan@university.edu", "student_number": "S-2002"},
            ]
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert len(body["created"]) == 2
    assert body["skipped"] == []
    for c in body["created"]:
        assert c["temporary_password"]
        assert len(c["temporary_password"]) >= 8

    roster = await client.get("/students", headers=faculty_headers)
    assert roster.status_code == 200, roster.text
    emails = {s["email"] for s in roster.json()}
    assert {"ada@university.edu", "alan@university.edu"} <= emails
    # Roster entries carry a submission count.
    ada = next(s for s in roster.json() if s["email"] == "ada@university.edu")
    assert ada["submission_count"] == 0
    assert ada["status"] == "active"


@pytest.mark.asyncio
async def test_bulk_create_skips_existing_and_duplicates(client, faculty_headers, student_headers):
    # sam.student@university.edu already exists via the student fixture.
    resp = await client.post(
        "/students/bulk",
        headers=faculty_headers,
        json={
            "students": [
                {"name": "Sam Student", "email": "sam.student@university.edu"},
                {"name": "Grace Hopper", "email": "grace@university.edu"},
                {"name": "Grace Again", "email": "grace@university.edu"},
            ]
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert len(body["created"]) == 1
    assert body["created"][0]["email"] == "grace@university.edu"
    reasons = {s["email"]: s["reason"] for s in body["skipped"]}
    assert reasons["sam.student@university.edu"] == "account already exists"
    assert reasons["grace@university.edu"] == "duplicate in request"


@pytest.mark.asyncio
async def test_suspend_blocks_login(client, faculty_headers):
    created = await client.post(
        "/students/bulk",
        headers=faculty_headers,
        json={"students": [{"name": "Temp Student", "email": "temp@university.edu"}]},
    )
    student = created.json()["created"][0]
    password = student["temporary_password"]

    # The generated credentials work before suspension.
    ok = await client.post(
        "/auth/login", json={"email": "temp@university.edu", "password": password}
    )
    assert ok.status_code == 200, ok.text

    suspend = await client.patch(
        f"/students/{student['id']}/status",
        headers=faculty_headers,
        json={"status": "suspended"},
    )
    assert suspend.status_code == 200, suspend.text
    assert suspend.json()["status"] == "suspended"

    blocked = await client.post(
        "/auth/login", json={"email": "temp@university.edu", "password": password}
    )
    assert blocked.status_code == 403
    assert blocked.json()["error_code"] == "ACCOUNT_INACTIVE"


@pytest.mark.asyncio
async def test_students_require_privilege(client, student_headers):
    listed = await client.get("/students", headers=student_headers)
    assert listed.status_code == 403
    bulk = await client.post(
        "/students/bulk",
        headers=student_headers,
        json={"students": [{"name": "Nope", "email": "nope@university.edu"}]},
    )
    assert bulk.status_code == 403


@pytest.mark.asyncio
async def test_roster_search_and_filter(client, faculty_headers):
    await client.post(
        "/students/bulk",
        headers=faculty_headers,
        json={
            "students": [
                {"name": "Search One", "email": "search.one@university.edu", "student_number": "S-9001"},
                {"name": "Search Two", "email": "search.two@university.edu", "student_number": "S-9002"},
            ]
        },
    )
    found = await client.get("/students", headers=faculty_headers, params={"q": "S-9001"})
    assert found.status_code == 200, found.text
    assert [s["student_number"] for s in found.json()] == ["S-9001"]
