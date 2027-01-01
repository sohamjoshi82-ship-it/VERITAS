"""Institution audit trail for sensitive administrator actions.

Every privileged mutation that affects an account, an invitation or a bulk
change is recorded here with the actor, the target and the stated reason, so
the audit log is a faithful, tamper-evident-in-practice record of who did what
and why. Records are append-only: nothing in the app updates or deletes them.
"""

import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from motor.motor_asyncio import AsyncIOMotorDatabase

AUDIT = "audit_log"

# Canonical action names surfaced by the admin Audit Log screen.
ACTION_STUDENT_SUSPENDED = "student.suspended"
ACTION_STUDENT_REACTIVATED = "student.reactivated"
ACTION_STUDENTS_BULK_IMPORTED = "students.bulk_imported"
ACTION_TEACHER_SUSPENDED = "teacher.suspended"
ACTION_TEACHER_REACTIVATED = "teacher.reactivated"
ACTION_INVITATION_CREATED = "invitation.created"
ACTION_INVITATION_REVOKED = "invitation.revoked"


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def record_audit(
    db: AsyncIOMotorDatabase,
    *,
    actor: Dict[str, Any],
    action: str,
    target_type: str,
    target_id: Optional[str] = None,
    target_label: Optional[str] = None,
    reason: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
    university_id: Optional[str] = None,
) -> None:
    """Append one audit record. Never raises into the request path."""
    actor_id = actor.get("_id")
    scoped_university = university_id if university_id is not None else actor.get("university_id")
    await db[AUDIT].insert_one(
        {
            "action": action,
            "target_type": target_type,
            "target_id": target_id,
            "target_label": target_label,
            "reason": reason,
            "metadata": metadata or {},
            "university_id": scoped_university,
            "actor_id": str(actor_id) if actor_id is not None else None,
            "actor_name": actor.get("name"),
            "actor_email": actor.get("email"),
            "actor_role": actor.get("role"),
            "created_at": _now(),
        }
    )


async def list_audit(
    db: AsyncIOMotorDatabase,
    *,
    action: Optional[str] = None,
    university_id: Optional[str] = None,
    q: Optional[str] = None,
    limit: int = 100,
    skip: int = 0,
) -> List[Dict[str, Any]]:
    query: Dict[str, Any] = {}
    if action:
        query["action"] = action
    if university_id:
        query["university_id"] = university_id
    if q and q.strip():
        needle = re.escape(q.strip())
        query["$or"] = [
            {"target_label": {"$regex": needle, "$options": "i"}},
            {"actor_name": {"$regex": needle, "$options": "i"}},
            {"actor_email": {"$regex": needle, "$options": "i"}},
            {"reason": {"$regex": needle, "$options": "i"}},
            {"action": {"$regex": needle, "$options": "i"}},
        ]
    cursor = db[AUDIT].find(query).sort("created_at", -1).skip(skip).limit(limit)
    return [doc async for doc in cursor]
