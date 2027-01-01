"""FastAPI dependencies for authentication and role-based access control."""

from typing import Any, Dict, Optional

from fastapi import Depends, Header

from app.core.database import get_database
from app.core.errors import VeritasError
from app.core.security import decode_access_token
from app.utils.oid import parse_object_id


async def get_current_user(
    authorization: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise VeritasError(
            "Authentication required. Please sign in.",
            status_code=401,
            code="NOT_AUTHENTICATED",
        )
    token = authorization.split(" ", 1)[1].strip()
    payload = decode_access_token(token)
    subject = payload.get("sub")
    if not subject:
        raise VeritasError(
            "Invalid authentication token.", status_code=401, code="INVALID_TOKEN"
        )

    db = get_database()
    try:
        user = await db.users.find_one({"_id": parse_object_id(subject)})
    except Exception:
        user = None
    if not user:
        raise VeritasError(
            "Your account could not be found. Please sign in again.",
            status_code=401,
            code="USER_NOT_FOUND",
        )
    if user.get("status") != "active":
        raise VeritasError(
            "Your account is not active. Contact your administrator.",
            status_code=403,
            code="ACCOUNT_INACTIVE",
        )
    return user


async def get_current_user_optional(
    authorization: Optional[str] = Header(default=None),
) -> Optional[Dict[str, Any]]:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    try:
        return await get_current_user(authorization)
    except VeritasError:
        return None


def require_roles(*roles: str):
    """Return a dependency enforcing that the current user has one of `roles`."""

    async def _dependency(user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
        if user.get("role") not in roles:
            raise VeritasError(
                "You do not have permission to perform this action.",
                status_code=403,
                code="FORBIDDEN",
            )
        return user

    return _dependency


def user_id_of(user: Dict[str, Any]) -> str:
    return str(user["_id"])
