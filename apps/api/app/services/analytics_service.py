"""Student performance analytics derived from real assessment evidence.

The service aggregates a single student's submissions, viva sessions,
practical runs and evidence reports into a performance snapshot. It is
deliberately evidence-first:

* Mastery is only computed from *actual* viva answers (``demonstrates_understanding``).
* Concepts that appear in the code but were never assessed are reported as
  ``Insufficient evidence`` — never as a fabricated score.
* The provisional mark reuses the same rubric-status maths as the Evidence
  Report, so the two surfaces never disagree.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.core.config import PROCTORING_FLAG_THRESHOLD, PROCTORING_SUSPENSION_THRESHOLD
from app.services.evidence_service import compute_provisional_mark

# Mastery classification thresholds (fraction of relevant viva answers that
# demonstrated understanding, and the minimum number of answers required).
_STRONG_MIN_ANSWERS = 2
_STRONG_RATIO = 0.75
_DEVELOPING_RATIO = 0.4

_MASTERY_INSUFFICIENT = "Insufficient evidence"
_MASTERY_STRONG = "Strong"
_MASTERY_DEVELOPING = "Developing"
_MASTERY_NEEDS_WORK = "Needs improvement"

_MAX_CONCEPTS = 24
_MAX_RECOMMENDATIONS = 8


def _classify(answered: int, understood: int) -> Optional[str]:
    """Return a mastery label, or ``None`` when there is no viva evidence."""
    if answered <= 0:
        return None
    ratio = understood / answered
    if answered >= _STRONG_MIN_ANSWERS and ratio >= _STRONG_RATIO:
        return _MASTERY_STRONG
    if ratio >= _DEVELOPING_RATIO:
        return _MASTERY_DEVELOPING
    return _MASTERY_NEEDS_WORK


def _viva_concept_stats(viva_sessions: List[dict]) -> Dict[str, Dict[str, int]]:
    """Count, per concept, how many viva answers did/didn't demonstrate understanding."""
    stats: Dict[str, Dict[str, int]] = {}
    for session in viva_sessions:
        qmap = {str(q.get("id", "")): q for q in session.get("questions", []) or []}
        for ans in session.get("answers", []) or []:
            q = qmap.get(str(ans.get("question_id", "")))
            if not q:
                continue
            concept = (q.get("related_concept") or q.get("category") or "").strip()
            if not concept:
                continue
            entry = stats.setdefault(concept, {"answered": 0, "understood": 0})
            entry["answered"] += 1
            if ans.get("demonstrates_understanding"):
                entry["understood"] += 1
    return stats


def _build_concept_mastery(
    submissions: List[dict],
    viva_sessions: List[dict],
    practical_passed_map: Dict[str, bool],
) -> List[dict]:
    stats = _viva_concept_stats(viva_sessions)
    # Preserve a human-readable display name per case-insensitive key.
    display: Dict[str, str] = {}
    for concept in stats:
        display.setdefault(concept.lower(), concept)

    # Concepts present in the submitted code but not necessarily assessed.
    code_concepts: Dict[str, str] = {}
    practical_ok = any(practical_passed_map.values())
    for sub in submissions:
        ast = sub.get("artifact_summary") or {}
        for label in ast.get("concepts", []) or []:
            if isinstance(label, str) and label.strip():
                code_concepts.setdefault(label.strip().lower(), label.strip())

    items: List[dict] = []

    for key, name in display.items():
        entry = stats[name]
        answered, understood = entry["answered"], entry["understood"]
        mastery = _classify(answered, understood)
        sources = ["Viva"]
        if practical_ok:
            sources.append("Practical")
        detail = f"{understood}/{answered} relevant viva answer(s) demonstrated understanding."
        items.append(
            {
                "concept": name,
                "mastery": mastery or _MASTERY_INSUFFICIENT,
                "evidence_sources": sources,
                "viva_answered": answered,
                "viva_understood": understood,
                "detail": detail,
            }
        )

    for key, name in code_concepts.items():
        if key in display:
            # Already covered by an assessed concept of the same name.
            continue
        items.append(
            {
                "concept": name,
                "mastery": _MASTERY_INSUFFICIENT,
                "evidence_sources": ["Code"],
                "viva_answered": 0,
                "viva_understood": 0,
                "detail": "Concept detected in the submitted code but not yet assessed in a viva.",
            }
        )

    order = {
        _MASTERY_NEEDS_WORK: 0,
        _MASTERY_DEVELOPING: 1,
        _MASTERY_INSUFFICIENT: 2,
        _MASTERY_STRONG: 3,
    }
    items.sort(key=lambda i: (order.get(i["mastery"], 5), -i["viva_answered"], i["concept"]))
    return items[:_MAX_CONCEPTS]


def _build_recommendations(
    mastery: List[dict], strengths: List[dict], improvements: List[dict]
) -> List[dict]:
    recs: List[dict] = []
    for item in improvements[:_MAX_RECOMMENDATIONS]:
        concept = item["concept"]
        if item["mastery"] == _MASTERY_INSUFFICIENT:
            recs.append(
                {
                    "concept": concept,
                    "focus": "unknown",
                    "message": (
                        f"{concept} appears in your code but has not been assessed yet, "
                        "so no judgement can be made."
                    ),
                    "suggested_task": (
                        f"Add a short written explanation for {concept} and request a viva "
                        "that covers it so it can be evaluated fairly."
                    ),
                    "evidence": [item["detail"]],
                }
            )
        else:
            recs.append(
                {
                    "concept": concept,
                    "focus": "improve",
                    "message": (
                        f"Your viva evidence for {concept} was "
                        f"{'mixed' if item['mastery'] == _MASTERY_DEVELOPING else 'weak'} "
                        f"({item['viva_understood']}/{item['viva_answered']} answers demonstrated understanding)."
                    ),
                    "suggested_task": (
                        f"Re-implement a small example that exercises {concept}, then explain the "
                        "control flow and edge cases in your own words before the next viva."
                    ),
                    "evidence": [item["detail"]],
                }
            )
    for item in strengths[:3]:
        recs.append(
            {
                "concept": item["concept"],
                "focus": "strength",
                "message": (
                    f"{item['concept']} is a strength — "
                    f"{item['viva_understood']}/{item['viva_answered']} relevant answers demonstrated understanding."
                ),
                "suggested_task": (
                    f"Keep {item['concept']} sharp by attempting a harder variant or explaining "
                    "it to a peer."
                ),
                "evidence": [item["detail"]],
            }
        )
    return recs[:_MAX_RECOMMENDATIONS]


async def compute_student_performance(
    db,
    *,
    query: Dict[str, Any],
    student_identifier: Optional[str] = None,
) -> dict:
    """Aggregate a student's real evidence into a performance snapshot."""
    total_assessments = await db.assessments.count_documents({"status": "published"})

    submissions = [doc async for doc in db.submissions.find(query).sort("submitted_at", -1)]
    submission_ids = [str(doc["_id"]) for doc in submissions]

    # Batch-load the workflow records so the dashboard needs a single request.
    viva_sessions = [
        doc
        async for doc in db.viva_sessions.find({"submission_id": {"$in": submission_ids}})
    ]
    viva_by_sub = {str(s["submission_id"]): s for s in viva_sessions}

    tasks = [doc async for doc in db.practical_tasks.find({"submission_id": {"$in": submission_ids}})]
    task_by_sub = {str(t["submission_id"]): t for t in tasks}
    task_ids = [str(t["_id"]) for t in tasks]

    latest_run_by_task: Dict[str, dict] = {}
    if task_ids:
        # Sort descending so the first run seen per task is the most recent one.
        runs = (
            await db.runs.find({"practical_task_id": {"$in": task_ids}})
            .sort("created_at", -1)
            .to_list(length=None)
        )
        for run in runs:
            latest_run_by_task.setdefault(str(run.get("practical_task_id")), run)

    evidence_by_sub = {
        str(e["submission_id"]): e
        async for e in db.evidence.find({"submission_id": {"$in": submission_ids}})
    }

    assessment_titles: Dict[str, str] = {}
    weight_by_assessment: Dict[str, Dict[str, float]] = {}
    for doc in submissions:
        aid = doc.get("assessment_id")
        if not aid or aid in assessment_titles:
            continue
        assessment = await db.assessments.find_one({"_id": _maybe_oid(aid)})
        if assessment:
            assessment_titles[aid] = assessment.get("title", "")
            weights: Dict[str, float] = {}
            for c in assessment.get("rubric_criteria", []) or []:
                w = c.get("weight")
                if isinstance(w, (int, float)) and w > 0:
                    weights[c.get("name")] = float(w)
            weight_by_assessment[aid] = weights

    activity: List[dict] = []
    practical_passed_map: Dict[str, bool] = {}
    provisional_marks: List[float] = []
    started_assessments: set = set()
    completed = 0
    viva_completed = 0
    practical_attempted = 0
    practical_passed = 0

    for doc in submissions:
        sid = str(doc["_id"])
        aid = doc.get("assessment_id", "")
        started_assessments.add(aid)

        viva = viva_by_sub.get(sid)
        viva_status = viva.get("session_status") if viva else "not_started"
        if viva_status == "completed":
            viva_completed += 1

        task = task_by_sub.get(sid)
        run = latest_run_by_task.get(str(task["_id"])) if task else None
        if task and run:
            practical_attempted += 1
            passed = bool(run.get("passed"))
            if passed:
                practical_passed += 1
            practical_passed_map[sid] = passed
            practical_status = "passed" if passed else "attempted"
        elif task:
            practical_status = "generated"
            practical_passed_map[sid] = False
        else:
            practical_status = "not_started"
            practical_passed_map[sid] = False

        ev = evidence_by_sub.get(sid)
        if ev:
            decision = ev.get("faculty_decision", {}) or {}
            evidence_status = decision.get("overall_decision", "pending")
            reviewed = evidence_status in ("approved", "overridden")
            reviewer_note = decision.get("reviewer_note", "") or ""
            provisional = compute_provisional_mark(
                ev.get("rubric_results", []),
                weight_by_assessment.get(aid, {}),
                int(doc.get("proctoring_violation_count", 0) or 0),
            )
        else:
            evidence_status = "not_generated"
            reviewed = False
            reviewer_note = ""
            provisional = None

        if evidence_status in ("approved", "overridden"):
            completed += 1
        if provisional is not None:
            provisional_marks.append(provisional)

        activity.append(
            {
                "submission_id": sid,
                "assessment_id": aid,
                "assessment_title": assessment_titles.get(aid),
                "original_filename": doc.get("original_filename"),
                "submitted_at": doc.get("submitted_at") or datetime.now(timezone.utc),
                "analysis_status": doc.get("analysis_status", "pending"),
                "viva_status": viva_status or "not_started",
                "practical_status": practical_status,
                "evidence_status": evidence_status,
                "provisional_mark": provisional,
                "practical_passed": practical_passed_map.get(sid, False),
                "reviewed": reviewed,
                "reviewer_note": reviewer_note,
            }
        )

    concept_mastery = _build_concept_mastery(submissions, viva_sessions, practical_passed_map)
    strengths = [c for c in concept_mastery if c["mastery"] == _MASTERY_STRONG]
    improvements = [
        c
        for c in concept_mastery
        if c["mastery"] in (_MASTERY_NEEDS_WORK, _MASTERY_DEVELOPING, _MASTERY_INSUFFICIENT)
    ]
    recommendations = _build_recommendations(concept_mastery, strengths, improvements)

    started = len(started_assessments)
    identifier = student_identifier or (submissions[0].get("student_identifier") if submissions else None)

    return {
        "student_identifier": identifier,
        "total_assessments": total_assessments,
        "started_assessments": started,
        "completed_assessments": completed,
        "pending_assessments": max(0, total_assessments - completed),
        "average_provisional_mark": (
            round(sum(provisional_marks) / len(provisional_marks), 1) if provisional_marks else None
        ),
        "viva_completion_rate": (
            round(viva_completed / started, 2) if started else 0.0
        ),
        "practical_pass_rate": (
            round(practical_passed / practical_attempted, 2) if practical_attempted else 0.0
        ),
        "concept_mastery": concept_mastery,
        "strengths": strengths,
        "improvement_areas": improvements,
        "recent_activity": activity,
        "recommendations": recommendations,
        "generated_at": datetime.now(timezone.utc),
    }


def _maybe_oid(value: str):
    from bson import ObjectId

    return ObjectId(value) if value and ObjectId.is_valid(value) else value


async def compute_assessment_analytics(db, *, assessment_id: str) -> Optional[dict]:
    """Aggregate one assessment's cohort into a faculty analytics snapshot.

    Returns ``None`` when the assessment does not exist. All figures are derived
    from the real submissions / viva sessions / practical runs / evidence records
    for that assessment — nothing is estimated. Concepts that were never assessed
    are excluded from the "challenging concepts" ranking rather than scored.
    """
    assessment = await db.assessments.find_one({"_id": _maybe_oid(assessment_id)})
    if not assessment:
        return None

    weight_by_name: Dict[str, float] = {}
    for c in assessment.get("rubric_criteria", []) or []:
        w = c.get("weight")
        if isinstance(w, (int, float)) and w > 0:
            weight_by_name[c.get("name")] = float(w)

    submissions = [
        doc async for doc in db.submissions.find({"assessment_id": assessment_id}).sort("submitted_at", -1)
    ]
    submission_ids = [str(doc["_id"]) for doc in submissions]

    viva_by_sub = {
        str(s["submission_id"]): s
        async for s in db.viva_sessions.find({"submission_id": {"$in": submission_ids}})
    }
    task_by_sub = {
        str(t["submission_id"]): t
        async for t in db.practical_tasks.find({"submission_id": {"$in": submission_ids}})
    }
    task_ids = [str(t["_id"]) for t in task_by_sub.values()]
    latest_run_by_task: Dict[str, dict] = {}
    if task_ids:
        runs = (
            await db.runs.find({"practical_task_id": {"$in": task_ids}})
            .sort("created_at", -1)
            .to_list(length=None)
        )
        for run in runs:
            latest_run_by_task.setdefault(str(run.get("practical_task_id")), run)
    evidence_by_sub = {
        str(e["submission_id"]): e
        async for e in db.evidence.find({"submission_id": {"$in": submission_ids}})
    }

    total_students = len({d.get("student_identifier") for d in submissions if d.get("student_identifier")})
    submission_count = len(submissions)

    reviewed = 0
    viva_completed = 0
    practical_completed = 0
    provisional_marks: List[float] = []
    concept_agg: Dict[str, Dict[str, int]] = {}
    mistake_agg: Dict[str, Dict[str, int]] = {}
    attention: List[dict] = []

    for doc in submissions:
        sid = str(doc["_id"])
        identifier = doc.get("student_identifier") or "unknown"

        viva = viva_by_sub.get(sid)
        viva_status = viva.get("session_status") if viva else "not_started"
        if viva_status == "completed":
            viva_completed += 1
        if viva:
            for concept, entry in _viva_concept_stats([viva]).items():
                agg = concept_agg.setdefault(concept, {"assessed": 0, "strong": 0})
                agg["assessed"] += 1
                if _classify(entry["answered"], entry["understood"]) == _MASTERY_STRONG:
                    agg["strong"] += 1

        task = task_by_sub.get(sid)
        run = latest_run_by_task.get(str(task["_id"])) if task else None
        if run:
            practical_completed += 1

        evidence_status = "not_generated"
        provisional: Optional[float] = None
        ev = evidence_by_sub.get(sid)
        if ev:
            decision = ev.get("faculty_decision", {}) or {}
            evidence_status = decision.get("overall_decision", "pending")
            if evidence_status in ("approved", "overridden"):
                reviewed += 1
            provisional = compute_provisional_mark(
                ev.get("rubric_results", []),
                weight_by_name,
                int(doc.get("proctoring_violation_count", 0) or 0),
            )
            if provisional is not None:
                provisional_marks.append(provisional)
            for r in ev.get("rubric_results", []) or []:
                status = r.get("status")
                name = r.get("criterion_name")
                if not name or status not in ("Partial", "Needs review"):
                    continue
                agg = mistake_agg.setdefault(name, {"affected": 0, "partial": 0, "needs_review": 0})
                agg["affected"] += 1
                if status == "Partial":
                    agg["partial"] += 1
                else:
                    agg["needs_review"] += 1

        vcount = int(doc.get("proctoring_violation_count", 0) or 0)
        if vcount >= PROCTORING_SUSPENSION_THRESHOLD:
            attention.append(
                {
                    "student_identifier": identifier,
                    "submission_id": sid,
                    "provisional_mark": provisional,
                    "reason": "Suspended",
                    "detail": f"{vcount} proctoring violation(s) recorded.",
                }
            )
        elif vcount >= PROCTORING_FLAG_THRESHOLD:
            attention.append(
                {
                    "student_identifier": identifier,
                    "submission_id": sid,
                    "provisional_mark": provisional,
                    "reason": "Flagged",
                    "detail": f"{vcount} proctoring violation(s) recorded.",
                }
            )
        elif evidence_status == "needs_followup":
            attention.append(
                {
                    "student_identifier": identifier,
                    "submission_id": sid,
                    "provisional_mark": provisional,
                    "reason": "Needs follow-up",
                    "detail": "Faculty marked the evidence as requiring follow-up.",
                }
            )
        elif provisional is not None and provisional < 50:
            attention.append(
                {
                    "student_identifier": identifier,
                    "submission_id": sid,
                    "provisional_mark": provisional,
                    "reason": "Low provisional mark",
                    "detail": f"Provisional mark {provisional}/100 — review viva and practical evidence.",
                }
            )

    challenging_concepts = []
    for concept, agg in concept_agg.items():
        if agg["assessed"] <= 0:
            continue
        challenging_concepts.append(
            {
                "concept": concept,
                "students_assessed": agg["assessed"],
                "students_strong": agg["strong"],
                "mastery_rate": round(agg["strong"] / agg["assessed"], 2),
            }
        )
    challenging_concepts.sort(key=lambda c: (c["mastery_rate"], -c["students_assessed"], c["concept"]))
    challenging_concepts = challenging_concepts[:12]

    common_mistakes = []
    for criterion, agg in mistake_agg.items():
        common_mistakes.append(
            {
                "criterion": criterion,
                "affected_submissions": agg["affected"],
                "needs_review": agg["needs_review"],
                "partial": agg["partial"],
                "detail": (
                    f"{agg['affected']} submission(s) rated Partial/Needs review "
                    f"({agg['needs_review']} needs review, {agg['partial']} partial)."
                ),
            }
        )
    common_mistakes.sort(key=lambda m: (-m["affected_submissions"], m["criterion"]))
    common_mistakes = common_mistakes[:8]

    _ATTENTION_ORDER = {"Suspended": 0, "Flagged": 1, "Needs follow-up": 2, "Low provisional mark": 3}
    attention.sort(
        key=lambda a: (_ATTENTION_ORDER.get(a["reason"], 9), a["provisional_mark"] or 0, a["student_identifier"])
    )

    return {
        "assessment_id": assessment_id,
        "assessment_title": assessment.get("title", ""),
        "status": assessment.get("status", "draft"),
        "total_students": total_students,
        "submission_count": submission_count,
        "completion_rate": round(reviewed / submission_count, 2) if submission_count else 0.0,
        "average_provisional_mark": (
            round(sum(provisional_marks) / len(provisional_marks), 1) if provisional_marks else None
        ),
        "viva_completion_rate": round(viva_completed / submission_count, 2) if submission_count else 0.0,
        "practical_completion_rate": (
            round(practical_completed / submission_count, 2) if submission_count else 0.0
        ),
        "challenging_concepts": challenging_concepts,
        "common_mistakes": common_mistakes,
        "students_requiring_attention": attention,
        "generated_at": datetime.now(timezone.utc),
    }
