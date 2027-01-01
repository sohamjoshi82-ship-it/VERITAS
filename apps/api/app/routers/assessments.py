from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query, status

from app.core.database import get_database
from app.core.deps import get_current_user, require_roles
from app.core.errors import VeritasError
from app.schemas.assessment import (
    AssessmentCreate,
    AssessmentPreview,
    AssessmentResponse,
    AssessmentUpdate,
    AttemptStartResponse,
    AttemptSummary,
    PreviewQuestion,
    PreviewSample,
)
from app.services.attempt_service import (
    ATTEMPTS,
    attempt_to_summary,
    available_permitted_languages,
    normalize_assessment,
    visible_tests,
)
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY, ROLE_STUDENT
from app.utils.access import is_privileged
from app.utils.oid import parse_object_id, serialize_doc

router = APIRouter(prefix="/assessments", tags=["assessments"])

# Authoring assessments is a *faculty* responsibility. Administrators monitor the
# institution but must not create or edit course assignments, so these endpoints
# deliberately do NOT accept the admin role.
AUTHOR = (ROLE_FACULTY,)


def _decorate(serialized: Dict[str, Any]) -> Dict[str, Any]:
    """Normalise a stored assessment (incl. legacy ones) for API output."""
    out = normalize_assessment(serialized)
    out["total_marks"] = float(
        sum(float(q.get("marks") or 0) for q in (out.get("questions") or [])) or 100.0
    )
    return out


async def _to_response(db, doc: Dict[str, Any]) -> AssessmentResponse:
    serialized = _decorate(serialize_doc(doc))
    serialized["submission_count"] = await db.submissions.count_documents(
        {"assessment_id": serialized["id"]}
    )
    return AssessmentResponse(**serialized)


async def _to_responses(db, docs: List[Dict[str, Any]]) -> List[AssessmentResponse]:
    """Serialize many assessments with a single grouped submission count.

    Avoids one ``count_documents`` round-trip per assessment so the faculty
    overview stays fast as the number of assessments grows.
    """
    if not docs:
        return []
    ids = [str(d["_id"]) for d in docs]
    counts: Dict[str, int] = {}
    pipeline = [
        {"$match": {"assessment_id": {"$in": ids}}},
        {"$group": {"_id": "$assessment_id", "n": {"$sum": 1}}},
    ]
    async for row in db.submissions.aggregate(pipeline):
        counts[row["_id"]] = row["n"]
    items: List[AssessmentResponse] = []
    for doc in docs:
        serialized = _decorate(serialize_doc(doc))
        serialized["submission_count"] = counts.get(serialized["id"], 0)
        items.append(AssessmentResponse(**serialized))
    return items


def _faculty_scope_query(user: Dict[str, Any], scope: str | None) -> Dict[str, Any]:
    """Which assessments a reviewer can see.

    - Students never reach here (they use the published-only filter).
    - Admins see everything.
    - Faculty see assessments they own plus unassigned ones (``created_by``
      absent) so institution-wide/legacy content is never hidden, unless they
      explicitly request the full institution view with ``scope=all``.
    """
    if user.get("role") == ROLE_ADMIN or scope == "all":
        return {}
    return {"$or": [{"created_by": str(user["_id"])}, {"created_by": None}]}


@router.post(
    "",
    response_model=AssessmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_assessment(
    payload: AssessmentCreate,
    user: Dict[str, Any] = Depends(require_roles(*AUTHOR)),
):
    db = get_database()
    doc = payload.model_dump()
    doc["created_by"] = str(user["_id"])
    doc["created_by_name"] = user.get("name")
    doc["created_at"] = datetime.now(timezone.utc)
    result = await db.assessments.insert_one(doc)
    created = await db.assessments.find_one({"_id": result.inserted_id})
    return await _to_response(db, created)


@router.get("", response_model=List[AssessmentResponse])
async def list_assessments(
    user: Dict[str, Any] = Depends(get_current_user),
    scope: Optional[str] = Query(default=None, description="Faculty: 'all' for the institution-wide view."),
):
    db = get_database()
    # Students only ever see published assessments; drafts stay faculty-only.
    if not is_privileged(user):
        query: Dict[str, Any] = {"status": "published"}
    else:
        query = _faculty_scope_query(user, scope)
    cursor = db.assessments.find(query).sort("created_at", -1)
    docs = [doc async for doc in cursor]
    return await _to_responses(db, docs)


@router.get("/{assessment_id}", response_model=AssessmentResponse)
async def get_assessment(
    assessment_id: str, user: Dict[str, Any] = Depends(get_current_user)
):
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    doc = await db.assessments.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    if not is_privileged(user) and doc.get("status") != "published":
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    return await _to_response(db, doc)


@router.patch("/{assessment_id}", response_model=AssessmentResponse)
async def update_assessment(
    assessment_id: str,
    payload: AssessmentUpdate,
    _: Dict[str, Any] = Depends(require_roles(*AUTHOR)),
):
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    existing = await db.assessments.find_one({"_id": oid})
    if not existing:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items()}
    if updates:
        updates["updated_at"] = datetime.now(timezone.utc)
        await db.assessments.update_one({"_id": oid}, {"$set": updates})
    updated = await db.assessments.find_one({"_id": oid})
    return await _to_response(db, updated)


@router.post(
    "/{assessment_id}/duplicate",
    response_model=AssessmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def duplicate_assessment(
    assessment_id: str, user: Dict[str, Any] = Depends(require_roles(*AUTHOR))
):
    """Clone an assessment (rubric, requirements, deadline) as a fresh draft.

    Submissions, viva sessions and evidence are intentionally not copied so the
    clone starts clean; the title is suffixed with "(Copy)" and the status reset
    to ``draft`` so students cannot see it until faculty publish it.
    """
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    existing = await db.assessments.find_one({"_id": oid})
    if not existing:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    base_title = existing.get("title", "Assessment")
    clone_title = f"{base_title} (Copy)"[:200]
    clone = {
        "title": clone_title,
        "description": existing.get("description", ""),
        "programming_language": existing.get("programming_language", "python"),
        "assessment_type": existing.get("assessment_type", "programming"),
        "instructions": existing.get("instructions", ""),
        "allowed_languages": existing.get("allowed_languages", ["python"]),
        "duration_minutes": existing.get("duration_minutes"),
        "questions": existing.get("questions", []),
        "requirements": existing.get("requirements", ""),
        "rubric_criteria": existing.get("rubric_criteria", []),
        "deadline": existing.get("deadline"),
        "status": "draft",
        "created_by": str(user["_id"]),
        "created_by_name": user.get("name"),
        "created_at": datetime.now(timezone.utc),
    }
    result = await db.assessments.insert_one(clone)
    created = await db.assessments.find_one({"_id": result.inserted_id})
    return await _to_response(db, created)


@router.delete("/{assessment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_assessment(
    assessment_id: str, _: Dict[str, Any] = Depends(require_roles(*AUTHOR))
):
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    existing = await db.assessments.find_one({"_id": oid})
    if not existing:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    # Cascade delete related workflow records so no orphan data remains.
    sub_ids: List[str] = [
        str(d["_id"])
        async for d in db.submissions.find({"assessment_id": assessment_id}, {"_id": 1})
    ]
    for sid in sub_ids:
        await db.viva_sessions.delete_many({"submission_id": sid})
        await db.questions.delete_many({"submission_id": sid})
        await db.evidence.delete_many({"submission_id": sid})
        task_ids = [
            str(t["_id"])
            async for t in db.practical_tasks.find({"submission_id": sid}, {"_id": 1})
        ]
        for tid in task_ids:
            await db.runs.delete_many({"practical_task_id": tid})
        await db.practical_tasks.delete_many({"submission_id": sid})
    await db.submissions.delete_many({"assessment_id": assessment_id})
    await db[ATTEMPTS].delete_many({"assessment_id": assessment_id})
    await db.assessments.delete_one({"_id": oid})
    return None


# ---------------------------------------------------------------------------
# Student-facing preview and attempt lifecycle
# ---------------------------------------------------------------------------


def _build_preview_questions(assessment: Dict[str, Any]) -> List[PreviewQuestion]:
    """Student-safe question view: no hidden tests, no answer keys."""
    questions: List[PreviewQuestion] = []
    for q in assessment.get("questions") or []:
        qtype = q.get("submission_type") or "code"
        cfg = q.get("sql") or {}
        permitted = available_permitted_languages(assessment, q) if qtype == "code" else []
        all_tests = q.get("test_cases") or []
        questions.append(
            PreviewQuestion(
                id=str(q.get("id")),
                title=q.get("title") or "Question",
                statement=q.get("statement") or "",
                submission_type=qtype,
                marks=float(q.get("marks") or 0),
                allowed_languages=permitted,
                input_format=q.get("input_format") or "",
                output_format=q.get("output_format") or "",
                constraints=q.get("constraints") or "",
                samples=[
                    PreviewSample(
                        input=s.get("input") or "",
                        output=s.get("output") or "",
                        explanation=s.get("explanation") or "",
                    )
                    for s in (q.get("samples") or [])
                ],
                visible_tests=[
                    {
                        "name": t.get("name") or "sample",
                        "stdin": t.get("stdin") or "",
                        "expected_stdout": t.get("expected_stdout") or "",
                    }
                    for t in visible_tests(q)
                ],
                hidden_test_count=len([t for t in all_tests if t.get("hidden")]),
                sql_tables=cfg.get("tables") or [],
                sql_schema=cfg.get("schema_sql") or "",
                sql_sample_data=cfg.get("sample_data_sql") or "",
            )
        )
    return questions


async def _active_attempt(db, assessment_id: str, user: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    return await db[ATTEMPTS].find_one(
        {"assessment_id": assessment_id, "user_id": str(user["_id"]), "status": "active"}
    )


@router.get("/{assessment_id}/preview", response_model=AssessmentPreview)
async def preview_assessment(
    assessment_id: str, user: Dict[str, Any] = Depends(get_current_user)
):
    """Complete question preview.

    Strictly read-only: opening this page neither starts the timer nor creates
    or consumes an assessment attempt. The timer only starts when the student
    explicitly calls ``POST /assessments/{id}/attempts``.
    """
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    doc = await db.assessments.find_one({"_id": oid})
    if not doc or (not is_privileged(user) and doc.get("status") != "published"):
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    assessment = normalize_assessment(serialize_doc(doc))
    active = await _active_attempt(db, assessment_id, user)
    submitted_count = await db[ATTEMPTS].count_documents(
        {"assessment_id": assessment_id, "user_id": str(user["_id"]), "status": "submitted"}
    )
    total_marks = float(
        sum(float(q.get("marks") or 0) for q in (assessment.get("questions") or [])) or 100.0
    )
    return AssessmentPreview(
        id=assessment_id,
        title=assessment.get("title") or "",
        description=assessment.get("description") or "",
        instructions=assessment.get("instructions") or "",
        requirements=assessment.get("requirements") or "",
        assessment_type=assessment.get("assessment_type") or "programming",
        status=assessment.get("status") or "published",
        deadline=assessment.get("deadline"),
        duration_minutes=assessment.get("duration_minutes"),
        rubric_criteria=assessment.get("rubric_criteria") or [],
        total_marks=total_marks,
        allowed_languages=assessment.get("allowed_languages") or [],
        questions=_build_preview_questions(assessment),
        submission_count=await db.submissions.count_documents({"assessment_id": assessment_id}),
        active_attempt=attempt_to_summary(active, include_answers=False) if active else None,
        submitted_attempt_count=submitted_count,
        generated_at=datetime.now(timezone.utc),
    )


@router.get("/{assessment_id}/attempts/active", response_model=Optional[AttemptSummary])
async def get_active_attempt(
    assessment_id: str, user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT))
):
    """Report the caller's open attempt (if any) without creating one."""
    db = get_database()
    attempt = await _active_attempt(db, assessment_id, user)
    return attempt_to_summary(attempt) if attempt else None


@router.post(
    "/{assessment_id}/attempts",
    response_model=AttemptStartResponse,
    status_code=status.HTTP_201_CREATED,
)
async def start_attempt(
    assessment_id: str, user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT))
):
    """Explicitly start (or resume) the timed attempt.

    This is the *only* endpoint that creates an attempt and starts the timer;
    faculty-configured ``duration_minutes`` decides the deadline. An existing
    open attempt is resumed rather than replaced so a student cannot reset the
    clock by reopening the page.
    """
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    doc = await db.assessments.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    if doc.get("status") != "published":
        raise VeritasError(
            "This assessment is not open.",
            status_code=403,
            code="ASSESSMENT_NOT_PUBLISHED",
        )
    deadline = doc.get("deadline")
    now = datetime.now(timezone.utc)
    if deadline is not None:
        if deadline.tzinfo is None:
            deadline = deadline.replace(tzinfo=timezone.utc)
        if deadline < now:
            raise VeritasError(
                "The deadline for this assessment has passed.",
                status_code=400,
                code="DEADLINE_PASSED",
            )

    existing = await _active_attempt(db, assessment_id, user)
    if existing:
        return AttemptStartResponse(
            attempt=attempt_to_summary(existing, now),
            server_time=now,
            resumed=True,
        )

    assessment = normalize_assessment(doc)
    duration = assessment.get("duration_minutes")
    expires_at = now + timedelta(minutes=int(duration)) if duration else None
    identifier = user.get("name") or user.get("email") or str(user["_id"])
    attempt_doc = {
        "assessment_id": assessment_id,
        "user_id": str(user["_id"]),
        "student_identifier": identifier,
        "student_name": user.get("name"),
        "student_email": user.get("email"),
        "status": "active",
        "started_at": now,
        "expires_at": expires_at,
        "submitted_at": None,
        "submission_id": None,
        "created_at": now,
        "updated_at": now,
        "proctoring_violation_count": 0,
        "proctoring_events": [],
        "question_answers": [
            {
                "question_id": str(q.get("id")),
                # Seed the first permitted *available* language; the editor
                # fills in the starter template until the student types.
                "language": (
                    (available_permitted_languages(assessment, q) or [None])[0]
                    if (q.get("submission_type") or "code") == "code"
                    else None
                ),
                "code": None,
                "query": None,
                "text_answer": None,
                "updated_at": None,
            }
            for q in (assessment.get("questions") or [])
        ],
    }
    result = await db[ATTEMPTS].insert_one(attempt_doc)
    created = await db[ATTEMPTS].find_one({"_id": result.inserted_id})
    return AttemptStartResponse(
        attempt=attempt_to_summary(created, now),
        server_time=now,
        resumed=False,
    )
