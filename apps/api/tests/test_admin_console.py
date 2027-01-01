"""Comprehensive tests for the refactored VERITAS AI institution admin console."""

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest

from app.core.security import hash_password
from app.services import auth_service as svc


ADMIN_ENDPOINTS = [
    ("GET", "/admin/overview", {}),
    ("GET", "/admin/teachers", {}),
    ("GET", "/admin/analytics", {}),
    ("GET", "/admin/system-status", {}),
    ("GET", "/admin/audit", {}),
    ("GET", "/auth/invitations", {}),
    (
        "POST",
        "/auth/invitations",
        {"json": {"name": "New Teacher", "email": "new.teacher@university.edu"}},
    ),
]


@pytest.mark.parametrize("method,path,kwargs", ADMIN_ENDPOINTS)
@pytest.mark.asyncio
async def test_admin_endpoints_reject_non_admins(
    client, student_headers, faculty_headers, method, path, kwargs
):
    anon = await client.request(method, path, **kwargs)
    assert anon.status_code == 401, f"anon {method} {path} -> {anon.status_code}"

    stu = await client.request(method, path, headers=student_headers, **kwargs)
    assert stu.status_code == 403, f"student {method} {path} -> {stu.status_code}"

    fac = await client.request(method, path, headers=faculty_headers, **kwargs)
    assert fac.status_code == 403, f"faculty {method} {path} -> {fac.status_code}"


@pytest.mark.asyncio
async def test_admin_cannot_author_assignments_while_teacher_can(
    client, admin_headers, faculty_headers
):
    payload = {
        "title": "Sorting Lab",
        "description": "Implement merge sort.",
        "programming_language": "python",
        "requirements": "Must run in O(n log n).",
        "rubric_criteria": [
            {"name": "Correctness", "description": "Passes tests", "weight": 50},
            {"name": "Efficiency", "description": "O(n log n)", "weight": 30},
            {"name": "Clarity", "description": "Readable code", "weight": 20},
        ],
        "status": "draft",
    }

    # Admin blocked from creating assessments
    admin_create = await client.post("/assessments", headers=admin_headers, json=payload)
    assert admin_create.status_code == 403
    assert admin_create.json()["error_code"] == "FORBIDDEN"

    # Teacher can create
    fac_create = await client.post("/assessments", headers=faculty_headers, json=payload)
    assert fac_create.status_code == 201, fac_create.text
    aid = fac_create.json()["id"]

    # Admin blocked from updating, duplicating, deleting
    assert (
        await client.patch(f"/assessments/{aid}", headers=admin_headers, json={"title": "Hacked"})
    ).status_code == 403
    assert (
        await client.post(f"/assessments/{aid}/duplicate", headers=admin_headers)
    ).status_code == 403
    assert (await client.delete(f"/assessments/{aid}", headers=admin_headers)).status_code == 403

    # Teacher can update, duplicate, and delete
    upd = await client.patch(f"/assessments/{aid}", headers=faculty_headers, json={"status": "published"})
    assert upd.status_code == 200
    assert upd.json()["status"] == "published"

    dup = await client.post(f"/assessments/{aid}/duplicate", headers=faculty_headers)
    assert dup.status_code == 201
    clone_id = dup.json()["id"]

    assert (await client.delete(f"/assessments/{clone_id}", headers=faculty_headers)).status_code == 204
    assert (await client.delete(f"/assessments/{aid}", headers=faculty_headers)).status_code == 204


@pytest.mark.asyncio
async def test_invitation_lifecycle_and_hashing(client, mock_db, admin_headers):
    # Issue a one-time teacher invitation
    created = await client.post(
        "/auth/invitations",
        headers=admin_headers,
        json={
            "name": "Dr. Grace Hopper",
            "email": "grace.hopper@university.edu",
            "department": "Compilers",
            "role": "faculty",
        },
    )
    assert created.status_code == 201, created.text
    inv = created.json()
    raw_token = inv["token"]
    assert raw_token and len(raw_token) >= 16
    assert inv["status"] == "pending"
    assert inv["department"] == "Compilers"

    # Database stores only the hash — never the raw token
    stored = await mock_db[svc.INVITATIONS].find_one({"email": "grace.hopper@university.edu"})
    assert stored is not None
    assert "token" not in stored
    assert stored["token_hash"] == svc.hash_invitation_token(raw_token)

    # Listing invitations never exposes tokens
    listed = await client.get("/auth/invitations", headers=admin_headers)
    assert listed.status_code == 200
    for row in listed.json():
        assert "token" not in row

    # Wrong email rejected
    mismatch = await client.post(
        "/auth/activate",
        json={
            "activation_token": raw_token,
            "name": "Wrong Person",
            "email": "someone.else@university.edu",
            "password": "Password@123",
        },
    )
    assert mismatch.status_code == 403
    assert mismatch.json()["error_code"] == "INVITATION_EMAIL_MISMATCH"

    # Valid activation succeeds and inherits department from invitation
    activated = await client.post(
        "/auth/activate",
        json={
            "activation_token": raw_token,
            "name": "Dr. Grace Hopper",
            "email": "grace.hopper@university.edu",
            "password": "Password@123",
        },
    )
    assert activated.status_code == 201, activated.text
    assert activated.json()["user"]["department"] == "Compilers"
    assert activated.json()["user"]["role"] == "faculty"

    # Reuse rejected
    reuse = await client.post(
        "/auth/activate",
        json={
            "activation_token": raw_token,
            "name": "Dr. Grace Hopper",
            "email": "grace.hopper@university.edu",
            "password": "Password@123",
        },
    )
    assert reuse.status_code == 409
    assert reuse.json()["error_code"] == "ACTIVATION_TOKEN_USED"

    # Revoke lifecycle
    inv2 = (
        await client.post(
            "/auth/invitations",
            headers=admin_headers,
            json={
                "name": "Dr. Revoked",
                "email": "revoked.teacher@university.edu",
                "department": "Math",
            },
        )
    ).json()
    revoked = await client.post(
        f"/auth/invitations/{inv2['id']}/revoke",
        headers=admin_headers,
        json={"reason": "Hiring request cancelled"},
    )
    assert revoked.status_code == 200
    assert revoked.json()["status"] == "revoked"
    assert revoked.json()["revoke_reason"] == "Hiring request cancelled"

    # Using a revoked token fails with 410
    use_revoked = await client.post(
        "/auth/activate",
        json={
            "activation_token": inv2["token"],
            "name": "Dr. Revoked",
            "email": "revoked.teacher@university.edu",
            "password": "Password@123",
        },
    )
    assert use_revoked.status_code == 410
    assert use_revoked.json()["error_code"] == "ACTIVATION_TOKEN_REVOKED"

    # Expired token fails with 410
    inv3 = (
        await client.post(
            "/auth/invitations",
            headers=admin_headers,
            json={"name": "Dr. Expired", "email": "expired.teacher@university.edu"},
        )
    ).json()
    await mock_db[svc.INVITATIONS].update_one(
        {"email": "expired.teacher@university.edu"},
        {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(hours=1)}},
    )
    use_expired = await client.post(
        "/auth/activate",
        json={
            "activation_token": inv3["token"],
            "name": "Dr. Expired",
            "email": "expired.teacher@university.edu",
            "password": "Password@123",
        },
    )
    assert use_expired.status_code == 410
    assert use_expired.json()["error_code"] == "ACTIVATION_TOKEN_EXPIRED"


@pytest.mark.asyncio
async def test_teacher_management_and_assigned_courses(
    client, admin_headers, faculty_headers
):
    # Faculty creates a course so assigned_courses is populated
    asmt = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Algorithms 101",
            "description": "Intro to algorithms.",
            "programming_language": "python",
            "requirements": "Implement BFS.",
            "rubric_criteria": [
                {"name": "Logic", "description": "Valid BFS", "weight": 50},
                {"name": "Complexity", "description": "O(V+E)", "weight": 30},
                {"name": "Style", "description": "Clean code", "weight": 20},
            ],
            "status": "published",
        },
    )
    assert asmt.status_code == 201

    teachers = await client.get(
        "/admin/teachers", headers=admin_headers, params={"department": "Computer Science"}
    )
    assert teachers.status_code == 200
    items = teachers.json()
    assert len(items) == 1
    teacher = items[0]
    assert teacher["assessments_owned"] == 1
    assert "Algorithms 101" in teacher["assigned_courses"]

    # Suspend teacher with audit reason
    sus = await client.patch(
        f"/admin/teachers/{teacher['id']}/status",
        headers=admin_headers,
        json={"status": "suspended", "reason": "Sabbatical leave"},
    )
    assert sus.status_code == 200
    assert sus.json()["status"] == "suspended"

    # Reactivate teacher with audit reason
    react = await client.patch(
        f"/admin/teachers/{teacher['id']}/status",
        headers=admin_headers,
        json={"status": "active", "reason": "Returned from sabbatical"},
    )
    assert react.status_code == 200
    assert react.json()["status"] == "active"

    audit = await client.get("/admin/audit", headers=admin_headers, params={"action": "teacher.suspended"})
    assert audit.status_code == 200
    assert any(a["reason"] == "Sabbatical leave" for a in audit.json())


@pytest.mark.asyncio
async def test_admin_student_detail_and_required_reason(client, admin_headers, faculty_headers):
    created = await client.post(
        "/students/bulk",
        headers=admin_headers,
        json={
            "students": [
                {"name": "Ada Student", "email": "ada.s@university.edu", "student_number": "S-7001"}
            ],
            "reason": "Spring cohort import",
        },
    )
    assert created.status_code == 201
    sid = created.json()["created"][0]["id"]

    # Detail endpoint returns account & activity
    detail = await client.get(f"/students/{sid}", headers=admin_headers)
    assert detail.status_code == 200
    assert detail.json()["student_number"] == "S-7001"
    assert isinstance(detail.json()["activity"], list)

    # Admin must provide an audit reason when suspending a student
    missing_reason = await client.patch(
        f"/students/{sid}/status",
        headers=admin_headers,
        json={"status": "suspended"},
    )
    assert missing_reason.status_code == 422
    assert missing_reason.json()["error_code"] == "REASON_REQUIRED"

    # With reason it succeeds and records audit
    ok = await client.patch(
        f"/students/{sid}/status",
        headers=admin_headers,
        json={"status": "suspended", "reason": "Academic hold pending review"},
    )
    assert ok.status_code == 200
    assert ok.json()["status"] == "suspended"

    audit_res = await client.get(
        "/admin/audit", headers=admin_headers, params={"q": "Academic hold"}
    )
    assert audit_res.status_code == 200
    assert len(audit_res.json()) == 1


@pytest.mark.asyncio
async def test_analytics_filters_and_provisional_distinction(
    client, mock_db, admin_headers, faculty_headers
):
    asmt_res = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Course A",
            "description": "Introduction to data structures and algorithms.",
            "programming_language": "python",
            "requirements": "Implement the required functions cleanly and pass all tests.",
            "rubric_criteria": [
                {"name": "Clarity", "description": "Clear code structure", "weight": 40},
                {"name": "Correctness", "description": "Works on all inputs", "weight": 40},
                {"name": "Edge cases", "description": "Handles edge cases", "weight": 20},
            ],
            "status": "published",
        },
    )
    assert asmt_res.status_code == 201, asmt_res.text
    asmt_a = asmt_res.json()
    admin_user = await mock_db[svc.USERS].find_one({"role": svc.ROLE_ADMIN})
    stu_res = await mock_db[svc.USERS].insert_one(
        {
            "name": "Analytics Student",
            "email": "analytics.stu@university.edu",
            "password_hash": hash_password("Pass@12345"),
            "role": svc.ROLE_STUDENT,
            "status": "active",
            "university_id": admin_user["university_id"],
            "created_at": datetime.now(timezone.utc),
        }
    )
    now = datetime.now(timezone.utc)
    sub_res = await mock_db.submissions.insert_one(
        {
            "assessment_id": asmt_a["id"],
            "user_id": str(stu_res.inserted_id),
            "student_identifier": "S-1",
            "original_filename": "sol.py",
            "submitted_at": now - timedelta(hours=2),
            "analysis_status": "completed",
        }
    )
    await mock_db.evidence.insert_one(
        {
            "submission_id": str(sub_res.inserted_id),
            "rubric_results": [{"criterion_name": "Clarity", "status": "Supported"}],
            "faculty_decision": {
                "overall_decision": "approved",
                "reviewed_at": now,
            },
        }
    )

    resp = await client.get(
        "/admin/analytics",
        headers=admin_headers,
        params={
            "assessment_id": asmt_a["id"],
            "date_from": (now - timedelta(days=1)).isoformat(),
            "date_to": (now + timedelta(days=1)).isoformat(),
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total_submissions"] == 1
    assert body["faculty_approved_reviews"] == 1
    assert body["review_status"]["approved"] == 1
    assert body["review_turnaround_hours"] is not None
    assert "provisional" in body["provisional_note"].lower()
    assert any(r["criterion_name"] == "Clarity" for r in body["rubric_outcomes"])

    # Empty date window returns zero submissions
    empty = await client.get(
        "/admin/analytics",
        headers=admin_headers,
        params={"date_to": (now - timedelta(days=30)).isoformat()},
    )
    assert empty.status_code == 200
    assert empty.json()["total_submissions"] == 0


@pytest.mark.asyncio
async def test_system_status_failures_and_no_secret_leak(client, admin_headers):
    fake_llm = {
        "provider": "gemini",
        "configured": True,
        "available": False,
        "rate_limited": False,
        "last_error": "SECRET_API_KEY_12345 failed auth",
    }
    with (
        patch("app.routers.admin.ping_mongo", new=AsyncMock(return_value=False)),
        patch("app.routers.admin._check_docker", return_value=False),
            patch("app.routers.admin.llm.provider_status", return_value=fake_llm),
        patch("app.routers.admin.llm.detailed_provider_status", new=AsyncMock(return_value=fake_llm)),
    ):
        resp = await client.get("/admin/system-status", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    raw_text = resp.text
    assert "SECRET_API_KEY_12345" not in raw_text
    body = resp.json()
    assert body["status"] == "down"
    by_key = {s["key"]: s for s in body["services"]}
    assert by_key["database"]["status"] == "down"
    assert by_key["database"]["remediation"]
    assert by_key["sandbox"]["status"] == "degraded"
    assert by_key["task_generation"]["status"] == "degraded"
    assert by_key["api"]["response_ms"] is not None


@pytest.mark.asyncio
async def test_cross_institution_isolation(client, mock_db, admin_headers):
    other_uni = await mock_db[svc.UNIVERSITIES].insert_one(
        {"name": "Other University", "domain": "other.edu", "created_at": datetime.now(timezone.utc)}
    )
    other_uni_id = str(other_uni.inserted_id)
    other_teacher = await mock_db[svc.USERS].insert_one(
        {
            "name": "Other Prof",
            "email": "prof@other.edu",
            "password_hash": hash_password("Pass@12345"),
            "role": svc.ROLE_FACULTY,
            "status": "active",
            "university_id": other_uni_id,
            "created_at": datetime.now(timezone.utc),
        }
    )

    # Admin cannot view or suspend another institution's teacher
    assert (
        await client.get(f"/admin/teachers/{other_teacher.inserted_id}", headers=admin_headers)
    ).status_code == 404
    assert (
        await client.patch(
            f"/admin/teachers/{other_teacher.inserted_id}/status",
            headers=admin_headers,
            json={"status": "suspended", "reason": "Should fail"},
        )
    ).status_code == 404

    # Admin cannot issue invitations for another institution
    cross_inv = await client.post(
        "/auth/invitations",
        headers=admin_headers,
        json={
            "name": "Cross Teacher",
            "email": "cross@other.edu",
            "university_id": other_uni_id,
        },
    )
    assert cross_inv.status_code == 403
    assert cross_inv.json()["error_code"] == "CROSS_INSTITUTION"

    # Admin cannot see audit logs from another institution
    await mock_db.audit_log.insert_one(
        {
            "action": "teacher.suspended",
            "target_type": "teacher",
            "target_label": "prof@other.edu",
            "reason": "Private other institution action",
            "university_id": other_uni_id,
            "created_at": datetime.now(timezone.utc),
        }
    )
    audit = await client.get("/admin/audit", headers=admin_headers)
    assert audit.status_code == 200
    assert not any(a.get("target_label") == "prof@other.edu" for a in audit.json())


TEACHER_ONLY_ENDPOINTS = [
    ("GET", "/intelligence/questions", {}),
    ("GET", "/analytics/compare", {"params": {"student_identifier": "S-1"}}),
    ("GET", "/analytics/assessment/000000000000000000000000", {}),
    ("GET", "/analytics/student/by-identifier", {"params": {"student_identifier": "S-1"}}),
    ("POST", "/evidence/000000000000000000000000/generate", {}),
    (
        "PATCH",
        "/evidence/000000000000000000000000/review",
        {"json": {"overall_decision": "approved", "reviewer_note": "ok"}},
    ),
    ("POST", "/demo/seed", {}),
]


@pytest.mark.parametrize("method,path,kwargs", TEACHER_ONLY_ENDPOINTS)
@pytest.mark.asyncio
async def test_admin_blocked_from_teacher_tools(client, admin_headers, method, path, kwargs):
    resp = await client.request(method, path, headers=admin_headers, **kwargs)
    assert resp.status_code == 403, f"admin {method} {path} -> {resp.status_code} {resp.text}"
    assert resp.json().get("error_code") == "FORBIDDEN"


@pytest.mark.asyncio
async def test_invitation_resend_and_issuer(client, admin_headers):
    inv = (
        await client.post(
            "/auth/invitations",
            headers=admin_headers,
            json={
                "name": "Dr. Resend Test",
                "email": "resend.test@university.edu",
                "department": "Data Science",
            },
        )
    ).json()
    assert inv["issuer_name"]

    resent = await client.post(f"/auth/invitations/{inv['id']}/resend", headers=admin_headers)
    assert resent.status_code == 201, resent.text
    new_inv = resent.json()
    assert new_inv["id"] != inv["id"]
    assert new_inv["token"] != inv["token"]
    assert new_inv["issuer_name"]

    # Old token is revoked and unusable
    old_use = await client.post(
        "/auth/activate",
        json={
            "activation_token": inv["token"],
            "name": "Dr. Resend Test",
            "email": "resend.test@university.edu",
            "password": "Password@123",
        },
    )
    assert old_use.status_code == 410
    assert old_use.json()["error_code"] == "ACTIVATION_TOKEN_REVOKED"

    # New token works
    new_use = await client.post(
        "/auth/activate",
        json={
            "activation_token": new_inv["token"],
            "name": "Dr. Resend Test",
            "email": "resend.test@university.edu",
            "password": "Password@123",
        },
    )
    assert new_use.status_code == 201


@pytest.mark.asyncio
async def test_analytics_department_filter(client, admin_headers, faculty_headers):
    resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Dept Filter Course",
            "description": "Testing department filter in institution analytics.",
            "programming_language": "python",
            "requirements": "Implement the required sorting helper cleanly.",
            "rubric_criteria": [
                {"name": "Correctness", "description": "Passes all tests", "weight": 40},
                {"name": "Complexity", "description": "Optimal time bound", "weight": 30},
                {"name": "Style", "description": "Clean and readable", "weight": 30},
            ],
            "status": "published",
        },
    )
    assert resp.status_code == 201, resp.text
    cs = await client.get(
        "/admin/analytics", headers=admin_headers, params={"department": "Computer Science"}
    )
    assert cs.status_code == 200
    assert cs.json()["total_assessments"] == 1
    assert cs.json()["department"] == "Computer Science"

    other = await client.get(
        "/admin/analytics", headers=admin_headers, params={"department": "Physics"}
    )
    assert other.status_code == 200
    assert other.json()["total_assessments"] == 0
