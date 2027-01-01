from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile, status

from app.core.config import PROCTORING_FLAG_THRESHOLD, PROCTORING_SUSPENSION_THRESHOLD
from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.schemas.analysis import AnalysisResponse, ASTSummary
from app.schemas.intelligence import SubmissionTimeline, TimelineEvent
from app.schemas.submission import (
    ProctoringEventInput,
    ProctoringStatusResponse,
    SubmissionResponse,
)
from app.services.analysis_service import run_submission_analysis
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY, ROLE_STUDENT
from app.services.intelligence_service import build_evidence_timeline
from app.utils.access import ensure_submission_access, is_privileged
from app.utils.oid import parse_object_id, serialize_doc

router = APIRouter(prefix="/submissions", tags=["submissions"])

MAX_FILE_BYTES = 100 * 1024  # 100 KB


def _proctoring_count(doc: dict) -> int:
    return int(doc.get("proctoring_violation_count", 0) or 0)


async def _enrich_submissions(db, docs: List[dict]) -> List[SubmissionResponse]:
    """Serialize a batch of submissions with a bounded number of DB round-trips.

    Viva sessions, practical tasks, latest runs, evidence and assessment titles
    are fetched in bulk via ``$in`` queries instead of one query per submission,
    which keeps the faculty queue responsive as submissions accumulate.
    """
    if not docs:
        return []

    ids = [str(d["_id"]) for d in docs]

    assessment_ids = sorted({str(d["assessment_id"]) for d in docs if d.get("assessment_id")})
    titles: Dict[str, str] = {}
    if assessment_ids:
        oids = []
        for aid in assessment_ids:
            try:
                oids.append(parse_object_id(aid))
            except Exception:
                continue
        if oids:
            async for a_doc in db.assessments.find({"_id": {"$in": oids}}, {"title": 1}):
                titles[str(a_doc["_id"])] = a_doc.get("title")

    viva_by_sub: Dict[str, dict] = {}
    async for v in db.viva_sessions.find({"submission_id": {"$in": ids}}):
        viva_by_sub[v["submission_id"]] = v

    task_by_sub: Dict[str, dict] = {}
    async for t in db.practical_tasks.find({"submission_id": {"$in": ids}}):
        task_by_sub[t["submission_id"]] = t

    latest_run_by_task: Dict[str, dict] = {}
    task_ids = [str(t["_id"]) for t in task_by_sub.values()]
    if task_ids:
        async for run in db.runs.find({"practical_task_id": {"$in": task_ids}}).sort(
            "created_at", -1
        ):
            latest_run_by_task.setdefault(run.get("practical_task_id"), run)

    evidence_by_sub: Dict[str, dict] = {}
    async for e in db.evidence.find({"submission_id": {"$in": ids}}):
        evidence_by_sub[e["submission_id"]] = e

    results: List[SubmissionResponse] = []
    for doc in docs:
        s = serialize_doc(doc)
        sub_id = s["id"]

        if s.get("assessment_id"):
            s["assessment_title"] = titles.get(str(s["assessment_id"]))

        viva = viva_by_sub.get(sub_id)
        s["viva_status"] = viva.get("session_status") if viva else "not_started"

        task = task_by_sub.get(sub_id)
        if task:
            latest_run = latest_run_by_task.get(str(task["_id"]))
            if latest_run:
                s["practical_status"] = "passed" if latest_run.get("passed") else "attempted"
                s["practical_latest_run_at"] = latest_run.get("created_at")
            else:
                s["practical_status"] = "generated"
        else:
            s["practical_status"] = "not_started"

        ev = evidence_by_sub.get(sub_id)
        if ev:
            s["evidence_status"] = ev.get("faculty_decision", {}).get("overall_decision", "pending")
            s["evidence_created_at"] = ev.get("created_at")
            s["evidence_updated_at"] = ev.get("updated_at")
            s["evidence_reviewed_at"] = (ev.get("faculty_decision") or {}).get("reviewed_at")
        else:
            s["evidence_status"] = "not_generated"

        count = _proctoring_count(doc)
        s["proctoring_violation_count"] = count
        s["proctoring_flagged"] = count >= PROCTORING_FLAG_THRESHOLD
        s["proctoring_suspended"] = count >= PROCTORING_SUSPENSION_THRESHOLD
        events = doc.get("proctoring_events") or []
        if count >= PROCTORING_FLAG_THRESHOLD and len(events) >= PROCTORING_FLAG_THRESHOLD:
            s["proctoring_flagged_at"] = events[PROCTORING_FLAG_THRESHOLD - 1].get("occurred_at")
        if count >= PROCTORING_SUSPENSION_THRESHOLD and len(events) >= PROCTORING_SUSPENSION_THRESHOLD:
            s["proctoring_suspended_at"] = events[PROCTORING_SUSPENSION_THRESHOLD - 1].get("occurred_at")

        results.append(SubmissionResponse(**s))
    return results


async def _enrich_submission(db, doc: dict) -> SubmissionResponse:
    return (await _enrich_submissions(db, [doc]))[0]


@router.post("", response_model=SubmissionResponse, status_code=status.HTTP_201_CREATED)
async def create_submission(
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT)),
    assessment_id: str = Form(...),
    student_identifier: Optional[str] = Form(default=None),
    explanation: str = Form(..., min_length=10, max_length=5000),
    cloud_ai_consent: bool = Form(default=False),
    proctoring_violation_count: int = Form(default=0),
    file: UploadFile = File(...),
):
    db = get_database()
    a_oid = parse_object_id(assessment_id, "assessment_id")
    assessment = await db.assessments.find_one({"_id": a_oid})
    if not assessment:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    if assessment.get("status") != "published":
        raise VeritasError(
            "This assessment is not open for submissions.",
            status_code=403,
            code="ASSESSMENT_NOT_PUBLISHED",
        )

    filename = file.filename or ""
    if not filename.lower().endswith(".py"):
        raise VeritasError(
            "Only Python (.py) files are accepted.",
            status_code=400,
            code="INVALID_FILE_TYPE",
        )
    if assessment.get("deadline"):
        deadline = assessment["deadline"]
        if deadline.tzinfo is None:
            deadline = deadline.replace(tzinfo=timezone.utc)
        if deadline < datetime.now(timezone.utc):
            raise VeritasError(
                "The deadline for this assessment has passed.",
                status_code=400,
                code="DEADLINE_PASSED",
            )

    raw_bytes = await file.read()
    if len(raw_bytes) == 0:
        raise VeritasError(
            "Uploaded Python file is empty.", status_code=400, code="EMPTY_FILE"
        )
    if len(raw_bytes) > MAX_FILE_BYTES:
        raise VeritasError(
            f"File exceeds maximum allowed size of {MAX_FILE_BYTES // 1024} KB.",
            status_code=413,
            code="FILE_TOO_LARGE",
        )

    try:
        source_code = raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        raise VeritasError(
            "File must be valid UTF-8 encoded Python source code.",
            status_code=400,
            code="INVALID_ENCODING",
        )

    identifier = (student_identifier or "").strip() or user.get("name") or user.get("email")
    doc = {
        "assessment_id": assessment_id,
        "user_id": str(user["_id"]),
        "student_identifier": identifier,
        "student_name": user.get("name"),
        "student_email": user.get("email"),
        "original_filename": filename,
        "source_code": source_code,
        "explanation": explanation.strip(),
        "cloud_ai_consent": bool(cloud_ai_consent),
        "cloud_ai_consent_at": datetime.now(timezone.utc) if cloud_ai_consent else None,
        "cloud_ai_consent_version": "hosted-ai-v1" if cloud_ai_consent else None,
        "artifact_summary": None,
        "identified_concepts": [],
        "ai_summary": None,
        "submitted_at": datetime.now(timezone.utc),
        "analysis_status": "pending",
        "is_demo_sample": False,
        "demo_sample_key": None,
        "proctoring_violation_count": max(0, proctoring_violation_count),
        "proctoring_events": [],
    }
    res = await db.submissions.insert_one(doc)
    created = await db.submissions.find_one({"_id": res.inserted_id})
    return await _enrich_submission(db, created)


async def _faculty_visible_assessment_ids(db, user: Dict[str, Any]) -> List[str]:
    """Assessment ids a faculty reviewer may see in their queue.

    Mirrors ``assessments._faculty_scope_query``: owned assessments plus
    unassigned ones (``created_by`` absent). Admins are handled separately and
    see everything.
    """
    cursor = db.assessments.find(
        {"$or": [{"created_by": str(user["_id"])}, {"created_by": None}]},
        {"_id": 1},
    )
    return [str(d["_id"]) async for d in cursor]


@router.get("", response_model=List[SubmissionResponse])
async def list_submissions(
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
    assessment_id: Optional[str] = Query(default=None),
    student_identifier: Optional[str] = Query(default=None),
    scope: Optional[str] = Query(default=None, description="Faculty: 'all' for the institution-wide view."),
):
    db = get_database()
    query: dict = {}
    if is_privileged(user):
        # Faculty default to their own review scope; admins (and an explicit
        # `scope=all`) see every submission in the institution.
        visible_ids: Optional[List[str]] = None
        if user.get("role") != ROLE_ADMIN and scope != "all":
            visible_ids = await _faculty_visible_assessment_ids(db, user)
        if assessment_id:
            allowed = visible_ids is None or assessment_id in visible_ids
            query["assessment_id"] = assessment_id if allowed else {"$in": []}
        elif visible_ids is not None:
            query["assessment_id"] = {"$in": visible_ids}
        if student_identifier:
            query["student_identifier"] = student_identifier
    else:
        if assessment_id:
            query["assessment_id"] = assessment_id
        query["user_id"] = str(user["_id"])

    cursor = db.submissions.find(query).sort("submitted_at", -1)
    docs = [doc async for doc in cursor]
    return await _enrich_submissions(db, docs)


async def _load_submission(db, submission_id: str) -> dict:
    oid = parse_object_id(submission_id, "submission_id")
    doc = await db.submissions.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    return doc


@router.get("/{submission_id}", response_model=SubmissionResponse)
async def get_submission(
    submission_id: str,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
):
    db = get_database()
    doc = await _load_submission(db, submission_id)
    ensure_submission_access(user, doc)
    return await _enrich_submission(db, doc)


@router.get("/{submission_id}/timeline", response_model=SubmissionTimeline)
async def get_submission_timeline(
    submission_id: str,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
):
    """Chronological verification timeline for a submission, from real evidence.

    Aggregates the stored timestamps of submission, analysis, viva, sandbox runs,
    evidence report, faculty review and proctoring events. Purely read-only.
    """
    db = get_database()
    doc = await _load_submission(db, submission_id)
    ensure_submission_access(user, doc)

    assessment_title = None
    if doc.get("assessment_id"):
        try:
            a_doc = await db.assessments.find_one(
                {"_id": parse_object_id(doc["assessment_id"])}
            )
            if a_doc:
                assessment_title = a_doc.get("title")
        except Exception:
            pass

    events = await build_evidence_timeline(db, doc)
    return SubmissionTimeline(
        submission_id=submission_id,
        student_identifier=doc.get("student_identifier"),
        assessment_title=assessment_title,
        events=[TimelineEvent(**e) for e in events],
        generated_at=datetime.now(timezone.utc),
    )


@router.post("/{submission_id}/analyze", response_model=AnalysisResponse)
async def analyze_submission(
    submission_id: str,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
):
    db = get_database()
    oid = parse_object_id(submission_id, "submission_id")
    doc = await db.submissions.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, doc)

    result = await run_submission_analysis(
        source_code=doc["source_code"],
        explanation=doc["explanation"],
        demo_sample_key=doc.get("demo_sample_key"),
        cloud_consent=bool(doc.get("cloud_ai_consent", False)),
    )

    await db.submissions.update_one(
        {"_id": oid},
        {
            "$set": {
                "analysis_status": result["analysis_status"],
                "artifact_summary": result["artifact_summary"],
                "identified_concepts": result["identified_concepts"],
                "ai_summary": result["ai_summary"],
                "analyzed_at": datetime.now(timezone.utc),
            }
        },
    )

    return AnalysisResponse(
        submission_id=submission_id,
        analysis_status=result["analysis_status"],
        ast_summary=ASTSummary(**result["artifact_summary"]),
        ai_summary=result["ai_summary"],
        identified_concepts=result["identified_concepts"],
        llm_source=result["llm_source"],
    )


@router.post("/{submission_id}/proctoring", response_model=ProctoringStatusResponse)
async def record_proctoring_event(
    submission_id: str,
    payload: ProctoringEventInput,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
):
    """Record a focus/tab-switch violation for an active student session.

    The browser cannot truly block tab/window switching, so VERITAS records each
    violation (with a server-side timestamp) and flags the submission for faculty
    review once the count crosses ``PROCTORING_FLAG_THRESHOLD``.
    """
    db = get_database()
    doc = await _load_submission(db, submission_id)
    ensure_submission_access(user, doc)

    event = {
        "event_type": payload.event_type,
        "context": payload.context,
        "detail": payload.detail,
        "occurred_at": datetime.now(timezone.utc),
    }
    await db.submissions.update_one(
        {"_id": doc["_id"]},
        {
            "$push": {"proctoring_events": event},
            "$inc": {"proctoring_violation_count": 1},
        },
    )
    updated = await db.submissions.find_one({"_id": doc["_id"]})
    count = _proctoring_count(updated or {})
    return ProctoringStatusResponse(
        violation_count=count,
        flagged=count >= PROCTORING_FLAG_THRESHOLD,
        suspended=count >= PROCTORING_SUSPENSION_THRESHOLD,
    )
