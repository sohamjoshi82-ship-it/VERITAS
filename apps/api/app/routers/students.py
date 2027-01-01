"""Student management (faculty/admin).

Lets instructors and administrators see the roster (scoped to their university),
import students in bulk (generating a one-time temporary password each), and
enable/disable accounts with a recorded audit reason.
"""

import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, Query

from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.core.security import hash_password
from app.schemas.students import (
    StudentActivityEntry,
    StudentBulkCreateRequest,
    StudentBulkCreateResponse,
    StudentBulkCreated,
    StudentBulkSkipped,
    StudentDetailResponse,
    StudentResponse,
    StudentStatusUpdate,
)
from app.services import audit_service as audit
from app.services import auth_service as svc
from app.utils.oid import parse_object_id

router = APIRouter(prefix="/students", tags=["students"])

FACULTY = (svc.ROLE_FACULTY, svc.ROLE_ADMIN)


def _scope_query(user: Dict[str, Any]) -> Dict[str, Any]:
    """Restrict the roster to the caller's university when they belong to one."""
    query: Dict[str, Any] = {"role": svc.ROLE_STUDENT}
    university_id = user.get("university_id")
    if university_id:
        query["university_id"] = university_id
    return query


async def _submission_counts(db, user_ids: List[str]) -> Dict[str, int]:
    if not user_ids:
        return {}
    counts: Dict[str, int] = {}
    cursor = db.submissions.aggregate(
        [
            {"$match": {"user_id": {"$in": user_ids}}},
            {"$group": {"_id": "$user_id", "n": {"$sum": 1}}},
        ]
    )
    async for row in cursor:
        counts[row["_id"]] = int(row["n"])
    return counts


async def _to_response(
    db, doc: Dict[str, Any], counts: Dict[str, int]
) -> StudentResponse:
    uid = str(doc["_id"])
    return StudentResponse(
        id=uid,
        name=doc.get("name", ""),
        email=doc.get("email", ""),
        student_number=doc.get("student_number"),
        status=doc.get("status", "active"),
        university_id=doc.get("university_id"),
        university_name=await svc.university_name_for(db, doc.get("university_id")),
        submission_count=counts.get(uid, 0),
        created_at=doc.get("created_at") or datetime.now(timezone.utc),
        last_login_at=doc.get("last_login_at"),
    )


@router.get("", response_model=List[StudentResponse])
async def list_students(
    user: Dict[str, Any] = Depends(require_roles(*FACULTY)),
    q: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    course: Optional[str] = Query(default=None, description="Restrict to students with a submission for this assessment id."),
    activity: Optional[str] = Query(default=None, description="active | inactive | never"),
    limit: Optional[int] = Query(default=None, ge=1, le=500),
    skip: int = Query(default=0, ge=0),
):
    """Roster of student accounts, newest first, with submission counts."""
    db = get_database()
    query = _scope_query(user)
    if status_filter:
        query["status"] = status_filter
    if q:
        needle = re.escape(q.strip())
        query["$or"] = [
            {"name": {"$regex": needle, "$options": "i"}},
            {"email": {"$regex": needle, "$options": "i"}},
            {"student_number": {"$regex": needle, "$options": "i"}},
        ]
    if course:
        member_ids = [
            ObjectId(d["user_id"])
            async for d in db.submissions.find({"assessment_id": course}, {"user_id": 1})
            if d.get("user_id") and ObjectId.is_valid(d["user_id"])
        ]
        query["_id"] = {"$in": member_ids}
    if activity:
        cutoff = datetime.now(timezone.utc) - timedelta(days=30)
        if activity == "never":
            query["last_login_at"] = None
        elif activity == "active":
            query["last_login_at"] = {"$gte": cutoff}
        elif activity == "inactive":
            query["$and"] = query.get("$and", []) + [
                {"$or": [{"last_login_at": {"$lt": cutoff}}, {"last_login_at": None}]}
            ]

    cursor = db[svc.USERS].find(query).sort("created_at", -1)
    if skip:
        cursor = cursor.skip(skip)
    if limit is not None:
        cursor = cursor.limit(limit)
    docs = [d async for d in cursor]
    counts = await _submission_counts(db, [str(d["_id"]) for d in docs])
    return [await _to_response(db, d, counts) for d in docs]


@router.get("/{student_id}", response_model=StudentDetailResponse)
async def get_student_detail(
    student_id: str,
    user: Dict[str, Any] = Depends(require_roles(*FACULTY)),
):
    """Account details and assessment activity for one student within caller's scope."""
    db = get_database()
    oid = parse_object_id(student_id, "student_id")
    doc = await db[svc.USERS].find_one({"_id": oid, "role": svc.ROLE_STUDENT})
    if not doc:
        raise VeritasError("Student not found.", status_code=404, code="NOT_FOUND")

    scope = _scope_query(user)
    if scope.get("university_id") and doc.get("university_id") != scope["university_id"]:
        raise VeritasError("Student not found.", status_code=404, code="NOT_FOUND")

    uid = str(doc["_id"])
    submissions = [
        s async for s in db.submissions.find({"user_id": uid}).sort("submitted_at", -1).limit(50)
    ]
    sub_ids = [str(s["_id"]) for s in submissions]
    assessment_oids = []
    for aid in {s.get("assessment_id") for s in submissions if s.get("assessment_id")}:
        try:
            assessment_oids.append(parse_object_id(aid))
        except Exception:
            continue
    titles = {
        str(a["_id"]): a.get("title", "")
        async for a in db.assessments.find({"_id": {"$in": assessment_oids}}, {"title": 1})
    } if assessment_oids else {}
    viva_by_sub = {
        str(v["submission_id"]): v.get("session_status")
        async for v in db.viva_sessions.find({"submission_id": {"$in": sub_ids}}, {"submission_id": 1, "session_status": 1})
    } if sub_ids else {}
    task_by_sub = {
        str(t["submission_id"]): str(t["_id"])
        async for t in db.practical_tasks.find({"submission_id": {"$in": sub_ids}}, {"submission_id": 1})
    } if sub_ids else {}
    task_ids = list(task_by_sub.values())
    runs_by_task: Dict[str, bool] = {}
    if task_ids:
        async for r in db.runs.find({"practical_task_id": {"$in": task_ids}}, {"practical_task_id": 1, "passed": 1}):
            tid = str(r["practical_task_id"])
            runs_by_task[tid] = runs_by_task.get(tid, False) or bool(r.get("passed"))
    evidence_by_sub = {
        str(e["submission_id"]): e
        async for e in db.evidence.find({"submission_id": {"$in": sub_ids}})
    } if sub_ids else {}

    activity_entries: List[StudentActivityEntry] = []
    for s in submissions:
        sid = str(s["_id"])
        tid = task_by_sub.get(sid)
        practical_status = None
        if tid:
            if tid in runs_by_task:
                practical_status = "passed" if runs_by_task[tid] else "attempted"
            else:
                practical_status = "generated"
        ev = evidence_by_sub.get(sid)
        ev_decision = (ev.get("faculty_decision") or {}).get("overall_decision") if ev else None
        provisional_mark = ev.get("provisional_mark") if ev else None
        aid = s.get("assessment_id", "")
        activity_entries.append(
            StudentActivityEntry(
                submission_id=sid,
                assessment_id=aid,
                assessment_title=titles.get(aid) or s.get("assessment_title"),
                original_filename=s.get("original_filename"),
                submitted_at=s.get("submitted_at") or datetime.now(timezone.utc),
                analysis_status=s.get("analysis_status", "pending"),
                viva_status=viva_by_sub.get(sid),
                practical_status=practical_status,
                evidence_decision=ev_decision,
                provisional_mark=provisional_mark,
            )
        )

    counts = {uid: await db.submissions.count_documents({"user_id": uid})}
    base = await _to_response(db, doc, counts)
    return StudentDetailResponse(
        **base.model_dump(),
        activated_at=doc.get("activated_at"),
        activity=activity_entries,
    )


@router.post("/bulk", response_model=StudentBulkCreateResponse, status_code=201)
async def bulk_create_students(
    payload: StudentBulkCreateRequest,
    user: Dict[str, Any] = Depends(require_roles(*FACULTY)),
):
    """Create student accounts from a list, skipping duplicates.

    Each created account receives a unique one-time temporary password that the
    instructor hands to the student; the password is returned exactly once.
    """
    db = get_database()
    university_id = user.get("university_id")

    created: List[StudentBulkCreated] = []
    skipped: List[StudentBulkSkipped] = []
    seen: set[str] = set()

    for item in payload.students:
        email = item.email.lower().strip()
        if email in seen:
            skipped.append(StudentBulkSkipped(email=email, reason="duplicate in request"))
            continue
        seen.add(email)

        if await db[svc.USERS].find_one({"email": email}):
            skipped.append(StudentBulkSkipped(email=email, reason="account already exists"))
            continue

        temporary_password = f"Vs-{secrets.token_urlsafe(9)}"
        now = datetime.now(timezone.utc)
        doc = {
            "name": item.name.strip(),
            "email": email,
            "password_hash": hash_password(temporary_password),
            "role": svc.ROLE_STUDENT,
            "status": "active",
            "university_id": university_id,
            "student_number": (item.student_number or "").strip() or None,
            "department": None,
            "created_at": now,
            "updated_at": now,
            "activated_at": now,
            "last_login_at": None,
        }
        res = await db[svc.USERS].insert_one(doc)
        created.append(
            StudentBulkCreated(
                id=str(res.inserted_id),
                name=doc["name"],
                email=email,
                student_number=doc["student_number"],
                temporary_password=temporary_password,
            )
        )

    if created:
        await audit.record_audit(
            db,
            actor=user,
            action=audit.ACTION_STUDENTS_BULK_IMPORTED,
            target_type="student",
            target_label=f"{len(created)} account(s)",
            reason=(payload.reason or "").strip() or None,
            metadata={"created": len(created), "skipped": len(skipped)},
        )
    return StudentBulkCreateResponse(created=created, skipped=skipped)


@router.patch("/{student_id}/status", response_model=StudentResponse)
async def set_student_status(
    student_id: str,
    payload: StudentStatusUpdate,
    user: Dict[str, Any] = Depends(require_roles(*FACULTY)),
):
    """Enable or suspend a student account within the caller's scope."""
    if user.get("role") == svc.ROLE_ADMIN and len((payload.reason or "").strip()) < 3:
        raise VeritasError(
            "An audit reason of at least 3 characters is required.",
            status_code=422,
            code="REASON_REQUIRED",
        )
    db = get_database()
    oid = parse_object_id(student_id, "student_id")
    doc = await db[svc.USERS].find_one({"_id": oid, "role": svc.ROLE_STUDENT})
    if not doc:
        raise VeritasError("Student not found.", status_code=404, code="NOT_FOUND")

    scope = _scope_query(user)
    if scope.get("university_id") and doc.get("university_id") != scope["university_id"]:
        raise VeritasError("Student not found.", status_code=404, code="NOT_FOUND")

    if doc.get("status") == payload.status:
        counts = await _submission_counts(db, [student_id])
        return await _to_response(db, doc, counts)

    await db[svc.USERS].update_one(
        {"_id": oid},
        {"$set": {"status": payload.status, "updated_at": datetime.now(timezone.utc)}},
    )
    await audit.record_audit(
        db,
        actor=user,
        action=(
            audit.ACTION_STUDENT_REACTIVATED
            if payload.status == "active"
            else audit.ACTION_STUDENT_SUSPENDED
        ),
        target_type="student",
        target_id=student_id,
        target_label=doc.get("email"),
        reason=payload.reason,
    )
    updated = await db[svc.USERS].find_one({"_id": oid})
    counts = await _submission_counts(db, [student_id])
    return await _to_response(db, updated, counts)
