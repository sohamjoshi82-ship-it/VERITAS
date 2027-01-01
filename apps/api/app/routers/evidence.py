from datetime import datetime, timezone
from typing import Any, Dict
from fastapi import APIRouter, Depends
from app.core.config import (
    PROCTORING_FLAG_THRESHOLD,
    PROCTORING_MARK_PENALTY,
    PROCTORING_SUSPENSION_THRESHOLD,
)
from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.schemas.evidence import (
    CriterionEvidence,
    EvidenceReportResponse,
    EvidenceReviewRequest,
    FacultyDecision,
    MarkBreakdown,
    ProctoringEvent,
)
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY, ROLE_STUDENT
from app.services.evidence_service import (
    compute_provisional_mark,
    explain_provisional_mark,
    generate_evidence_report,
)
from app.utils.access import ensure_submission_access
from app.utils.oid import parse_object_id, serialize_doc

router = APIRouter(prefix="/evidence", tags=["evidence"])

ANY_ROLE = (ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)


def _clean_feedback(items: list[str]) -> list[str]:
    """Trim, drop blanks, cap length and count so feedback stays tidy."""
    cleaned: list[str] = []
    for raw in items:
        text = (raw or "").strip()
        if not text:
            continue
        cleaned.append(text[:500])
        if len(cleaned) >= 10:
            break
    return cleaned


async def _enrich_evidence(db, ev_doc: dict, sub: dict) -> EvidenceReportResponse:
    s = serialize_doc(ev_doc)
    assessment_title = None
    weight_by_name: Dict[str, float] = {}
    if sub.get("assessment_id"):
        a_doc = await db.assessments.find_one({"_id": parse_object_id(sub["assessment_id"])})
        if a_doc:
            assessment_title = a_doc.get("title")
            for c in a_doc.get("rubric_criteria", []) or []:
                weight = c.get("weight")
                if isinstance(weight, (int, float)) and weight > 0:
                    weight_by_name[c.get("name")] = float(weight)

    raw_events = sub.get("proctoring_events", []) or []
    violation_count = int(
        sub.get("proctoring_violation_count", len(raw_events)) or 0
    )
    proctoring_events: list[ProctoringEvent] = []
    for e in raw_events[-20:]:
        try:
            proctoring_events.append(ProctoringEvent(**e))
        except Exception:
            continue

    rubric_results = s.get("rubric_results", [])
    provisional_mark = compute_provisional_mark(
        rubric_results, weight_by_name, violation_count
    )
    mark_breakdown = MarkBreakdown(
        **explain_provisional_mark(rubric_results, weight_by_name, violation_count)
    )

    return EvidenceReportResponse(
        id=s["id"],
        submission_id=s["submission_id"],
        assessment_title=assessment_title,
        student_identifier=sub.get("student_identifier"),
        original_filename=sub.get("original_filename"),
        rubric_results=[CriterionEvidence(**r) for r in rubric_results],
        overall_summary=s.get("overall_summary", ""),
        faculty_decision=FacultyDecision(**s.get("faculty_decision", {})),
        llm_source=s.get("llm_source", "live"),
        proctoring_violation_count=violation_count,
        proctoring_flagged=violation_count >= PROCTORING_FLAG_THRESHOLD,
        proctoring_suspended=violation_count >= PROCTORING_SUSPENSION_THRESHOLD,
        proctoring_events=proctoring_events,
        provisional_mark=provisional_mark,
        proctoring_penalty=PROCTORING_MARK_PENALTY * max(0, violation_count),
        mark_breakdown=mark_breakdown,
        created_at=s["created_at"],
        updated_at=s["updated_at"],
    )


async def _generate_and_store(db, submission_id: str, sub: dict) -> dict:
    a_oid = parse_object_id(sub["assessment_id"], "assessment_id")
    assessment = await db.assessments.find_one({"_id": a_oid})
    if not assessment:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    viva = await db.viva_sessions.find_one({"submission_id": submission_id})
    task = await db.practical_tasks.find_one({"submission_id": submission_id})
    latest_run = None
    if task:
        latest_run = await db.runs.find_one(
            {"practical_task_id": str(task["_id"])}, sort=[("created_at", -1)]
        )

    generated, llm_source = await generate_evidence_report(
        source_code=sub["source_code"],
        ast_summary=sub.get("artifact_summary") or {},
        rubric_criteria=assessment.get("rubric_criteria", []),
        viva_session=viva,
        practical_task=task,
        latest_run=latest_run,
        demo_sample_key=sub.get("demo_sample_key"),
        cloud_consent=bool(sub.get("cloud_ai_consent", False)),
    )

    now = datetime.now(timezone.utc)
    doc = {
        "submission_id": submission_id,
        "rubric_results": generated["rubric_results"],
        "overall_summary": generated["overall_summary"],
        "faculty_decision": {
            "overall_decision": "pending",
            "reviewer_note": "",
            "strengths": [],
            "improvements": [],
            "reviewed_at": None,
        },
        "llm_source": llm_source,
        "created_at": now,
        "updated_at": now,
    }
    res = await db.evidence.insert_one(doc)
    return await db.evidence.find_one({"_id": res.inserted_id})


@router.get("/{submission_id}", response_model=EvidenceReportResponse)
async def get_evidence(
    submission_id: str, user: Dict[str, Any] = Depends(require_roles(*ANY_ROLE))
):
    db = get_database()
    sub_oid = parse_object_id(submission_id, "submission_id")
    sub = await db.submissions.find_one({"_id": sub_oid})
    if not sub:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, sub)

    ev = await db.evidence.find_one({"submission_id": submission_id})
    if not ev:
        ev = await _generate_and_store(db, submission_id, sub)

    return await _enrich_evidence(db, ev, sub)


@router.post("/{submission_id}/generate", response_model=EvidenceReportResponse)
async def regenerate_evidence(
    submission_id: str,
    user: Dict[str, Any] = Depends(require_roles(ROLE_FACULTY)),
):
    db = get_database()
    sub_oid = parse_object_id(submission_id, "submission_id")
    sub = await db.submissions.find_one({"_id": sub_oid})
    if not sub:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, sub)

    await db.evidence.delete_many({"submission_id": submission_id})
    ev = await _generate_and_store(db, submission_id, sub)
    return await _enrich_evidence(db, ev, sub)


@router.patch("/{submission_id}/review", response_model=EvidenceReportResponse)
async def review_evidence(
    submission_id: str,
    payload: EvidenceReviewRequest,
    user: Dict[str, Any] = Depends(require_roles(ROLE_FACULTY)),
):
    db = get_database()
    sub_oid = parse_object_id(submission_id, "submission_id")
    sub = await db.submissions.find_one({"_id": sub_oid})
    if not sub:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, sub)

    ev = await db.evidence.find_one({"submission_id": submission_id})
    if not ev:
        raise VeritasError("Evidence report not found.", status_code=404, code="NOT_FOUND")

    rubric_results = list(ev.get("rubric_results", []))
    overrides_map = {o.criterion_name: o for o in payload.criterion_overrides}
    for item in rubric_results:
        ov = overrides_map.get(item["criterion_name"])
        if ov:
            item["faculty_override_status"] = ov.override_status
            item["faculty_override_reason"] = ov.override_reason

    now = datetime.now(timezone.utc)
    faculty_decision = {
        "overall_decision": payload.overall_decision,
        "reviewer_note": payload.reviewer_note.strip(),
        "strengths": _clean_feedback(payload.strengths),
        "improvements": _clean_feedback(payload.improvements),
        "reviewed_at": now,
    }

    await db.evidence.update_one(
        {"_id": ev["_id"]},
        {
            "$set": {
                "rubric_results": rubric_results,
                "faculty_decision": faculty_decision,
                "updated_at": now,
            }
        },
    )
    updated = await db.evidence.find_one({"_id": ev["_id"]})
    return await _enrich_evidence(db, updated, sub)
