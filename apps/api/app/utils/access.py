"""Shared authorization helpers for submission-scoped resources."""

from typing import Any, Dict

from app.core.config import PROCTORING_SUSPENSION_THRESHOLD
from app.core.errors import VeritasError

PRIVILEGED_ROLES = {"faculty", "admin"}


def is_privileged(user: Dict[str, Any]) -> bool:
    return user.get("role") in PRIVILEGED_ROLES


def is_submission_suspended(submission: Dict[str, Any]) -> bool:
    """True once a submission has accrued enough proctoring violations."""
    count = int(submission.get("proctoring_violation_count", 0) or 0)
    return count >= PROCTORING_SUSPENSION_THRESHOLD


def ensure_not_suspended(submission: Dict[str, Any]) -> None:
    """Block further work on a submission suspended by repeated violations."""
    if is_submission_suspended(submission):
        raise VeritasError(
            "This submission has been suspended after repeated proctoring "
            "violations. Further work is blocked pending faculty review.",
            status_code=403,
            code="SUBMISSION_SUSPENDED",
        )


def ensure_submission_access(user: Dict[str, Any], submission: Dict[str, Any]) -> None:
    """Allow privileged users and the owning student; deny everyone else."""
    if is_privileged(user):
        return
    owner = str(submission.get("user_id") or "")
    if owner and owner == str(user["_id"]):
        return
    raise VeritasError(
        "You do not have access to this submission.",
        status_code=403,
        code="FORBIDDEN",
    )
