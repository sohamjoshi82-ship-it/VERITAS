import json
from typing import Any, Dict, List, Optional, Tuple

from pydantic import BaseModel, Field

from app.core.config import PROCTORING_MARK_PENALTY
from app.services.context_reducer import compact_ast_summary, relevant_code_context
from app.services.llm_service import llm
from app.services.prompt_loader import load_prompt_template, render_prompt


# How much of a criterion's weight a status is worth, on a 0–100 basis.
_STATUS_MARK_FACTOR = {"Supported": 1.0, "Partial": 0.6, "Needs review": 0.2}


def explain_provisional_mark(
    rubric_results: List[Dict[str, Any]],
    weight_by_name: Dict[str, float],
    violation_count: int,
) -> Dict[str, Any]:
    """Full, reproducible breakdown of the provisional mark.

    Returns per-criterion contributions (weight × status factor, normalised to a
    0–100 scale), the weighted base mark, the proctoring penalty and the final
    floored mark. ``final_mark`` always equals :func:`compute_provisional_mark`
    for the same inputs so the explanation can never drift from the number shown.

    Criteria flagged ``counts_toward_mark=False`` (no evaluable evidence, e.g. no
    practical task was generated) are listed but excluded from both the numerator
    and the denominator, so a student is never penalised for a missing artifact.
    """
    counted = [r for r in rubric_results if r.get("counts_toward_mark", True)]
    excluded = [
        r.get("criterion_name", "Criterion")
        for r in rubric_results
        if not r.get("counts_toward_mark", True)
    ]
    count = len(counted)
    default_weight = (100.0 / count) if count else 0.0

    # Every rubric criterion is listed so the breakdown mirrors exactly what the
    # faculty review shows. Excluded criteria are flagged and contribute 0, and
    # their weight is left out of the normalising denominator, so a missing
    # artifact never silently drags the mark down.
    entries: List[Dict[str, Any]] = []
    total_weight = 0.0
    for r in rubric_results:
        name = r.get("criterion_name", "Criterion")
        counts = bool(r.get("counts_toward_mark", True))
        weight = weight_by_name.get(name) or default_weight
        if weight <= 0:
            weight = default_weight
        status = r.get("status", "Needs review")
        factor = _STATUS_MARK_FACTOR.get(status, 0.2) if counts else 0.0
        if counts:
            total_weight += weight
        entries.append(
            {
                "criterion_name": name,
                "status": status,
                "weight": weight,
                "status_factor": factor,
                "counts_toward_mark": counts,
            }
        )

    if total_weight > 0:
        weighted = sum(e["weight"] * e["status_factor"] for e in entries)
        base = (weighted / total_weight) * 100.0
    else:
        base = 0.0

    criteria: List[Dict[str, Any]] = []
    for e in entries:
        contribution = (
            (e["weight"] * e["status_factor"] / total_weight) * 100.0
            if total_weight
            else 0.0
        )
        criteria.append(
            {
                "criterion_name": e["criterion_name"],
                "status": e["status"],
                "weight": round(e["weight"], 1),
                "status_factor": e["status_factor"],
                "contribution": round(contribution, 1),
                "counts_toward_mark": e["counts_toward_mark"],
            }
        )

    penalty = PROCTORING_MARK_PENALTY * max(0, violation_count)
    final = round(max(0.0, base - penalty), 1)
    note = (
        "Status factors: Supported=1.0, Partial=0.6, Needs review=0.2. "
        "Provisional only — faculty confirmation is required before this mark is final."
    )
    if excluded:
        note += (
            " Excluded from this mark (no evaluable evidence, e.g. no practical task): "
            + ", ".join(excluded)
            + "."
        )
    return {
        "formula": "mark = 100 × Σ(weight × status_factor) / Σ(weight) − 5 × violations",
        "criteria": criteria,
        "base_mark": round(base, 1),
        "total_weight": round(total_weight, 1),
        "proctoring_penalty": penalty,
        "final_mark": final,
        "excluded_criteria": excluded,
        "note": note,
    }


def compute_provisional_mark(
    rubric_results: List[Dict[str, Any]],
    weight_by_name: Dict[str, float],
    violation_count: int,
) -> float:
    """A provisional 0–100 mark derived from the rubric, minus a proctoring penalty.

    VERITAS stores rubric *statuses* rather than numeric marks, so this is an
    explicit provisional estimate: each criterion contributes
    ``weight × status_factor`` (Supported=100, Partial=60, Needs review=20), and
    every recorded proctoring violation deducts ``PROCTORING_MARK_PENALTY`` marks.
    The result is floored at zero. Faculty confirmation is always required.
    """
    return explain_provisional_mark(rubric_results, weight_by_name, violation_count)[
        "final_mark"
    ]


class GeneratedCriterionEvidence(BaseModel):
    criterion_name: str
    status: str
    supporting_code_evidence: List[str] = Field(default_factory=list)
    supporting_viva_evidence: List[str] = Field(default_factory=list)
    practical_execution_evidence: str = ""
    explanation: str = ""
    confidence_limitations: str = "None"


class EvidenceGenerationOutput(BaseModel):
    overall_summary: str
    rubric_results: List[GeneratedCriterionEvidence] = Field(..., min_length=1)


def _classify_criterion(name: str) -> str:
    """Map a rubric criterion name onto one evidence profile.

    Order matters: "Algorithmic Logic & Correctness" must be judged as logic
    (correctness), not complexity, so broad stems such as "algorithm" are
    intentionally never treated as complexity signals.
    """
    lower = (name or "").lower()
    if any(k in lower for k in ("practical", "modif", "sandbox")):
        return "practical"
    if any(k in lower for k in ("complex", "data structure", "efficien", "trade-off", "tradeoff")):
        return "complexity"
    if any(k in lower for k in ("clar", "readab", "naming", "modular", "document", "style")):
        return "clarity"
    return "logic"


# Which viva question types provide evidence for each criterion profile.
_VIVA_TYPES_BY_KIND: Dict[str, set] = {
    "logic": {"logical_issue", "predict_output", "explain_implementation"},
    "complexity": {"complexity_tradeoff", "design_choice"},
    "clarity": {"explain_implementation", "design_choice"},
    "practical": set(),
}


def _baseline_evidence(
    source_code: str,
    ast_summary: Dict[str, Any],
    rubric_criteria: List[Dict[str, Any]],
    viva_session: Optional[Dict[str, Any]],
    practical_task: Optional[Dict[str, Any]],
    latest_run: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    """Deterministic evidence report — always available, no LLM required.

    Status is advisory (Layer 3 suggestion); faculty review remains authoritative.
    """
    ast_summary = ast_summary or {}
    viva_session = viva_session or {}
    answers = viva_session.get("answers", []) or []
    question_by_id = {str(q.get("id", "")): q for q in viva_session.get("questions", []) or []}
    total_answers = len(answers)
    good_answers = sum(1 for a in answers if a.get("demonstrates_understanding"))
    overall_ratio = (good_answers / total_answers) if total_answers else 0.0
    followups = viva_session.get("followups", []) or []

    functions = ast_summary.get("functions", []) or []
    loops = ast_summary.get("loops", []) or []
    conditionals = ast_summary.get("conditionals", []) or []
    returns = ast_summary.get("returns", []) or []
    comprehensions = ast_summary.get("comprehensions", []) or []
    try_blocks = ast_summary.get("try_blocks", []) or []
    classes = ast_summary.get("classes", []) or []
    imports = ast_summary.get("imports", []) or []
    recursive = ast_summary.get("recursive_functions", []) or []
    fn_names = [f.get("name") for f in functions][:4]
    has_code = bool(functions) or bool(loops)
    nested = int(ast_summary.get("nested_loop_depth", 0) or 0) >= 2
    has_ds = bool(try_blocks) or bool(comprehensions) or nested

    # Practical verification is the only end-to-end signal we have, and it only counts when the
    # task's tests were themselves validated against the reference solution. Otherwise a failing
    # run says nothing about the student's code and must not be treated as a real failure.
    task_validated = bool(practical_task) and (
        practical_task.get("validation_status", "unvalidated") == "validated"
    )
    run_status = (latest_run or {}).get("execution_status")
    run_usable = bool(latest_run) and run_status != "infrastructure_error"
    passed = bool(task_validated and run_usable and latest_run.get("passed"))
    verified_failure = bool(task_validated and run_usable and not latest_run.get("passed"))

    # The practical criterion only counts toward the mark when it could actually be
    # evaluated. A missing task (generation never finished) or an infrastructure
    # failure is a system condition, not a student failure, so it is excluded.
    practical_evaluable = practical_task is not None and run_status != "infrastructure_error"

    results: List[Dict[str, Any]] = []
    for crit in rubric_criteria:
        name = crit.get("name", "Criterion")
        kind = _classify_criterion(name)
        relevant_types = _VIVA_TYPES_BY_KIND.get(kind, set())

        # Per-criterion viva signals: only count answers whose question type is
        # relevant to this criterion. Falls back to the overall ratio when the
        # viva session has no criterion-specific questions.
        crit_answers = (
            [
                a
                for a in answers
                if question_by_id.get(str(a.get("question_id", "")), {}).get("question_type")
                in relevant_types
            ]
            if relevant_types
            else []
        )
        crit_total = len(crit_answers)
        crit_good = sum(1 for a in crit_answers if a.get("demonstrates_understanding"))
        if kind == "practical" or crit_total == 0:
            sel_total, sel_good, ratio = total_answers, good_answers, overall_ratio
        else:
            sel_total, sel_good = crit_total, crit_good
            ratio = crit_good / crit_total
        strong_viva = sel_total >= 3 and ratio >= 0.8

        # --- Code evidence, tailored to what this criterion actually assesses ---
        code_ev: List[str] = []
        if kind == "logic":
            flow: List[str] = []
            if functions:
                flow.append(f"{len(functions)} function(s)")
            if conditionals:
                flow.append(f"{len(conditionals)} conditional branch(es)")
            if loops:
                flow.append(f"{len(loops)} loop(s)")
            if returns:
                flow.append(f"{len(returns)} return statement(s)")
            if recursive:
                flow.append("recursion in " + ", ".join(f"`{n}`" for n in recursive[:3]))
            if flow:
                code_ev.append("Control-flow analysis found " + ", ".join(flow) + ".")
            if fn_names:
                code_ev.append("Functions inspected: " + ", ".join(f"`{n}`" for n in fn_names) + ".")
        elif kind == "complexity":
            code_ev.append(
                "Complexity indicators: structural score "
                f"{ast_summary.get('complexity_score', 0)}, nested-loop depth "
                f"{ast_summary.get('nested_loop_depth', 0)}, max nesting depth "
                f"{ast_summary.get('max_nesting_depth', 0)}."
            )
            if comprehensions or try_blocks:
                code_ev.append(
                    f"{len(comprehensions)} comprehension(s) and {len(try_blocks)} "
                    "try/except block(s) present."
                )
            if nested:
                code_ev.append(
                    "Nested loops detected — the super-linear cost should be justified."
                )
        elif kind == "clarity":
            code_ev.append(
                f"Structure: {len(functions)} function(s), {len(classes)} class(es), "
                f"{len(imports)} import(s) across {ast_summary.get('line_count', 0)} line(s)."
            )
            if fn_names:
                code_ev.append("Named functions: " + ", ".join(f"`{n}`" for n in fn_names) + ".")
        else:  # practical
            if fn_names:
                code_ev.append(
                    "Modification candidates: " + ", ".join(f"`{n}`" for n in fn_names) + "."
                )
            else:
                code_ev.append("No functions or loops detected that a modification task could target.")

        # --- Viva evidence, restricted to this criterion where possible ---
        viva_ev: List[str] = []
        if kind == "practical":
            viva_ev.append("Verified by the practical sandbox run below, not by viva answers.")
        elif crit_total:
            viva_ev.append(
                f"{crit_good}/{crit_total} criterion-relevant viva answer(s) demonstrated understanding."
            )
            crit_followups = [
                f
                for f in followups
                if question_by_id.get(str(f.get("question_id", "")), {}).get("question_type")
                in relevant_types
            ]
            if crit_followups:
                viva_ev.append(
                    f"{len(crit_followups)} follow-up question(s) were required on this criterion."
                )
        elif total_answers:
            viva_ev.append(
                "No viva questions mapped to this criterion; overall "
                f"{good_answers}/{total_answers} answer(s) demonstrated understanding."
            )
        else:
            viva_ev.append("No viva answers recorded yet.")

        # --- Practical execution evidence (only the practical criterion runs in the sandbox) ---
        practical_ev = "N/A"
        if kind == "practical":
            if practical_task is None:
                practical_ev = "No practical task generated."
            elif not task_validated:
                practical_ev = (
                    "Practical task generated but its tests could not be validated against the "
                    "reference solution — the run is advisory only and is not auto-graded."
                )
            elif latest_run is None:
                practical_ev = "Practical task generated but not executed in the sandbox."
            elif not run_usable:
                practical_ev = "Sandbox infrastructure was unavailable for the last run."
            else:
                practical_ev = (
                    f"Sandbox run {'passed' if passed else 'did not pass'} "
                    f"({latest_run.get('tests_passed', 0)}/{latest_run.get('tests_total', 0)} tests)."
                )

        # Strictness rules: an unverified or failed practical run caps the execution-dependent
        # criteria, so structurally plausible but unproven code cannot reach "Supported".
        if kind == "practical":
            if not task_validated:
                status = "Needs review"
            elif latest_run is None:
                status = "Partial"
            elif passed:
                status = "Supported"
            else:
                status = "Needs review"
        elif kind == "complexity":
            if passed and has_ds and ratio >= 0.6:
                status = "Supported"
            elif verified_failure:
                status = "Needs review"
            elif has_code and (has_ds or ratio >= 0.5):
                status = "Partial"
            else:
                status = "Needs review"
        elif kind == "clarity":
            if has_code and ratio >= 0.6 and not verified_failure:
                status = "Supported"
            elif has_code:
                status = "Partial" if ratio >= 0.4 else "Needs review"
            else:
                status = "Needs review"
        else:  # logic / correctness
            if passed and ratio >= 0.7 and sel_total >= 2:
                status = "Supported"
            elif verified_failure:
                status = "Needs review"
            elif strong_viva:
                status = "Partial"
            else:
                status = "Needs review"

        verification_sensitive = kind in ("practical", "logic", "complexity")
        confidence = 0.5 * ratio + 0.5 * (1.0 if has_code else 0.0)
        if verification_sensitive and not passed:
            confidence *= 0.7
        if status == "Needs review":
            confidence = min(confidence, 0.45)

        results.append(
            {
                "criterion_name": name,
                "status": status,
                "supporting_code_evidence": code_ev,
                "supporting_viva_evidence": viva_ev,
                "practical_execution_evidence": practical_ev,
                "explanation": (
                    f"Deterministic assessment of '{name}' from static analysis and validated "
                    "sandbox execution."
                    if kind == "practical"
                    else (
                        f"Deterministic assessment of '{name}' from static analysis and viva "
                        f"performance ({sel_good}/{sel_total} relevant answer(s) understood)."
                    )
                ),
                "confidence_limitations": "Rule-based suggestion — requires faculty review before final grading."
                if status != "Supported"
                else "Rule-based suggestion — confirm during faculty review.",
                "evaluation_source": "rule_based",
                "confidence": round(min(1.0, confidence), 2),
                "counts_toward_mark": (kind != "practical") or practical_evaluable,
            }
        )

    if passed:
        verification_line = (
            "Practical sandbox verification passed against reference-validated tests. "
        )
    elif verified_failure:
        verification_line = (
            "Practical sandbox verification failed against reference-validated tests. "
        )
    elif practical_task is None:
        verification_line = "No practical verification was available. "
    elif not task_validated:
        verification_line = (
            "Practical verification is inconclusive — its tests could not be validated "
            "against the reference solution. "
        )
    else:
        verification_line = "Practical verification was generated but not executed. "

    overall = (
        f"Rule-based evidence summary: {good_answers}/{total_answers} viva answers demonstrated "
        f"understanding across {len(rubric_criteria)} rubric criteria. "
        + verification_line
        + "All statuses are advisory suggestions pending faculty approval."
    )
    return {"overall_summary": overall, "rubric_results": results}


async def _try_enhance_evidence(
    source_code: str,
    ast_summary: Dict[str, Any],
    rubric_criteria: List[Dict[str, Any]],
    viva_transcript: List[Dict[str, Any]],
    practical_summary: Dict[str, Any],
    demo_sample_key: Optional[str],
    baseline: Dict[str, Any],
    cloud_consent: bool = False,
) -> Optional[Dict[str, Any]]:
    prompt = load_prompt_template("evidence_generation", "v1")
    user_prompt = render_prompt(
        prompt["user_template"],
        rubric_criteria=json.dumps(rubric_criteria, indent=2),
        ast_summary=json.dumps(compact_ast_summary(ast_summary, max_items=60), indent=2),
        numbered_code=relevant_code_context(source_code, ast_summary, budget=8000),
        viva_transcript=json.dumps([
            {**a, "question": str(a.get("question", ""))[:600],
             "student_answer": str(a.get("student_answer", ""))[:1200],
             "assessment_note": str(a.get("assessment_note", ""))[:500]}
            for a in viva_transcript
        ], indent=2),
        practical_results=json.dumps({
            **practical_summary,
            "stdout": str(practical_summary.get("stdout", ""))[:1500],
            "stderr": str(practical_summary.get("stderr", ""))[:1000],
        }, indent=2),
    )

    expected_names = {str(c.get("name", "")).strip() for c in rubric_criteria}
    baseline_by_name = {
        str(row.get("criterion_name", "")).strip(): row
        for row in baseline.get("rubric_results", [])
    }

    def validate_output(data: Dict[str, Any]) -> None:
        rows = data.get("rubric_results", [])
        names = [str(r.get("criterion_name", "")).strip() for r in rows]
        if len(names) != len(set(names)) or set(names) != expected_names:
            raise ValueError("Evidence draft rubric references do not match the assessment rubric")
        for row in rows:
            if row.get("status") not in {"Supported", "Partial", "Needs review"}:
                raise ValueError("Evidence draft contains an invalid rubric status")
            trusted = baseline_by_name.get(str(row.get("criterion_name", "")).strip())
            if trusted and row.get("status") != trusted.get("status"):
                raise ValueError("Evidence draft conflicts with deterministic rubric evaluation")
        draft = str(data.get("overall_summary", "")).lower()
        no_execution = (
            practical_summary.get("execution_status") in {None, "Not executed"}
            or practical_summary.get("task_description") == "Not generated"
        )
        if no_execution and any(
            phrase in draft
            for phrase in ("sandbox passed", "tests passed", "execution passed", "successfully executed")
        ):
            raise ValueError("Evidence draft claims unobserved sandbox execution")
        if practical_summary.get("passed") is False and any(
            phrase in draft for phrase in ("sandbox passed", "tests passed", "execution passed")
        ):
            raise ValueError("Evidence draft contradicts the sandbox verdict")
        if practical_summary.get("tests_total"):
            import re
            expected = f"{practical_summary.get('tests_passed', 0)}/{practical_summary.get('tests_total', 0)}"
            for claimed in re.findall(r"\b(\d+\s*/\s*\d+)\b", draft):
                if claimed.replace(" ", "") != expected:
                    raise ValueError("Evidence draft contains an incorrect test count")
    result = await llm.enhance_json(
        system_prompt=prompt["system"],
        user_prompt=user_prompt,
        response_schema=EvidenceGenerationOutput,
        demo_sample_key=demo_sample_key,
        cache_task_key="evidence_generation",
        task_type="evidence_summary",
        complexity="complex",
        sensitive_data=True,
        cloud_consent=cloud_consent,
        validator=validate_output,
    )
    if result is None:
        return None
    data, source = result
    data["_source"] = source
    return data


async def generate_evidence_report(
    source_code: str,
    ast_summary: Dict[str, Any],
    rubric_criteria: List[Dict[str, Any]],
    viva_session: Optional[Dict[str, Any]],
    practical_task: Optional[Dict[str, Any]],
    latest_run: Optional[Dict[str, Any]],
    demo_sample_key: Optional[str] = None,
    cloud_consent: bool = False,
) -> Tuple[Dict[str, Any], str]:
    """Fallback-first evidence generation: deterministic baseline, optional LLM polish."""
    viva_transcript = []
    if viva_session:
        q_map = {str(q.get("id", "")): q for q in viva_session.get("questions", [])}
        for ans in viva_session.get("answers", []):
            q = q_map.get(ans.get("question_id", ""), {})
            viva_transcript.append(
                {
                    "question": q.get("question_text", ""),
                    "source_pointer": q.get("source_pointer", {}),
                    "is_followup": ans.get("is_followup", False),
                    "student_answer": ans.get("answer_text", ""),
                    "demonstrates_understanding": ans.get("demonstrates_understanding"),
                    "assessment_note": ans.get("assessment_note", ""),
                }
            )

    practical_summary = {
        "task_description": practical_task.get("task_description") if practical_task else "Not generated",
        "execution_status": latest_run.get("execution_status") if latest_run else "Not executed",
        "passed": latest_run.get("passed") if latest_run else False,
        "tests_passed": latest_run.get("tests_passed", 0) if latest_run else 0,
        "tests_total": latest_run.get("tests_total", 0) if latest_run else 0,
        "stdout": latest_run.get("stdout", "") if latest_run else "",
        "stderr": latest_run.get("stderr", "") if latest_run else "",
    }

    baseline = _baseline_evidence(
        source_code, ast_summary, rubric_criteria, viva_session, practical_task, latest_run
    )

    enhanced = await _try_enhance_evidence(
        source_code, ast_summary, rubric_criteria, viva_transcript, practical_summary,
        demo_sample_key, baseline, cloud_consent
    )
    if enhanced is not None:
        source = enhanced.pop("_source", "live")
        llm_source = "demo_cache" if source == "demo_cache" else "llm_enhanced"
        return {
            "overall_summary": enhanced.get("overall_summary", baseline["overall_summary"]),
            "rubric_results": baseline["rubric_results"],
        }, llm_source

    return baseline, "rule_based"
