"""Attempt-scoped endpoints: resume, autosave and final submission.

Submission grading is performed by real sandbox execution (see
``app.services.attempt_service``). Auto-awarded marks are always provisional —
final marks remain a faculty decision through the existing evidence workflow.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, status

from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.schemas.assessment import (
    AttemptAnswerUpdate,
    AttemptSubmitRequest,
    AttemptSubmitResponse,
    AttemptSummary,
    QuestionResult,
)
from app.services.attempt_service import (
    ATTEMPTS,
    answer_map,
    attempt_is_expired,
    attempt_to_summary,
    find_question,
    grade_attempt,
    normalize_assessment,
    primary_answer,
    question_permitted_languages,
)
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY, ROLE_STUDENT
from app.utils.access import is_privileged
from app.utils.oid import parse_object_id

router = APIRouter(prefix="/attempts", tags=["attempts"])

ACCESS = (ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def _load_attempt(db, attempt_id: str, user: Dict[str, Any]) -> Dict[str, Any]:
    oid = parse_object_id(attempt_id, "attempt_id")
    doc = await db[ATTEMPTS].find_one({"_id": oid})
    if not doc:
        raise VeritasError("Attempt not found.", status_code=404, code="NOT_FOUND")
    if not is_privileged(user) and str(doc.get("user_id")) != str(user["_id"]):
        raise VeritasError(
            "You do not have access to this attempt.", status_code=403, code="FORBIDDEN"
        )
    return doc


async def _load_assessment(db, attempt: Dict[str, Any]) -> Dict[str, Any]:
    a_oid = parse_object_id(str(attempt.get("assessment_id")), "assessment_id")
    doc = await db.assessments.find_one({"_id": a_oid})
    if not doc:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    return doc


@router.get("/{attempt_id}", response_model=AttemptSummary)
async def get_attempt(
    attempt_id: str, user: Dict[str, Any] = Depends(require_roles(*ACCESS))
):
    db = get_database()
    doc = await _load_attempt(db, attempt_id, user)
    return attempt_to_summary(doc)


@router.patch("/{attempt_id}/answers/{question_id}", response_model=AttemptSummary)
async def save_answer(
    attempt_id: str,
    question_id: str,
    payload: AttemptAnswerUpdate,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT)),
):
    """Autosave a single question's working answer.

    Autosave is refused once the attempt is closed or the timer has run out, so
    the configured duration cannot be bypassed by editing after the deadline.
    A final ``submit`` is still accepted after expiry (it persists the work that
    was already saved in time).
    """
    db = get_database()
    attempt = await _load_attempt(db, attempt_id, user)
    if attempt.get("status") != "active":
        raise VeritasError(
            "This attempt is no longer open.", status_code=409, code="ATTEMPT_NOT_ACTIVE"
        )
    if attempt_is_expired(attempt):
        raise VeritasError(
            "Time is up for this attempt. Submit your work to finish.",
            status_code=409,
            code="ATTEMPT_EXPIRED",
        )

    assessment_doc = await _load_assessment(db, attempt)
    assessment = normalize_assessment(assessment_doc)
    question = find_question(assessment, question_id)

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise VeritasError("No changes supplied.", status_code=400, code="EMPTY_UPDATE")

    if "language" in updates and updates["language"] is not None:
        permitted = question_permitted_languages(assessment, question)
        if updates["language"] not in permitted:
            raise VeritasError(
                f"Language '{updates['language']}' is not permitted for this question.",
                status_code=403,
                code="LANGUAGE_NOT_PERMITTED",
            )

    answers: List[Dict[str, Any]] = list(attempt.get("question_answers") or [])
    target = next((a for a in answers if str(a.get("question_id")) == str(question_id)), None)
    updates["updated_at"] = _now()
    if target is None:
        target = {"question_id": str(question_id)}
        answers.append(target)
    target.update(updates)

    await db[ATTEMPTS].update_one(
        {"_id": attempt["_id"]},
        {"$set": {"question_answers": answers, "updated_at": _now()}},
    )
    updated = await db[ATTEMPTS].find_one({"_id": attempt["_id"]})
    return attempt_to_summary(updated)


@router.post("/{attempt_id}/submit", response_model=AttemptSubmitResponse)
async def submit_attempt(
    attempt_id: str,
    payload: AttemptSubmitRequest,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT)),
):
    """Grade the attempt with real execution and hand it to the review workflow."""
    db = get_database()
    attempt = await _load_attempt(db, attempt_id, user)
    if attempt.get("status") != "active":
        raise VeritasError(
            "This attempt has already been submitted.",
            status_code=409,
            code="ATTEMPT_ALREADY_SUBMITTED",
        )

    assessment_doc = await _load_assessment(db, attempt)
    assessment = normalize_assessment(assessment_doc)
    answers = answer_map(attempt)

    graded = await grade_attempt(assessment, answers)
    results = [QuestionResult(**r) for r in graded]
    total_available = sum(r.marks_available for r in results)
    total_awarded = sum(r.marks_awarded or 0.0 for r in results)

    source_code, language, extension = primary_answer(assessment, answers)
    explanation = (payload.explanation or "").strip()
    if len(explanation) < 10:
        explanation = (
            "Submitted through the VERITAS assessment workspace. "
            f"Questions answered: {len(results)}."
        )

    now = _now()
    identifier = attempt.get("student_identifier") or user.get("name") or user.get("email")
    proctoring_events = list(attempt.get("proctoring_events") or [])
    submission_doc = {
        "assessment_id": str(attempt.get("assessment_id")),
        "user_id": str(attempt.get("user_id")),
        "student_identifier": identifier,
        "student_name": attempt.get("student_name") or user.get("name"),
        "student_email": attempt.get("student_email") or user.get("email"),
        "original_filename": f"attempt_{attempt_id[:8]}{extension}",
        "source_code": source_code,
        "explanation": explanation,
        "cloud_ai_consent": bool(payload.cloud_ai_consent),
        "cloud_ai_consent_at": now if payload.cloud_ai_consent else None,
        "cloud_ai_consent_version": "hosted-ai-v1" if payload.cloud_ai_consent else None,
        "artifact_summary": None,
        "identified_concepts": [],
        "ai_summary": None,
        "submitted_at": now,
        "analysis_status": "pending",
        "is_demo_sample": False,
        "demo_sample_key": None,
        "proctoring_violation_count": max(
            int(payload.proctoring_violation_count), len(proctoring_events)
        ),
        "proctoring_events": proctoring_events,
        # Multi-language / SQL bookkeeping.
        "language": language,
        "assessment_type": assessment.get("assessment_type") or "programming",
        "attempt_id": attempt_id,
        "question_submissions": [
            {
                "question_id": str(q.get("id")),
                "title": q.get("title"),
                "submission_type": q.get("submission_type") or "code",
                "language": (answers.get(str(q.get("id"))) or {}).get("language"),
                "code": (answers.get(str(q.get("id"))) or {}).get("code"),
                "query": (answers.get(str(q.get("id"))) or {}).get("query"),
                "text_answer": (answers.get(str(q.get("id"))) or {}).get("text_answer"),
                "marks_available": float(q.get("marks") or 0),
            }
            for q in (assessment.get("questions") or [])
        ],
        "execution_results": [r.model_dump() for r in results],
    }
    inserted = await db.submissions.insert_one(submission_doc)

    await db[ATTEMPTS].update_one(
        {"_id": attempt["_id"]},
        {
            "$set": {
                "status": "submitted",
                "submitted_at": now,
                "updated_at": now,
                "submission_id": str(inserted.inserted_id),
                "execution_results": [r.model_dump() for r in results],
                "total_marks_available": total_available,
                "total_marks_awarded": total_awarded,
            }
        },
    )

    return AttemptSubmitResponse(
        attempt_id=attempt_id,
        submission_id=str(inserted.inserted_id),
        status="submitted",
        submitted_at=now,
        results=results,
        total_marks_available=total_available,
        total_marks_awarded=total_awarded,
        provisional_note=(
            "Auto-graded marks are provisional and derived from real sandbox "
            "execution against the faculty-configured test cases. Final marks "
            "require faculty verification through the evidence review workflow."
        ),
    )


@router.get("/{attempt_id}/submission", status_code=status.HTTP_200_OK)
async def get_attempt_submission(
    attempt_id: str, user: Dict[str, Any] = Depends(require_roles(*ACCESS))
) -> Dict[str, Any]:
    """Lightweight pointer to the submission produced by a submitted attempt."""
    db = get_database()
    doc = await _load_attempt(db, attempt_id, user)
    return {
        "attempt_id": attempt_id,
        "submission_id": doc.get("submission_id"),
        "status": doc.get("status"),
        "total_marks_available": doc.get("total_marks_available"),
        "total_marks_awarded": doc.get("total_marks_awarded"),
        "execution_results": doc.get("execution_results") or [],
    }
