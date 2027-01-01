import pytest


@pytest.mark.asyncio
async def test_student_registration_returns_token_and_student_role(client):
    resp = await client.post(
        "/auth/register",
        json={
            "name": "New Student",
            "email": "new.student@university.edu",
            "password": "Student@12345",
            "student_number": "S-2001",
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["token_type"] == "bearer"
    assert body["access_token"]
    assert body["user"]["role"] == "student"
    assert body["user"]["email"] == "new.student@university.edu"
    assert body["user"]["status"] == "active"


@pytest.mark.asyncio
async def test_duplicate_registration_is_rejected(client, student_token):
    resp = await client.post(
        "/auth/register",
        json={
            "name": "Sam Student",
            "email": "sam.student@university.edu",
            "password": "Student@12345",
        },
    )
    assert resp.status_code == 409
    assert resp.json()["error_code"] == "EMAIL_TAKEN"


@pytest.mark.asyncio
async def test_registration_rejects_weak_password(client):
    resp = await client.post(
        "/auth/register",
        json={"name": "Weak", "email": "weak@university.edu", "password": "short"},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_login_success_and_failure(client, student_token):
    ok = await client.post(
        "/auth/login",
        json={"email": "sam.student@university.edu", "password": "Student@12345"},
    )
    assert ok.status_code == 200
    assert ok.json()["user"]["role"] == "student"

    bad = await client.post(
        "/auth/login",
        json={"email": "sam.student@university.edu", "password": "WrongPassword1"},
    )
    assert bad.status_code == 401
    assert bad.json()["error_code"] == "INVALID_CREDENTIALS"


@pytest.mark.asyncio
async def test_me_requires_authentication(client, student_headers):
    anon = await client.get("/auth/me")
    assert anon.status_code == 401

    me = await client.get("/auth/me", headers=student_headers)
    assert me.status_code == 200
    assert me.json()["email"] == "sam.student@university.edu"


@pytest.mark.asyncio
async def test_protected_assessment_endpoint_requires_auth(client):
    assert (await client.get("/assessments")).status_code == 401


@pytest.mark.asyncio
async def test_rbac_student_cannot_create_assessment(client, student_headers, faculty_headers):
    payload = {
        "title": "Restricted",
        "description": "Should not be creatable by students.",
        "rubric_criteria": [
            {"name": "C1", "description": "Criterion one"},
            {"name": "C2", "description": "Criterion two"},
            {"name": "C3", "description": "Criterion three"},
        ],
    }
    denied = await client.post("/assessments", json=payload, headers=student_headers)
    assert denied.status_code == 403
    assert denied.json()["error_code"] == "FORBIDDEN"

    allowed = await client.post("/assessments", json=payload, headers=faculty_headers)
    assert allowed.status_code == 201


@pytest.mark.asyncio
async def test_rubric_weights_must_total_100(client, faculty_headers):
    payload = {
        "title": "Weighted",
        "description": "Weights that do not add up should fail validation.",
        "rubric_criteria": [
            {"name": "C1", "description": "d1", "weight": 50},
            {"name": "C2", "description": "d2", "weight": 30},
            {"name": "C3", "description": "d3", "weight": 10},
        ],
    }
    resp = await client.post("/assessments", json=payload, headers=faculty_headers)
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_activation_flow_with_invitation_token(client):
    from app.core.config import get_settings

    settings = get_settings()
    first = await client.post(
        "/auth/activate",
        json={
            "activation_token": settings.FACULTY_INVITE_TOKEN,
            "name": "Activated Faculty",
            "email": "activated.faculty@university.edu",
            "password": "Faculty@12345",
            "department": "Engineering",
        },
    )
    assert first.status_code == 201
    assert first.json()["user"]["role"] == "faculty"
    assert first.json()["user"]["university_name"] == "Northgate University"

    # A single-use invitation cannot be reused.
    reuse = await client.post(
        "/auth/activate",
        json={
            "activation_token": settings.FACULTY_INVITE_TOKEN,
            "name": "Impostor",
            "email": "impostor@university.edu",
            "password": "Faculty@12345",
        },
    )
    assert reuse.status_code == 409
    assert reuse.json()["error_code"] == "ACTIVATION_TOKEN_USED"


@pytest.mark.asyncio
async def test_activation_rejects_invalid_token(client):
    resp = await client.post(
        "/auth/activate",
        json={
            "activation_token": "definitely-not-a-real-token",
            "name": "Nobody",
            "email": "nobody@university.edu",
            "password": "Faculty@12345",
        },
    )
    assert resp.status_code == 404
    assert resp.json()["error_code"] == "INVALID_ACTIVATION_TOKEN"


@pytest.mark.asyncio
async def test_public_registration_cannot_grant_faculty_role(client):
    # There is no role field on public registration; a rogue role is ignored.
    resp = await client.post(
        "/auth/register",
        json={
            "name": "Sneaky User",
            "email": "sneaky@university.edu",
            "password": "Sneaky@12345",
            "role": "faculty",
        },
    )
    assert resp.status_code == 201
    assert resp.json()["user"]["role"] == "student"


@pytest.mark.asyncio
async def test_admin_can_create_invitation_and_student_cannot(
    client, admin_headers, student_headers
):
    unis = await client.get("/auth/universities")
    assert unis.status_code == 200
    assert len(unis.json()) >= 1
    university_id = unis.json()[0]["id"]

    denied = await client.post(
        "/auth/invitations",
        headers=student_headers,
        json={"university_id": university_id, "role": "faculty"},
    )
    assert denied.status_code == 403

    created = await client.post(
        "/auth/invitations",
        headers=admin_headers,
        json={"university_id": university_id, "role": "faculty", "email": "invited@university.edu"},
    )
    assert created.status_code == 201
    token = created.json()["token"]

    activated = await client.post(
        "/auth/activate",
        json={
            "activation_token": token,
            "name": "Invited Faculty",
            "email": "invited@university.edu",
            "password": "Faculty@12345",
        },
    )
    assert activated.status_code == 201
    assert activated.json()["user"]["role"] == "faculty"


@pytest.mark.asyncio
async def test_change_password_and_profile_update(client, student_headers):
    wrong = await client.post(
        "/auth/change-password",
        headers=student_headers,
        json={"current_password": "Nope12345", "new_password": "Brand@New123"},
    )
    assert wrong.status_code == 400

    ok = await client.post(
        "/auth/change-password",
        headers=student_headers,
        json={"current_password": "Student@12345", "new_password": "Brand@New123"},
    )
    assert ok.status_code == 200

    relogin = await client.post(
        "/auth/login",
        json={"email": "sam.student@university.edu", "password": "Brand@New123"},
    )
    assert relogin.status_code == 200

    profile = await client.patch(
        "/auth/profile",
        headers=student_headers,
        json={"name": "Samuel Student", "student_number": "S-9999"},
    )
    assert profile.status_code == 200
    assert profile.json()["name"] == "Samuel Student"
    assert profile.json()["student_number"] == "S-9999"


@pytest.mark.asyncio
async def test_logout_requires_auth_and_succeeds(client, student_headers):
    assert (await client.post("/auth/logout")).status_code == 401
    resp = await client.post("/auth/logout", headers=student_headers)
    assert resp.status_code == 200
    assert "Signed out" in resp.json()["message"]


@pytest.mark.asyncio
async def test_student_cannot_read_another_students_submission(client, faculty_headers):
    # Faculty creates an assessment.
    a = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Ownership Lab",
            "description": "Checks cross-student access control.",
            "rubric_criteria": [
                {"name": "C1", "description": "Criterion one"},
                {"name": "C2", "description": "Criterion two"},
                {"name": "C3", "description": "Criterion three"},
            ],
        },
    )
    assessment_id = a.json()["id"]

    async def register_and_submit(email):
        reg = await client.post(
            "/auth/register",
            json={"name": email, "email": email, "password": "Student@12345"},
        )
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        sub = await client.post(
            "/submissions",
            headers=headers,
            data={
                "assessment_id": assessment_id,
                "explanation": "Here is a sufficiently long explanation for the submission.",
            },
            files={"file": ("solution.py", b"print('hello')\n", "text/python")},
        )
        assert sub.status_code == 201, sub.text
        return headers, sub.json()["id"]

    _, sub_a = await register_and_submit("alice@university.edu")
    bob_headers, _ = await register_and_submit("bob@university.edu")

    forbidden = await client.get(f"/submissions/{sub_a}", headers=bob_headers)
    assert forbidden.status_code == 403

    allowed = await client.get(f"/submissions/{sub_a}", headers=faculty_headers)
    assert allowed.status_code == 200


@pytest.mark.asyncio
async def test_student_list_only_returns_own_submissions(client, faculty_headers):
    a = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Scoping Lab",
            "description": "Checks list scoping per student.",
            "rubric_criteria": [
                {"name": "C1", "description": "Criterion one"},
                {"name": "C2", "description": "Criterion two"},
                {"name": "C3", "description": "Criterion three"},
            ],
        },
    )
    assessment_id = a.json()["id"]

    reg_one = await client.post(
        "/auth/register",
        json={"name": "One", "email": "one@university.edu", "password": "Student@12345"},
    )
    headers_one = {"Authorization": f"Bearer {reg_one.json()['access_token']}"}
    await client.post(
        "/submissions",
        headers=headers_one,
        data={
            "assessment_id": assessment_id,
            "explanation": "A long enough explanation for the first submission here.",
        },
        files={"file": ("one.py", b"print(1)\n", "text/python")},
    )

    reg_two = await client.post(
        "/auth/register",
        json={"name": "Two", "email": "two@university.edu", "password": "Student@12345"},
    )
    headers_two = {"Authorization": f"Bearer {reg_two.json()['access_token']}"}

    listed = await client.get("/submissions", headers=headers_two)
    assert listed.status_code == 200
    assert listed.json() == []

    faculty_list = await client.get("/submissions", headers=faculty_headers)
    assert faculty_list.status_code == 200
    assert len(faculty_list.json()) == 1
