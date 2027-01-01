"""Read-only assessment-intelligence builders (Part 2.C).

Two capabilities, both strictly evidence-derived:

* ``build_evidence_timeline`` — reconstructs the verification lifecycle of a
  single submission from the timestamps already stored across collections.
* ``build_question_bank`` — aggregates generated viva questions into recurring
  themes with an evidence-based quality indicator.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.utils.oid import parse_object_id


def _aware(value: Any) -> Optional[datetime]:
    """Normalise a stored datetime to an aware UTC value for safe sorting."""
    if not isinstance(value, datetime):
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _event(
    event_type: str,
    label: str,
    occurred_at: Any,
    detail: str = "",
    status: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    ts = _aware(occurred_at)
    if ts is None:
        return None
    return {
        "event_type": event_type,
        "label": label,
        "detail": detail,
        "status": status,
        "occurred_at": ts,
    }


async def build_evidence_timeline(db, sub: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Chronological verification events for one submission."""
    sub_id = str(sub["_id"])
    events: List[Dict[str, Any]] = []

    # 1. Submission received.
    events.append(
        _event(
            "submission",
            "Code submitted",
            sub.get("submitted_at") or sub.get("created_at"),
            f"{sub.get('original_filename', 'submission')} uploaded.",
            sub.get("assessment_id"),
        )
    )

    # 2. Static + optional AI analysis.
    if sub.get("analyzed_at"):
        concepts = sub.get("identified_concepts") or []
        events.append(
            _event(
                "analysis",
                "Code analysis completed",
                sub.get("analyzed_at"),
                f"{len(concepts)} concept(s) identified.",
                sub.get("analysis_status"),
            )
        )

    # 3. Viva session: start, each answer, and follow-ups.
    viva = await db.viva_sessions.find_one({"submission_id": sub_id})
    if viva:
        questions = viva.get("questions", []) or []
        events.append(
            _event(
                "viva_started",
                "AI Viva started",
                viva.get("created_at"),
                f"{len(questions)} grounded question(s) generated.",
                viva.get("session_status"),
            )
        )
        q_map = {str(q.get("id")): q for q in questions}
        for ans in viva.get("answers", []) or []:
            q = q_map.get(str(ans.get("question_id")), {})
            understood = ans.get("demonstrates_understanding")
            status = (
                "understood"
                if understood is True
                else "needs follow-up"
                if understood is False
                else "pending"
            )
            events.append(
                _event(
                    "viva_answer",
                    "Follow-up answer" if ans.get("is_followup") else "Viva answer recorded",
                    ans.get("submitted_at"),
                    (q.get("question_text") or "Viva question")[:160],
                    status,
                )
            )
        for fu in viva.get("followups", []) or []:
            events.append(
                _event(
                    "viva_followup",
                    "Follow-up question asked",
                    fu.get("created_at"),
                    (fu.get("followup_question") or "")[:160],
                    "answered" if fu.get("answered") else "pending",
                )
            )

    # 4. Practical task generation and every sandbox run.
    task = await db.practical_tasks.find_one({"submission_id": sub_id})
    if task:
        events.append(
            _event(
                "practical_generated",
                "Practical task generated",
                task.get("created_at"),
                f"Type: {task.get('task_type', 'modification')} · "
                f"validation: {task.get('validation_status', 'unvalidated')}.",
                task.get("validation_status"),
            )
        )
        runs = db.runs.find({"practical_task_id": str(task["_id"])}).sort("created_at", 1)
        async for run in runs:
            events.append(
                _event(
                    "practical_run",
                    "Sandbox run executed",
                    run.get("created_at"),
                    f"{run.get('tests_passed', 0)}/{run.get('tests_total', 0)} tests passed.",
                    "passed" if run.get("passed") else run.get("execution_status"),
                )
            )

    # 5. Evidence report and faculty review.
    ev = await db.evidence.find_one({"submission_id": sub_id})
    if ev:
        events.append(
            _event(
                "evidence_generated",
                "Evidence report generated",
                ev.get("created_at"),
                f"{len(ev.get('rubric_results', []) or [])} criteria assessed "
                f"({ev.get('llm_source', 'rule_based')}).",
            )
        )
        decision = ev.get("faculty_decision") or {}
        if decision.get("reviewed_at"):
            events.append(
                _event(
                    "evidence_reviewed",
                    "Faculty review recorded",
                    decision.get("reviewed_at"),
                    f"Decision: {decision.get('overall_decision', 'pending')}.",
                    decision.get("overall_decision"),
                )
            )

    # 6. Proctoring violations.
    for pe in sub.get("proctoring_events", []) or []:
        events.append(
            _event(
                "proctoring",
                "Proctoring event recorded",
                pe.get("occurred_at"),
                pe.get("detail") or pe.get("context") or "focus/tab switch",
                pe.get("event_type"),
            )
        )

    clean = [e for e in events if e]
    clean.sort(key=lambda e: e["occurred_at"])
    return clean


async def _scoped_submission_ids(db, assessment_id: Optional[str]) -> List[str]:
    query: Dict[str, Any] = {}
    if assessment_id:
        query["assessment_id"] = assessment_id
    return [str(doc["_id"]) async for doc in db.submissions.find(query)]


async def build_question_bank(
    db, assessment_id: Optional[str] = None
) -> Dict[str, Any]:
    """Aggregate viva questions into themes with an evidence-based quality score."""
    sub_ids = await _scoped_submission_ids(db, assessment_id)
    assessment_title = None
    if assessment_id:
        a_doc = await db.assessments.find_one({"_id": parse_object_id(assessment_id)})
        if a_doc:
            assessment_title = a_doc.get("title")

    base: Dict[str, Any] = {
        "assessment_id": assessment_id,
        "assessment_title": assessment_title,
        "total_questions": 0,
        "total_submissions": len(sub_ids),
        "items": [],
        "generated_at": datetime.now(timezone.utc),
    }
    if not sub_ids:
        return base

    questions = [q async for q in db.questions.find({"submission_id": {"$in": sub_ids}})]

    # Map every answer to the question it belongs to.
    answers_by_qid: Dict[str, List[Dict[str, Any]]] = {}
    async for session in db.viva_sessions.find({"submission_id": {"$in": sub_ids}}):
        for ans in session.get("answers", []) or []:
            answers_by_qid.setdefault(str(ans.get("question_id")), []).append(ans)

    groups: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for q in questions:
        key = (q.get("related_concept") or "General", q.get("question_type") or "unknown")
        g = groups.setdefault(
            key,
            {
                "concept": key[0],
                "question_type": key[1],
                "difficulties": {},
                "generated": 0,
                "answered": 0,
                "understood": 0,
                "followups": 0,
                "answer_lengths": [],
            },
        )
        g["generated"] += 1
        difficulty = q.get("difficulty") or "intermediate"
        g["difficulties"][difficulty] = g["difficulties"].get(difficulty, 0) + 1

        for ans in answers_by_qid.get(str(q.get("_id")), []):
            if ans.get("is_followup"):
                g["followups"] += 1
                continue
            g["answered"] += 1
            if ans.get("demonstrates_understanding"):
                g["understood"] += 1
            g["answer_lengths"].append(len(ans.get("answer_text") or ""))

    items: List[Dict[str, Any]] = []
    for g in groups.values():
        generated = g["generated"]
        answered = g["answered"]
        answer_rate = answered / generated if generated else 0.0
        understanding_rate = g["understood"] / answered if answered else 0.0
        followup_rate = g["followups"] / generated if generated else 0.0

        # Reward questions that get answered and resolved without heavy follow-up.
        score = 0.5 * answer_rate + 0.5 * (1.0 - min(1.0, followup_rate))
        if answered == 0:
            score = 0.0
        label = "strong" if score >= 0.75 else "fair" if score >= 0.5 else "weak"
        if answered == 0:
            label = "unanswered"

        difficulty = (
            max(g["difficulties"], key=g["difficulties"].get)
            if g["difficulties"]
            else "intermediate"
        )
        notes = [f"Asked {generated} time(s)", f"{answered}/{generated} answered"]
        if g["followups"]:
            notes.append(f"{g['followups']} follow-up(s) required")
        if answered >= 2 and understanding_rate >= 0.8:
            notes.append("Understood well — may be low-discrimination")
        elif answered >= 1 and understanding_rate <= 0.4:
            notes.append("Students struggled — review wording or difficulty")

        avg_len = (
            round(sum(g["answer_lengths"]) / len(g["answer_lengths"]))
            if g["answer_lengths"]
            else 0
        )
        items.append(
            {
                "concept": g["concept"],
                "question_type": g["question_type"],
                "difficulty": difficulty,
                "times_generated": generated,
                "times_answered": answered,
                "answer_rate": round(answer_rate, 2),
                "understanding_rate": round(understanding_rate, 2),
                "followups_required": g["followups"],
                "followup_rate": round(followup_rate, 2),
                "avg_answer_length": avg_len,
                "quality_score": round(score, 2),
                "quality_label": label,
                "notes": notes,
            }
        )

    items.sort(key=lambda i: (-i["times_generated"], i["concept"], i["question_type"]))
    base["total_questions"] = len(questions)
    base["items"] = items
    return base
