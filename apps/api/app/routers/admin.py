"""Institution administration console API (admin only).

This router is the authorization boundary for every admin screen. Access is
enforced here (``require_roles(ROLE_ADMIN)``) — hiding a button in the UI is not
an authorization check. All reads and writes are scoped to the caller's
university so an administrator never sees another institution's data.

The console deliberately does **not** author assessments: creating/editing
course assignments is a faculty responsibility (see ``assessments.py``). Admins
monitor the institution; teachers run the coursework.
"""

import asyncio
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query

from app.core.config import get_settings
from app.core.database import get_database, ping_mongo
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.routers.health import _check_docker
from app.schemas.admin import (
    AccountStatusUpdate,
    ActivityItem,
    AdminOverviewResponse,
    AuditEntry,
    DashboardCounts,
    EngagementItem,
    InstitutionAnalyticsResponse,
    ReviewStatusSummary,
    RubricOutcome,
    ServiceHealth,
    SystemStatusResponse,
    TeacherResponse,
    TeacherWorkload,
)
from app.services import audit_service as audit
from app.services import auth_service as svc
from app.services.llm_service import llm
from app.utils.oid import parse_object_id

router = APIRouter(prefix="/admin", tags=["admin"])

ADMIN_ONLY = require_roles(svc.ROLE_ADMIN)

_PENDING_DECISIONS = ("pending", "needs_followup")


def _safe_intelligence_status(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Allow-list admin diagnostics so provider exceptions cannot leak secrets."""
    import re

    def safe_label(value: Any) -> Optional[str]:
        if not isinstance(value, str) or len(value) > 100:
            return None
        if not re.fullmatch(r"[A-Za-z0-9_.:/-]+", value):
            return None
        if re.search(r"(secret|token|api.?key|password)", value, re.I):
            return None
        return value

    safe: Dict[str, Any] = {}
    for key in (
        "provider", "model", "configured", "available", "rate_limited",
        "secondary_provider", "local_provider", "local_model",
        "cloud_student_data_allowed", "local_available", "secondary_available",
    ):
        value = raw.get(key)
        if key in {"provider", "model", "secondary_provider", "local_provider", "local_model"}:
            value = safe_label(value)
        if isinstance(value, (str, int, float, bool)):
            safe[key] = value
    raw_cache = raw.get("request_cache") or {}
    safe["request_cache"] = {
        "enabled": bool(raw_cache.get("enabled")),
        "entries": max(0, int(raw_cache.get("entries", 0) or 0)),
    }
    safe["last_error"] = (
        raw.get("last_error")
        if raw.get("last_error") in {"timeout", "rate_limit", "auth", "server_error", "network", "bad_request", "bad_response", "error"}
        else None
    )
    safe["metrics"] = {
        provider: {key: value for key, value in row.items()
                   if isinstance(value, (int, float)) and key != "last_error"}
        for provider, row in (raw.get("metrics") or {}).items()
        if isinstance(provider, str) and isinstance(row, dict)
    }
    safe["task_metrics"] = {}
    for task, row in (raw.get("task_metrics") or {}).items():
        if not isinstance(task, str) or not isinstance(row, dict):
            continue
        item = {}
        for key in ("requests", "latency_ms_total", "average_latency_ms", "fallbacks",
                    "cache_hits", "cache_hit_rate", "logical_requests",
                    "validation_failures", "retries", "failures", "input_tokens",
                    "output_tokens", "usage_unavailable", "estimated_cost_usd",
                    "cost_unavailable", "cost_available"):
            if isinstance(row.get(key), (int, float)):
                item[key] = row[key]
        if isinstance(row.get("provider_calls"), dict):
            item["provider_calls"] = {
                label: count for provider, count in row["provider_calls"].items()
                if (label := safe_label(provider)) and isinstance(count, (int, float))
            }
        if isinstance(row.get("provider_models"), dict):
            models = {}
            for provider, model_value in row["provider_models"].items():
                label = safe_label(provider)
                model_label = safe_label(model_value)
                if label and model_label:
                    models[label] = model_label
            item["provider_models"] = models
        for key in ("last_provider", "last_model"):
            if (value := safe_label(row.get(key))):
                item[key] = value
        safe["task_metrics"][task] = item
    return safe


def _aware(dt: Optional[datetime]) -> Optional[datetime]:
    """Normalise a stored datetime to UTC-aware so sorting/arithmetic is safe."""
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _sort_key(dt: Optional[datetime]) -> datetime:
    return _aware(dt) or datetime.min.replace(tzinfo=timezone.utc)


def _university_id(admin: Dict[str, Any]) -> Optional[str]:
    return admin.get("university_id")


def _scope(admin: Dict[str, Any], base: Dict[str, Any]) -> Dict[str, Any]:
    uid = _university_id(admin)
    return {**base, "university_id": uid} if uid else dict(base)


async def _member_ids(db, admin: Dict[str, Any], role: str) -> List[str]:
    query = _scope(admin, {"role": role})
    return [str(d["_id"]) async for d in db[svc.USERS].find(query, {"_id": 1})]


async def _assessment_scope(admin: Dict[str, Any], teacher_ids: List[str]) -> Dict[str, Any]:
    """Assessments belonging to the institution's teachers."""
    if _university_id(admin) is None:
        return {}
    return {"$or": [{"created_by": {"$in": teacher_ids}}, {"created_by": None}]}


async def _submission_scope(admin: Dict[str, Any], student_ids: List[str]) -> Dict[str, Any]:
    if _university_id(admin) is None:
        return {}
    return {"user_id": {"$in": student_ids}}


# --------------------------------------------------------------------------- #
# Overview / dashboard
# --------------------------------------------------------------------------- #
async def _service_health() -> List[ServiceHealth]:
    """Aggregate operational status without exposing secrets or raw logs."""
    settings = get_settings()
    now = datetime.now(timezone.utc)

    t0 = time.perf_counter()
    mongo_ok = await ping_mongo()
    mongo_ms = round((time.perf_counter() - t0) * 1000, 1)

    t1 = time.perf_counter()
    docker_ok = await asyncio.to_thread(_check_docker)
    docker_ms = round((time.perf_counter() - t1) * 1000, 1)

    t2 = time.perf_counter()
    llm_status = llm.provider_status()
    llm_ms = round((time.perf_counter() - t2) * 1000, 1)

    if not llm_status.get("configured"):
        llm_state = "not_configured"
        llm_detail = "No LLM provider configured; rule-based fallbacks are active."
        llm_remediation = "Configure an LLM provider in the server environment to enable AI-assisted task generation."
    elif llm_status.get("available"):
        llm_state = "operational"
        llm_detail = f"Provider '{llm_status.get('provider')}' is available."
        llm_remediation = None
    else:
        llm_state = "degraded"
        llm_detail = f"Provider '{llm_status.get('provider')}' is configured but currently unavailable."
        llm_remediation = "Check provider service status, rate limits, and network connectivity on the API host."

    return [
        ServiceHealth(
            key="api",
            label="API",
            status="operational",
            detail="Serving requests.",
            response_ms=0.1,
            checked_at=now,
        ),
        ServiceHealth(
            key="database",
            label="Database",
            status="operational" if mongo_ok else "down",
            detail="Connected." if mongo_ok else "Database is unreachable.",
            remediation=None if mongo_ok else "Verify the database service is running and reachable from the API host.",
            response_ms=mongo_ms,
            checked_at=now,
        ),
        ServiceHealth(
            key="task_generation",
            label="Task generation",
            status=llm_state,
            detail=llm_detail,
            remediation=llm_remediation,
            response_ms=llm_ms,
            checked_at=now,
        ),
        ServiceHealth(
            key="sandbox",
            label="Execution sandbox",
            status="operational" if docker_ok else "degraded",
            detail="Sandbox runtime available." if docker_ok else "Sandbox runtime is unavailable.",
            remediation=None if docker_ok else "Start the Docker daemon and ensure the sandbox runner image is built.",
            response_ms=docker_ms,
            checked_at=now,
        ),
        ServiceHealth(
            key="demo_cache",
            label="Demo cache",
            status="operational" if settings.LLM_DEMO_CACHE_ENABLED else "not_configured",
            detail="Enabled." if settings.LLM_DEMO_CACHE_ENABLED else "Disabled.",
            remediation=None if settings.LLM_DEMO_CACHE_ENABLED else "Enable the demo cache if offline demonstration replays are needed.",
            response_ms=0.0,
            checked_at=now,
        ),
    ]


def _overall_status(services: List[ServiceHealth]) -> str:
    states = {s.status for s in services}
    if "down" in states:
        return "down"
    if "degraded" in states:
        return "degraded"
    return "operational"


async def _recent_activity(
    db, admin: Dict[str, Any], inv_query: Dict[str, Any]
) -> List[ActivityItem]:
    items: List[ActivityItem] = []
    now = datetime.now(timezone.utc)

    user_query = _scope(
        admin, {"role": {"$in": [svc.ROLE_STUDENT, svc.ROLE_FACULTY, svc.ROLE_ADMIN]}}
    )
    async for u in db[svc.USERS].find(user_query).sort("created_at", -1).limit(6):
        items.append(
            ActivityItem(
                kind="account",
                label=f"{u.get('name', 'Account')} · {u.get('role', '')}",
                detail=u.get("email"),
                occurred_at=_set_or_now(u.get("created_at"), now),
            )
        )
    async for inv in db[svc.INVITATIONS].find(inv_query).sort("created_at", -1).limit(5):
        items.append(
            ActivityItem(
                kind="invitation",
                label=f"Invitation · {inv.get('name') or inv.get('email') or 'teacher'}",
                detail=svc.invitation_status(inv),
                occurred_at=_set_or_now(inv.get("created_at"), now),
            )
        )
    audit_query = _scope(admin, {})
    async for a in db[audit.AUDIT].find(audit_query).sort("created_at", -1).limit(5):
        items.append(
            ActivityItem(
                kind="action",
                label=a.get("action", "action"),
                detail=a.get("target_label"),
                occurred_at=_set_or_now(a.get("created_at"), now),
            )
        )
    items.sort(key=lambda i: _sort_key(i.occurred_at), reverse=True)
    return items[:10]


def _set_or_now(dt: Optional[datetime], now: datetime) -> datetime:
    return _aware(dt) or now


@router.get("/overview", response_model=AdminOverviewResponse)
async def admin_overview(admin: Dict[str, Any] = Depends(ADMIN_ONLY)):
    """Institution-wide counts, recent activity and service health."""
    db = get_database()
    uid = _university_id(admin)

    stu_q = _scope(admin, {"role": svc.ROLE_STUDENT})
    tea_q = _scope(admin, {"role": svc.ROLE_FACULTY})
    inv_q: Dict[str, Any] = {"university_id": uid} if uid else {}

    students = await db[svc.USERS].count_documents(stu_q)
    students_active = await db[svc.USERS].count_documents({**stu_q, "status": "active"})
    teachers = await db[svc.USERS].count_documents(tea_q)
    teachers_active = await db[svc.USERS].count_documents({**tea_q, "status": "active"})

    teacher_ids = await _member_ids(db, admin, svc.ROLE_FACULTY)
    student_ids = await _member_ids(db, admin, svc.ROLE_STUDENT)

    assessments = await db.assessments.count_documents(
        await _assessment_scope(admin, teacher_ids)
    )
    sub_q = await _submission_scope(admin, student_ids)
    submissions = await db.submissions.count_documents(sub_q)
    submission_ids = [str(d["_id"]) async for d in db.submissions.find(sub_q, {"_id": 1})]
    reviews_pending = await db.evidence.count_documents(
        {
            "submission_id": {"$in": submission_ids},
            "faculty_decision.overall_decision": {"$in": list(_PENDING_DECISIONS)},
        }
    )

    pending_invitations = 0
    async for doc in db[svc.INVITATIONS].find(inv_q):
        if svc.invitation_status(doc) == "pending":
            pending_invitations += 1

    return AdminOverviewResponse(
        institution_name=await svc.university_name_for(db, uid) if uid else None,
        counts=DashboardCounts(
            students=students,
            students_active=students_active,
            students_suspended=students - students_active,
            teachers=teachers,
            teachers_active=teachers_active,
            teachers_suspended=teachers - teachers_active,
            pending_invitations=pending_invitations,
            assessments=assessments,
            submissions=submissions,
            reviews_pending=reviews_pending,
        ),
        recent_activity=await _recent_activity(db, admin, inv_q),
        services=await _service_health(),
        generated_at=datetime.now(timezone.utc),
    )


# --------------------------------------------------------------------------- #
# Teacher management
# --------------------------------------------------------------------------- #
async def _assessment_owner_counts(db, owner_ids: List[str]) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    if not owner_ids:
        return counts
    pipeline = [
        {"$match": {"created_by": {"$in": owner_ids}}},
        {"$group": {"_id": "$created_by", "n": {"$sum": 1}}},
    ]
    async for row in db.assessments.aggregate(pipeline):
        counts[row["_id"]] = int(row["n"])
    return counts


async def _assessment_owner_courses(db, owner_ids: List[str]) -> Dict[str, List[str]]:
    courses: Dict[str, List[str]] = {}
    if not owner_ids:
        return courses
    async for row in db.assessments.find(
        {"created_by": {"$in": owner_ids}}, {"created_by": 1, "title": 1}
    ):
        owner = row.get("created_by")
        title = row.get("title")
        if owner and title:
            courses.setdefault(owner, []).append(title)
    return courses


async def _to_teacher(
    db,
    doc: Dict[str, Any],
    counts: Dict[str, int],
    courses: Optional[Dict[str, List[str]]] = None,
) -> TeacherResponse:
    tid = str(doc["_id"])
    return TeacherResponse(
        id=tid,
        name=doc.get("name", ""),
        email=doc.get("email", ""),
        department=doc.get("department"),
        status=doc.get("status", "active"),
        university_id=doc.get("university_id"),
        university_name=await svc.university_name_for(db, doc.get("university_id")),
        assessments_owned=counts.get(tid, 0),
        assigned_courses=(courses or {}).get(tid, []),
        created_at=doc.get("created_at") or datetime.now(timezone.utc),
        last_login_at=doc.get("last_login_at"),
    )


@router.get("/teachers", response_model=List[TeacherResponse])
async def list_teachers(
    admin: Dict[str, Any] = Depends(ADMIN_ONLY),
    q: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    department: Optional[str] = Query(default=None),
):
    """Institution teacher accounts with ownership counts and recent activity."""
    db = get_database()
    query = _scope(admin, {"role": svc.ROLE_FACULTY})
    if status_filter:
        query["status"] = status_filter
    if department:
        query["department"] = department
    if q:
        needle = re.escape(q.strip())
        query["$or"] = [
            {"name": {"$regex": needle, "$options": "i"}},
            {"email": {"$regex": needle, "$options": "i"}},
            {"department": {"$regex": needle, "$options": "i"}},
        ]
    docs = [d async for d in db[svc.USERS].find(query).sort("created_at", -1)]
    ids = [str(d["_id"]) for d in docs]
    counts = await _assessment_owner_counts(db, ids)
    courses = await _assessment_owner_courses(db, ids)
    return [await _to_teacher(db, d, counts, courses) for d in docs]


async def _scoped_teacher(db, admin: Dict[str, Any], teacher_id: str) -> Dict[str, Any]:
    oid = parse_object_id(teacher_id, "teacher_id")
    doc = await db[svc.USERS].find_one({"_id": oid, "role": svc.ROLE_FACULTY})
    if not doc:
        raise VeritasError("Teacher not found.", status_code=404, code="NOT_FOUND")
    uid = _university_id(admin)
    if uid and doc.get("university_id") != uid:
        raise VeritasError("Teacher not found.", status_code=404, code="NOT_FOUND")
    return doc


@router.patch("/teachers/{teacher_id}/status", response_model=TeacherResponse)
async def set_teacher_status(
    teacher_id: str,
    payload: AccountStatusUpdate,
    admin: Dict[str, Any] = Depends(ADMIN_ONLY),
):
    """Suspend or reactivate a teacher account, with a recorded audit reason."""
    db = get_database()
    doc = await _scoped_teacher(db, admin, teacher_id)
    if doc.get("status") == payload.status:
        counts = await _assessment_owner_counts(db, [teacher_id])
        courses = await _assessment_owner_courses(db, [teacher_id])
        return await _to_teacher(db, doc, counts, courses)

    await db[svc.USERS].update_one(
        {"_id": doc["_id"]},
        {"$set": {"status": payload.status, "updated_at": datetime.now(timezone.utc)}},
    )
    action = (
        audit.ACTION_TEACHER_REACTIVATED
        if payload.status == "active"
        else audit.ACTION_TEACHER_SUSPENDED
    )
    await audit.record_audit(
        db,
        actor=admin,
        action=action,
        target_type="teacher",
        target_id=teacher_id,
        target_label=doc.get("email"),
        reason=payload.reason,
    )
    updated = await db[svc.USERS].find_one({"_id": doc["_id"]})
    counts = await _assessment_owner_counts(db, [teacher_id])
    courses = await _assessment_owner_courses(db, [teacher_id])
    return await _to_teacher(db, updated, counts, courses)


@router.get("/teachers/{teacher_id}", response_model=TeacherResponse)
async def get_teacher(teacher_id: str, admin: Dict[str, Any] = Depends(ADMIN_ONLY)):
    db = get_database()
    doc = await _scoped_teacher(db, admin, teacher_id)
    counts = await _assessment_owner_counts(db, [teacher_id])
    courses = await _assessment_owner_courses(db, [teacher_id])
    return await _to_teacher(db, doc, counts, courses)


# --------------------------------------------------------------------------- #
# Institution analytics
# --------------------------------------------------------------------------- #
@router.get("/analytics", response_model=InstitutionAnalyticsResponse)
async def institution_analytics(
    admin: Dict[str, Any] = Depends(ADMIN_ONLY),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    assessment_id: Optional[str] = Query(default=None),
    department: Optional[str] = Query(default=None),
):
    """Institution-wide student and teacher analytics with date/course/department filters.

    Completion, engagement and rubric figures are provisional AI-derived
    signals; only faculty-approved/overridden reviews are counted as confirmed.
    """
    db = get_database()
    if department:
        dept_teacher_q = _scope(admin, {"role": svc.ROLE_FACULTY, "department": department})
        teacher_ids = [
            str(d["_id"]) async for d in db[svc.USERS].find(dept_teacher_q, {"_id": 1})
        ]
    else:
        teacher_ids = await _member_ids(db, admin, svc.ROLE_FACULTY)
    student_ids = await _member_ids(db, admin, svc.ROLE_STUDENT)

    total_teachers = len(teacher_ids)
    total_students = len(student_ids)
    if department:
        assessment_q: Dict[str, Any] = {"created_by": {"$in": teacher_ids}}
        dept_assessment_ids = [
            str(a["_id"]) async for a in db.assessments.find(assessment_q, {"_id": 1})
        ]
    else:
        assessment_q = await _assessment_scope(admin, teacher_ids)
        dept_assessment_ids = None
    total_assessments = await db.assessments.count_documents(assessment_q)

    sub_q = await _submission_scope(admin, student_ids)
    if assessment_id:
        if dept_assessment_ids is not None and assessment_id not in dept_assessment_ids:
            sub_q = {**sub_q, "assessment_id": "__none__"}
        else:
            sub_q = {**sub_q, "assessment_id": assessment_id}
    elif dept_assessment_ids is not None:
        sub_q = {**sub_q, "assessment_id": {"$in": dept_assessment_ids}}
    submitted_filter: Dict[str, Any] = {}
    if date_from:
        submitted_filter["$gte"] = _aware(date_from)
    if date_to:
        submitted_filter["$lte"] = _aware(date_to)
    if submitted_filter:
        sub_q = {**sub_q, "submitted_at": submitted_filter}

    submissions = [d async for d in db.submissions.find(sub_q)]
    submission_ids = [str(d["_id"]) for d in submissions]
    total_submissions = len(submissions)

    viva_by_sub = {
        str(s["submission_id"]): s
        async for s in db.viva_sessions.find({"submission_id": {"$in": submission_ids}})
    }
    task_by_sub = {
        str(t["submission_id"]): t
        async for t in db.practical_tasks.find({"submission_id": {"$in": submission_ids}})
    }
    task_ids = [str(t["_id"]) for t in task_by_sub.values()]
    tasks_with_runs = {
        str(r["practical_task_id"])
        async for r in db.runs.find(
            {"practical_task_id": {"$in": task_ids}}, {"practical_task_id": 1}
        )
    } if task_ids else set()
    evidence_by_sub = {
        str(e["submission_id"]): e
        async for e in db.evidence.find({"submission_id": {"$in": submission_ids}})
    }

    viva_completed = 0
    practical_completed = 0
    engaged_students = set()
    turnaround_hours: List[float] = []
    rubric: Dict[str, Dict[str, int]] = {}
    review_status = ReviewStatusSummary()

    engagement: Dict[str, Dict[str, Any]] = {}

    for doc in submissions:
        sid = str(doc["_id"])
        identifier = doc.get("student_identifier") or doc.get("user_id")
        if identifier:
            engaged_students.add(identifier)

        aid = doc.get("assessment_id", "")
        bucket = engagement.setdefault(
            aid, {"submissions": 0, "students": set(), "viva_completed": 0}
        )
        bucket["submissions"] += 1
        if identifier:
            bucket["students"].add(identifier)

        viva = viva_by_sub.get(sid)
        if viva and viva.get("session_status") == "completed":
            viva_completed += 1
            bucket["viva_completed"] += 1

        task = task_by_sub.get(sid)
        if task and str(task["_id"]) in tasks_with_runs:
            practical_completed += 1

        ev = evidence_by_sub.get(sid)
        if ev:
            decision = ev.get("faculty_decision", {}) or {}
            status = decision.get("overall_decision", "pending")
            if status == "approved":
                review_status.approved += 1
            elif status == "overridden":
                review_status.overridden += 1
            elif status == "needs_followup":
                review_status.needs_followup += 1
            else:
                review_status.pending += 1

            reviewed_at = _aware(decision.get("reviewed_at"))
            submitted_at = _aware(doc.get("submitted_at"))
            if reviewed_at and submitted_at:
                delta = (reviewed_at - submitted_at).total_seconds() / 3600.0
                if delta >= 0:
                    turnaround_hours.append(delta)

            for r in ev.get("rubric_results", []) or []:
                name = r.get("criterion_name")
                if not name:
                    continue
                entry = rubric.setdefault(name, {"supported": 0, "partial": 0, "needs_review": 0})
                status_r = r.get("status")
                if status_r == "Supported":
                    entry["supported"] += 1
                elif status_r == "Partial":
                    entry["partial"] += 1
                elif status_r == "Needs review":
                    entry["needs_review"] += 1

    titles = {
        str(a["_id"]): a.get("title", "")
        async for a in db.assessments.find(
            {"_id": {"$in": _object_ids(list(engagement.keys()))}}, {"title": 1}
        )
    }
    engagement_items = [
        EngagementItem(
            assessment_id=aid,
            assessment_title=titles.get(aid, "Assessment"),
            submissions=b["submissions"],
            students=len(b["students"]),
            viva_completed=b["viva_completed"],
        )
        for aid, b in engagement.items()
    ]
    engagement_items.sort(key=lambda i: i.submissions, reverse=True)

    rubric_outcomes = [
        RubricOutcome(
            criterion_name=name,
            supported=v["supported"],
            partial=v["partial"],
            needs_review=v["needs_review"],
            total=v["supported"] + v["partial"] + v["needs_review"],
        )
        for name, v in rubric.items()
    ]

    teacher_workload = await _teacher_workload(db, teacher_ids)

    all_students = total_students or len(engaged_students)

    return InstitutionAnalyticsResponse(
        date_from=_aware(date_from),
        date_to=_aware(date_to),
        assessment_id=assessment_id,
        department=department,
        total_students=total_students,
        total_teachers=total_teachers,
        total_assessments=total_assessments,
        total_submissions=total_submissions,
        submission_completion_rate=(
            round(len(engaged_students) / all_students, 2) if all_students else 0.0
        ),
        viva_completion_rate=(
            round(viva_completed / total_submissions, 2) if total_submissions else 0.0
        ),
        practical_completion_rate=(
            round(practical_completed / total_submissions, 2) if total_submissions else 0.0
        ),
        review_turnaround_hours=(
            round(sum(turnaround_hours) / len(turnaround_hours), 2)
            if turnaround_hours
            else None
        ),
        rubric_outcomes=rubric_outcomes,
        student_engagement=engagement_items,
        teacher_workload=teacher_workload,
        review_status=review_status,
        faculty_approved_reviews=review_status.approved + review_status.overridden,
        generated_at=datetime.now(timezone.utc),
    )


def _object_ids(values: List[str]) -> List[Any]:
    out: List[Any] = []
    for v in values:
        try:
            out.append(parse_object_id(v))
        except Exception:
            continue
    return out


async def _teacher_workload(db, teacher_ids: List[str]) -> List[TeacherWorkload]:
    if not teacher_ids:
        return []
    teachers = [
        d async for d in db[svc.USERS].find({"_id": {"$in": _object_ids(teacher_ids)}})
    ]
    owned_counts = await _assessment_owner_counts(db, teacher_ids)

    # Map each assessment to its owner so submissions roll up to the teacher.
    owner_by_assessment: Dict[str, str] = {}
    async for a in db.assessments.find(
        {"created_by": {"$in": teacher_ids}}, {"created_by": 1}
    ):
        owner_by_assessment[str(a["_id"])] = a.get("created_by")

    subs_by_owner: Dict[str, int] = {}
    assessment_ids = list(owner_by_assessment.keys())
    if assessment_ids:
        async for s in db.submissions.find(
            {"assessment_id": {"$in": assessment_ids}}, {"assessment_id": 1}
        ):
            owner = owner_by_assessment.get(s.get("assessment_id", ""))
            if owner:
                subs_by_owner[owner] = subs_by_owner.get(owner, 0) + 1

    items = [
        TeacherWorkload(
            teacher_id=str(t["_id"]),
            teacher_name=t.get("name", ""),
            assessments_owned=owned_counts.get(str(t["_id"]), 0),
            submissions_in_owned=subs_by_owner.get(str(t["_id"]), 0),
            last_active_at=t.get("last_login_at"),
        )
        for t in teachers
    ]
    items.sort(key=lambda i: (-i.assessments_owned, i.teacher_name))
    return items


# --------------------------------------------------------------------------- #
# System status
# --------------------------------------------------------------------------- #
@router.get("/system-status", response_model=SystemStatusResponse)
async def system_status(admin: Dict[str, Any] = Depends(ADMIN_ONLY)):
    """Health/response status for each configured service (no secrets exposed)."""
    services = await _service_health()
    return SystemStatusResponse(
        status=_overall_status(services),
        services=services,
        intelligence=_safe_intelligence_status(await llm.detailed_provider_status()),
        checked_at=datetime.now(timezone.utc),
    )


# --------------------------------------------------------------------------- #
# Audit log
# --------------------------------------------------------------------------- #
@router.get("/audit", response_model=List[AuditEntry])
async def list_audit_log(
    admin: Dict[str, Any] = Depends(ADMIN_ONLY),
    action: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=200),
    skip: int = Query(default=0, ge=0),
):
    """Newest-first audit trail of sensitive administrator actions."""
    db = get_database()
    docs = await audit.list_audit(
        db,
        action=action,
        university_id=_university_id(admin),
        q=q,
        limit=limit,
        skip=skip,
    )
    return [
        AuditEntry(
            id=str(d["_id"]),
            action=d.get("action", ""),
            target_type=d.get("target_type", ""),
            target_id=d.get("target_id"),
            target_label=d.get("target_label"),
            reason=d.get("reason"),
            actor_id=d.get("actor_id"),
            actor_name=d.get("actor_name"),
            actor_email=d.get("actor_email"),
            actor_role=d.get("actor_role"),
            metadata=d.get("metadata", {}) or {},
            created_at=d.get("created_at") or datetime.now(timezone.utc),
        )
        for d in docs
    ]
