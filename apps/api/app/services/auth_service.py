"""Authentication domain service: collections, indexes, seeding, serialization."""

import hashlib
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from motor.motor_asyncio import AsyncIOMotorDatabase

from app.core.config import get_settings
from app.core.security import generate_secure_token, hash_password

USERS = "users"
UNIVERSITIES = "universities"
INVITATIONS = "invitations"

ROLE_STUDENT = "student"
ROLE_FACULTY = "faculty"
ROLE_ADMIN = "admin"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def hash_invitation_token(token: str) -> str:
    """Deterministic digest used to store/look up an activation token.

    The raw token is returned to the administrator exactly once. Only this hash
    is persisted, so a database read can never recover a usable invitation code.
    """
    return hashlib.sha256((token or "").encode("utf-8")).hexdigest()


def invitation_status(doc: Dict[str, Any]) -> str:
    """Resolve an invitation's lifecycle state: pending/accepted/expired/revoked."""
    if doc.get("revoked"):
        return "revoked"
    if doc.get("used"):
        return "accepted"
    expires_at = doc.get("expires_at")
    if expires_at is not None:
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at < _now():
            return "expired"
    return "pending"


async def ensure_indexes(db: AsyncIOMotorDatabase) -> None:
    """Create indexes required for correct/unique behaviour."""
    await db[USERS].create_index("email", unique=True)
    await db[USERS].create_index("role")
    await db[UNIVERSITIES].create_index("name", unique=True)
    # Invitations store only a hash of the one-time token. Replace the legacy
    # raw-token index (best-effort: it may not exist on a fresh database).
    try:
        await db[INVITATIONS].drop_index("token_1")
    except Exception:
        pass
    await db[INVITATIONS].create_index("token_hash", unique=True)
    # Audit trail: newest-first reads filtered by action.
    await db.audit_log.create_index([("created_at", -1)])
    await db.audit_log.create_index("action")
    # Supporting indexes for the assessment workflow.
    await db.assessments.create_index("created_at")
    await db.submissions.create_index("assessment_id")
    await db.submissions.create_index("user_id")
    await db.submissions.create_index("student_identifier")
    await db.submissions.create_index("demo_sample_key")
    await db.viva_sessions.create_index("submission_id")
    await db.viva_sessions.create_index("source_hash")
    await db.questions.create_index("submission_id")
    await db.questions.create_index([("submission_id", 1), ("category", 1)])
    await db.practical_tasks.create_index("submission_id")
    await db.runs.create_index("practical_task_id")
    await db.evidence.create_index("submission_id")
    # Timed assessment attempts (multi-language / SQL workspace).
    await db.attempts.create_index([("assessment_id", 1), ("user_id", 1), ("status", 1)])
    await db.attempts.create_index("user_id")
    await db.attempts.create_index("submission_id")


async def _upsert_university(db, name: str, domain: Optional[str]) -> str:
    existing = await db[UNIVERSITIES].find_one({"name": name})
    if existing:
        return str(existing["_id"])
    res = await db[UNIVERSITIES].insert_one(
        {"name": name, "domain": domain, "created_at": _now()}
    )
    return str(res.inserted_id)


async def _upsert_user(
    db,
    *,
    email: str,
    name: str,
    password: str,
    role: str,
    university_id: Optional[str] = None,
    department: Optional[str] = None,
) -> str:
    existing = await db[USERS].find_one({"email": email})
    if existing:
        return str(existing["_id"])
    now = _now()
    doc = {
        "name": name,
        "email": email,
        "password_hash": hash_password(password),
        "role": role,
        "status": "active",
        "university_id": university_id,
        "student_number": None,
        "department": department,
        "created_at": now,
        "updated_at": now,
        "activated_at": now,
        "last_login_at": None,
    }
    res = await db[USERS].insert_one(doc)
    return str(res.inserted_id)


async def seed_defaults(db: AsyncIOMotorDatabase) -> None:
    """Idempotently seed a default university, an administrator, and a faculty
    activation invitation so the onboarding workflow is immediately usable."""
    settings = get_settings()

    university_id = await _upsert_university(
        db, "Northgate University", "university.edu"
    )

    if settings.SEED_DEFAULT_ADMIN:
        await _upsert_user(
            db,
            email=settings.ADMIN_EMAIL.lower(),
            name=settings.ADMIN_NAME,
            password=settings.ADMIN_PASSWORD,
            role=ROLE_ADMIN,
            university_id=university_id,
            department="Administration",
        )

    # Provide a reusable faculty activation invitation (genuine activation flow).
    # Only the token's hash is stored, so it can never be read back out of the DB.
    token = settings.FACULTY_INVITE_TOKEN
    token_hash = hash_invitation_token(token)
    existing_invite = await db[INVITATIONS].find_one({"token_hash": token_hash})
    if not existing_invite:
        await db[INVITATIONS].insert_one(
            {
                "token_hash": token_hash,
                "role": ROLE_FACULTY,
                "university_id": university_id,
                "email": None,
                "name": "Faculty member",
                "department": None,
                "used": False,
                "used_by": None,
                "revoked": False,
                "created_by": None,
                "created_at": _now(),
                "expires_at": _now()
                + timedelta(hours=settings.ACTIVATION_TOKEN_EXPIRE_HOURS),
            }
        )


async def create_invitation(
    db,
    *,
    university_id: str,
    role: str,
    email: Optional[str],
    name: Optional[str] = None,
    department: Optional[str] = None,
    created_by: Optional[str] = None,
    created_by_name: Optional[str] = None,
) -> Dict[str, Any]:
    """Issue a one-time invitation.

    Returns the invitation document with an extra transient ``token`` key — the
    only time the raw activation code is available. Only ``token_hash`` is stored.
    """
    settings = get_settings()
    token = generate_secure_token(24)
    now = _now()
    doc = {
        "token_hash": hash_invitation_token(token),
        "role": role,
        "university_id": university_id,
        "email": email,
        "name": name,
        "department": department,
        "used": False,
        "used_by": None,
        "revoked": False,
        "created_by": created_by,
        "created_by_name": created_by_name,
        "created_at": now,
        "expires_at": now + timedelta(hours=settings.ACTIVATION_TOKEN_EXPIRE_HOURS),
    }
    await db[INVITATIONS].insert_one(doc)
    doc["token"] = token
    return doc


async def invitation_by_id(db, invitation_id: str) -> Optional[Dict[str, Any]]:
    """Fetch an invitation by id, returning None for missing/malformed ids."""
    from app.utils.oid import parse_object_id

    try:
        oid = parse_object_id(invitation_id)
    except Exception:
        return None
    return await db[INVITATIONS].find_one({"_id": oid})


async def revoke_invitation(
    db, *, invitation_id: str, reason: str, actor_id: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    """Mark a pending invitation as revoked. Returns the updated doc or None."""
    from app.utils.oid import parse_object_id

    oid = parse_object_id(invitation_id, "invitation_id")
    doc = await db[INVITATIONS].find_one({"_id": oid})
    if not doc:
        return None
    if doc.get("used") or doc.get("revoked"):
        return doc
    await db[INVITATIONS].update_one(
        {"_id": oid},
        {
            "$set": {
                "revoked": True,
                "revoked_at": _now(),
                "revoked_by": actor_id,
                "revoke_reason": reason,
            }
        },
    )
    return await db[INVITATIONS].find_one({"_id": oid})


def invitation_summary_fields(doc: Dict[str, Any]) -> Dict[str, Any]:
    """Public (non-secret) view of an invitation — never includes the token."""
    return {
        "id": str(doc["_id"]),
        "role": doc.get("role", ROLE_FACULTY),
        "name": doc.get("name"),
        "email": doc.get("email"),
        "department": doc.get("department"),
        "issuer_name": doc.get("created_by_name"),
        "university_id": doc.get("university_id"),
        "status": invitation_status(doc),
        "expires_at": doc["expires_at"],
        "created_at": doc["created_at"],
        "accepted_at": doc.get("used_at"),
        "revoked_at": doc.get("revoked_at"),
        "revoke_reason": doc.get("revoke_reason"),
    }


async def university_name_for(db, university_id: Optional[str]) -> Optional[str]:
    if not university_id:
        return None
    from app.utils.oid import parse_object_id

    try:
        oid = parse_object_id(university_id)
    except Exception:
        return None
    doc = await db[UNIVERSITIES].find_one({"_id": oid})
    return doc.get("name") if doc else None


async def serialize_user(db, user_doc: Dict[str, Any]) -> Dict[str, Any]:
    university_id = user_doc.get("university_id")
    return {
        "id": str(user_doc["_id"]),
        "name": user_doc.get("name", ""),
        "email": user_doc.get("email", ""),
        "role": user_doc.get("role", ROLE_STUDENT),
        "status": user_doc.get("status", "active"),
        "university_id": university_id,
        "university_name": await university_name_for(db, university_id),
        "student_number": user_doc.get("student_number"),
        "department": user_doc.get("department"),
        "created_at": user_doc.get("created_at", _now()),
        "activated_at": user_doc.get("activated_at"),
        "last_login_at": user_doc.get("last_login_at"),
    }
