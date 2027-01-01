"""Phase 24 (Part 7 E/F) — role-based access control and unauthorized-access blocking.

Every request goes through the REAL ASGI app with real JWTs; no auth is faked.
This is the API-side counterpart to the browser navigation/security suites.
"""

import pytest

# (method, path, kwargs) for endpoints that must be faculty/admin only.
PRIVILEGED_ENDPOINTS = [
    ("GET", "/students", {}),
    ("POST", "/students/bulk", {"json": {"students": []}}),
    ("PATCH", "/students/000000000000000000000000/status", {"json": {"status": "suspended"}}),
    ("GET", "/intelligence/questions", {}),
    ("POST", "/demo/seed", {}),
    ("POST", "/assessments", {"json": {}}),
    ("PATCH", "/assessments/000000000000000000000000", {"json": {"status": "draft"}}),
    ("DELETE", "/assessments/000000000000000000000000", {}),
    ("GET", "/analytics/assessment/000000000000000000000000", {}),
    ("GET", "/analytics/compare", {"params": {"student_identifier": "someone"}}),
    ("GET", "/analytics/student/by-identifier", {"params": {"student_identifier": "someone"}}),
    ("PATCH", "/evidence/000000000000000000000000/review", {"json": {"overall_decision": "approved"}}),
]

# Protected endpoints that must reject anonymous callers with 401.
AUTH_REQUIRED_ENDPOINTS = [
    ("GET", "/auth/me", {}),
    ("GET", "/assessments", {}),
    ("GET", "/submissions", {}),
    ("GET", "/students", {}),
    ("GET", "/intelligence/questions", {}),
    ("GET", "/analytics/student/me", {}),
]


@pytest.mark.parametrize("method,path,kwargs", PRIVILEGED_ENDPOINTS)
@pytest.mark.asyncio
async def test_student_is_forbidden_from_privileged_routes(
    client, student_headers, method, path, kwargs
):
    resp = await client.request(method, path, headers=student_headers, **kwargs)
    assert resp.status_code == 403, f"{method} {path} -> {resp.status_code} {resp.text}"
    assert resp.json().get("error_code") == "FORBIDDEN"


@pytest.mark.parametrize("method,path,kwargs", AUTH_REQUIRED_ENDPOINTS)
@pytest.mark.asyncio
async def test_anonymous_callers_are_rejected(client, method, path, kwargs):
    resp = await client.request(method, path, **kwargs)
    assert resp.status_code == 401, f"{method} {path} -> {resp.status_code}"
    assert resp.json().get("error_code") in {"NOT_AUTHENTICATED", "INVALID_TOKEN"}


@pytest.mark.asyncio
async def test_health_endpoint_is_public(client):
    resp = await client.get("/health")
    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_admin_shares_faculty_privileges(client, admin_headers):
    # Admin can list the (empty) student roster; faculty-only guard allows admin.
    resp = await client.get("/students", headers=admin_headers)
    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_student_only_route_blocks_faculty(client, faculty_headers):
    resp = await client.get("/analytics/student/me", headers=faculty_headers)
    assert resp.status_code == 403
    assert resp.json().get("error_code") == "FORBIDDEN"
