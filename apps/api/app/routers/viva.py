import hashlib
from datetime import datetime, timezone
from typing import Any, Dict
from fastapi import APIRouter, Depends, HTTPException, status
from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.schemas.viva import (
    VivaAnswerEntry,
    VivaAnswerRequest,
    VivaAnswerResponse,
    VivaFollowupEntry,
    VivaQuestion,
    VivaSessionResponse,
)
from app.services.analysis_service import run_submission_analysis
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY, ROLE_STUDENT
from app.services.llm_service import llm
from app.services.viva_service import evaluate_viva_answer, generate_grounded_questions
from app.utils.access import ensure_not_suspended, ensure_submission_access
from app.utils.oid import parse_object_id, serialize_doc

router = APIRouter(prefix="/viva", tags=["viva"])

ANY_ROLE = (ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)


def _source_hash(source_code: str) -> str:
    return hashlib.sha256(source_code.encode("utf-8")).hexdigest()


def _build_session_response(session_doc: dict) -> VivaSessionResponse:
    s = serialize_doc(session_doc)
    followups = [VivaFollowupEntry(**f) for f in s.get("followups", [])]
    pending = next((f for f in followups if not f.answered), None)
    return VivaSessionResponse(
        id=s["id"],
        submission_id=s["submission_id"],
        questions=[VivaQuestion(**q) for q in s.get("questions", [])],
        answers=[VivaAnswerEntry(**a) for a in s.get("answers", [])],
        followups=followups,
        current_question_index=s.get("current_question_index", 0),
        pending_followup=pending,
        session_status=s.get("session_status", "in_progress"),
        llm_source=s.get("llm_source", "rule_based"),
        generation_metadata=s.get("generation_metadata"),
        created_at=s["created_at"],
    )


@router.get("/{submission_id}", response_model=VivaSessionResponse)
async def get_viva_session(
    submission_id: str,
    user: Dict[str, Any] = Depends(require_roles(*ANY_ROLE)),
):
    db = get_database()
    sub_oid = parse_object_id(submission_id, "submission_id")
    sub = await db.submissions.find_one({"_id": sub_oid})
    if not sub:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, sub)
    session = await db.viva_sessions.find_one({"submission_id": submission_id})
    if not session:
        raise VeritasError("Viva session not found.", status_code=404, code="NOT_FOUND")
    return _build_session_response(session)


@router.post("/{submission_id}/start", response_model=VivaSessionResponse)
async def start_viva(
    submission_id: str,
    user: Dict[str, Any] = Depends(require_roles(*ANY_ROLE)),
):
    db = get_database()
    sub_oid = parse_object_id(submission_id, "submission_id")
    sub = await db.submissions.find_one({"_id": sub_oid})
    if not sub:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, sub)

    current_hash = _source_hash(sub["source_code"])

    # Reuse an existing session unless the source has changed (Phase 8 caching).
    existing = await db.viva_sessions.find_one({"submission_id": submission_id})
    if existing:
        if existing.get("source_hash", current_hash) == current_hash:
            return _build_session_response(existing)
        await db.viva_sessions.delete_many({"submission_id": submission_id})
        await db.questions.delete_many({"submission_id": submission_id})

    # Ensure analysis exists first (offline-safe: never raises when no LLM available).
    if not sub.get("artifact_summary") or sub.get("analysis_status") == "pending":
        analysis = await run_submission_analysis(
            source_code=sub["source_code"],
            explanation=sub["explanation"],
            demo_sample_key=sub.get("demo_sample_key"),
            cloud_consent=bool(sub.get("cloud_ai_consent", False)),
        )
        await db.submissions.update_one(
            {"_id": sub_oid},
            {
                "$set": {
                    "analysis_status": analysis["analysis_status"],
                    "artifact_summary": analysis["artifact_summary"],
                    "identified_concepts": analysis["identified_concepts"],
                    "ai_summary": analysis["ai_summary"],
                    "analyzed_at": datetime.now(timezone.utc),
                }
            },
        )
        sub["artifact_summary"] = analysis["artifact_summary"]
        sub["identified_concepts"] = analysis["identified_concepts"]
        sub["analysis_status"] = analysis["analysis_status"]

    if sub.get("analysis_status") == "syntax_error":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot start viva for a submission with Python syntax errors.",
        )

    assessment = None
    if sub.get("assessment_id"):
        assessment = await db.assessments.find_one({"_id": parse_object_id(sub["assessment_id"])})

    # Fallback-first: rule-based questions are always produced; LLM is optional.
    raw_questions, llm_source = await generate_grounded_questions(
        source_code=sub["source_code"],
        ast_summary=sub["artifact_summary"],
        identified_concepts=sub.get("identified_concepts", []),
        demo_sample_key=sub.get("demo_sample_key"),
        assessment=assessment,
        cloud_consent=bool(sub.get("cloud_ai_consent", False)),
    )

    now = datetime.now(timezone.utc)
    question_docs = []
    for q in raw_questions:
        q_doc = {
            "submission_id": submission_id,
            "question_text": q["question_text"],
            "question_type": q["question_type"],
            "category": q.get("category"),
            "source_pointer": q["source_pointer"],
            "related_concept": q["related_concept"],
            "difficulty": q["difficulty"],
            "evaluation_focus": q.get("evaluation_focus", ""),
            "created_at": now,
        }
        ins = await db.questions.insert_one(q_doc)
        q_doc["id"] = str(ins.inserted_id)
        q_doc.pop("_id", None)
        question_docs.append(q_doc)

    provider_status = llm.provider_status()
    session_doc = {
        "submission_id": submission_id,
        "questions": question_docs,
        "answers": [],
        "followups": [],
        "current_question_index": 0,
        "session_status": "in_progress",
        "llm_source": llm_source,
        "source_hash": current_hash,
        "generation_metadata": {
            "source": llm_source,
            "provider": provider_status.get("provider"),
            "provider_configured": provider_status.get("configured"),
            "provider_available": provider_status.get("available"),
            "question_count": len(question_docs),
            "generated_at": now,
        },
        "created_at": now,
    }
    res = await db.viva_sessions.insert_one(session_doc)
    created = await db.viva_sessions.find_one({"_id": res.inserted_id})
    return _build_session_response(created)


@router.post("/{session_id}/answer", response_model=VivaAnswerResponse)
async def submit_viva_answer(
    session_id: str,
    payload: VivaAnswerRequest,
    user: Dict[str, Any] = Depends(require_roles(*ANY_ROLE)),
):
    db = get_database()
    sess_oid = parse_object_id(session_id, "session_id")
    session = await db.viva_sessions.find_one({"_id": sess_oid})
    if not session:
        raise VeritasError("Viva session not found.", status_code=404, code="NOT_FOUND")

    if session.get("session_status") == "completed":
        raise VeritasError(
            "Viva session is already completed.", status_code=400, code="SESSION_COMPLETED"
        )

    sub_oid = parse_object_id(session["submission_id"], "submission_id")
    sub = await db.submissions.find_one({"_id": sub_oid})
    if not sub:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, sub)
    ensure_not_suspended(sub)

    questions = session.get("questions", [])
    q_idx = next(
        (i for i, q in enumerate(questions) if q["id"] == payload.question_id),
        None,
    )
    if q_idx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Question not found in session")

    question = questions[q_idx]
    now = datetime.now(timezone.utc)
    followups = list(session.get("followups", []))
    answers = list(session.get("answers", []))

    already_had_followup = any(f["question_id"] == payload.question_id for f in followups)

    # If answering a follow-up (or if a follow-up was already asked for this question),
    # record the answer and advance to next question (max 1 follow-up rule).
    if payload.is_followup or already_had_followup:
        eval_res, _ = await evaluate_viva_answer(
            source_code=sub["source_code"],
            question=question,
            student_answer=payload.answer_text,
            demo_sample_key=sub.get("demo_sample_key"),
            question_index=q_idx,
            ast_summary=sub.get("artifact_summary"),
            cloud_consent=bool(sub.get("cloud_ai_consent", False)),
        )
        answers.append(
            {
                "question_id": payload.question_id,
                "answer_text": payload.answer_text,
                "is_followup": True,
                "demonstrates_understanding": eval_res["demonstrates_understanding"],
                "assessment_note": eval_res["assessment_note"],
                "evaluation_source": eval_res.get("evaluation_source"),
                "confidence": eval_res.get("confidence"),
                "evidence": eval_res.get("deterministic_signals", []),
                "submitted_at": now,
            }
        )
        for f in followups:
            if f["question_id"] == payload.question_id:
                f["answered"] = True

        next_idx = q_idx + 1
        completed = next_idx >= len(questions)
        await db.viva_sessions.update_one(
            {"_id": sess_oid},
            {
                "$set": {
                    "answers": answers,
                    "followups": followups,
                    "current_question_index": min(next_idx, len(questions)),
                    "session_status": "completed" if completed else "in_progress",
                }
            },
        )
        updated = await db.viva_sessions.find_one({"_id": sess_oid})
        return VivaAnswerResponse(
            session=_build_session_response(updated),
            needs_followup=False,
            followup_question=None,
            assessment_note=eval_res["assessment_note"],
            advance_to_next=not completed,
            session_completed=completed,
        )

    # Initial answer to this question
    eval_res, _ = await evaluate_viva_answer(
        source_code=sub["source_code"],
        question=question,
        student_answer=payload.answer_text,
        demo_sample_key=sub.get("demo_sample_key"),
        question_index=q_idx,
        ast_summary=sub.get("artifact_summary"),
        cloud_consent=bool(sub.get("cloud_ai_consent", False)),
    )

    answers.append(
        {
            "question_id": payload.question_id,
            "answer_text": payload.answer_text,
            "is_followup": False,
            "demonstrates_understanding": eval_res["demonstrates_understanding"],
            "assessment_note": eval_res["assessment_note"],
            "evaluation_source": eval_res.get("evaluation_source"),
            "confidence": eval_res.get("confidence"),
            "evidence": eval_res.get("deterministic_signals", []),
            "submitted_at": now,
        }
    )

    if eval_res["needs_followup"] and eval_res.get("followup_question"):
        followups.append(
            {
                "question_id": payload.question_id,
                "followup_question": eval_res["followup_question"],
                "answered": False,
                "created_at": now,
            }
        )
        await db.viva_sessions.update_one(
            {"_id": sess_oid},
            {"$set": {"answers": answers, "followups": followups}},
        )
        updated = await db.viva_sessions.find_one({"_id": sess_oid})
        return VivaAnswerResponse(
            session=_build_session_response(updated),
            needs_followup=True,
            followup_question=eval_res["followup_question"],
            assessment_note=eval_res["assessment_note"],
            advance_to_next=False,
            session_completed=False,
        )

    next_idx = q_idx + 1
    completed = next_idx >= len(questions)
    await db.viva_sessions.update_one(
        {"_id": sess_oid},
        {
            "$set": {
                "answers": answers,
                "current_question_index": min(next_idx, len(questions)),
                "session_status": "completed" if completed else "in_progress",
            }
        },
    )
    updated = await db.viva_sessions.find_one({"_id": sess_oid})
    return VivaAnswerResponse(
        session=_build_session_response(updated),
        needs_followup=False,
        followup_question=None,
        assessment_note=eval_res["assessment_note"],
        advance_to_next=not completed,
        session_completed=completed,
    )
