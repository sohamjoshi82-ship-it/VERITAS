import json
import re
from typing import Any, Dict, List, Literal, Optional, Tuple

from pydantic import BaseModel, Field, ValidationError

from app.core.errors import VeritasError
from app.services.answer_evaluator import assess_answer, build_followup_question
from app.services.context_reducer import compact_ast_summary, relevant_code_context
from app.services.llm_service import llm
from app.services.prompt_loader import load_prompt_template, render_prompt
from app.services.rule_engine import (
    CAT_ALGORITHM,
    CAT_COMPLEXITY,
    CAT_DEBUGGING,
    CAT_DESIGN,
    CAT_FUNCTION,
    CAT_OUTPUT,
    generate_baseline_questions,
    validate_generated_questions,
)

# Storage llm_source values.
SOURCE_RULE_BASED = "rule_based"
SOURCE_LLM_ENHANCED = "llm_enhanced"
SOURCE_DEMO_CACHE = "demo_cache"


class GeneratedSourcePointer(BaseModel):
    function_name: Optional[str] = None
    start_line: int = Field(..., ge=1)
    end_line: int = Field(..., ge=1)


class GeneratedQuestion(BaseModel):
    question_text: str = Field(..., min_length=5)
    question_type: Literal[
        "explain_implementation",
        "predict_output",
        "design_choice",
        "logical_issue",
        "complexity_tradeoff",
    ]
    source_pointer: GeneratedSourcePointer
    related_concept: str = Field(..., min_length=2)
    difficulty: Literal["foundational", "intermediate", "advanced"] = "intermediate"
    evaluation_focus: str = ""
    category: Optional[str] = None


class QuestionGenerationOutput(BaseModel):
    questions: List[GeneratedQuestion] = Field(..., min_length=5, max_length=5)


class VivaFollowupOutput(BaseModel):
    demonstrates_understanding: bool
    needs_followup: bool
    assessment_note: str
    followup_question: Optional[str] = None


# Canonical question_type -> default rich category (used when an enhancement
# does not carry an explicit category, e.g. seeded demo cache questions).
_TYPE_TO_CATEGORY = {
    "explain_implementation": CAT_FUNCTION,
    "predict_output": CAT_OUTPUT,
    "design_choice": CAT_DESIGN,
    "logical_issue": CAT_DEBUGGING,
    "complexity_tradeoff": CAT_COMPLEXITY,
}


def validate_questions_against_ast(
    questions: List[GeneratedQuestion],
    ast_summary: Dict[str, Any],
    total_lines: int,
) -> None:
    """
    Ensure every generated question references an actual function (if specified)
    and a valid line range within the submitted code.
    """
    if len(questions) != 5:
        raise VeritasError(
            f"Expected exactly 5 viva questions, got {len(questions)}.",
            status_code=502,
            code="INVALID_QUESTIONS",
        )

    valid_functions = {f["name"] for f in ast_summary.get("functions", [])}
    valid_classes = {c["name"] for c in ast_summary.get("classes", [])}
    valid_symbols = valid_functions | valid_classes
    symbol_spans = {
        str(item["name"]): (int(item["start_line"]), int(item["end_line"]))
        for item in (ast_summary.get("functions", []) + ast_summary.get("classes", []))
        if item.get("name") is not None
    }

    for idx, q in enumerate(questions, start=1):
        sp = q.source_pointer
        if sp.start_line < 1 or sp.end_line < sp.start_line or sp.end_line > max(total_lines, 1):
            raise VeritasError(
                f"Question {idx} references out-of-bounds line range {sp.start_line}-{sp.end_line} (code has {total_lines} lines).",
                status_code=502,
                code="INVALID_SOURCE_POINTER",
            )
        if sp.function_name and valid_symbols and sp.function_name not in valid_symbols:
            raise VeritasError(
                f"Question {idx} references nonexistent function '{sp.function_name}'.",
                status_code=502,
                code="INVALID_SOURCE_POINTER",
            )
        if sp.function_name in symbol_spans:
            symbol_start, symbol_end = symbol_spans[sp.function_name]
            if sp.start_line < symbol_start or sp.end_line > symbol_end:
                raise VeritasError(
                    f"Question {idx} source range {sp.start_line}-{sp.end_line} is outside "
                    f"'{sp.function_name}' (lines {symbol_start}-{symbol_end}).",
                    status_code=502,
                    code="INVALID_SOURCE_POINTER",
                )


def _normalize_enhanced(questions: List[GeneratedQuestion]) -> List[Dict[str, Any]]:
    normalized: List[Dict[str, Any]] = []
    for q in questions:
        data = q.model_dump()
        data["category"] = data.get("category") or _TYPE_TO_CATEGORY.get(
            data["question_type"], CAT_ALGORITHM
        )
        normalized.append(data)
    return normalized


_BACKTICK_RE = re.compile(r"`([A-Za-z_][A-Za-z0-9_]*)`")
_LINE_REF_RE = re.compile(
    r"\blines?\s+(\d+)(?:\s*(?:[-\u2013\u2014]|to)\s*(\d+))?", re.IGNORECASE
)


def _known_symbols(ast_summary: Dict[str, Any]) -> set:
    functions = {str(f.get("name", "")) for f in (ast_summary or {}).get("functions", [])}
    classes = {str(c.get("name", "")) for c in (ast_summary or {}).get("classes", [])}
    return {s.lower() for s in (functions | classes) if s}


def _question_symbols(question: Dict[str, Any], ast_summary: Dict[str, Any]) -> set:
    """Symbols the current question is legitimately about (its subject + span)."""
    symbols: set = set()
    pointer = question.get("source_pointer") or {}
    if pointer.get("function_name"):
        symbols.add(str(pointer["function_name"]).lower())
    start = int(pointer.get("start_line", 0) or 0)
    end = int(pointer.get("end_line", 0) or 0)
    if start and end:
        for f in (ast_summary or {}).get("functions", []):
            if start <= int(f.get("start_line", 0)) <= end:
                symbols.add(str(f.get("name", "")).lower())
    symbols.discard("")
    return symbols


def _text_is_grounded(
    text: str,
    question: Dict[str, Any],
    ast_summary: Dict[str, Any],
    source_code: str,
    total_lines: int,
) -> bool:
    """Whether examiner text only refers to symbols/lines belonging to this question.

    Rejects feedback that names a different function than the one being asked
    about (the QA "note refers to `__init__` after a `pop` question" bug) or that
    cites lines/identifiers which do not exist in the submitted code.
    """
    if not text:
        return True
    allowed = _question_symbols(question, ast_summary)
    known = _known_symbols(ast_summary)

    for match in _LINE_REF_RE.finditer(text):
        for value in (int(match.group(1)), int(match.group(2) or match.group(1))):
            if value < 1 or value > max(total_lines, 1):
                return False

    for symbol in {m.lower() for m in _BACKTICK_RE.findall(text)}:
        if symbol in allowed:
            continue
        if symbol in known:
            # A genuinely different function/class from the one being asked about.
            return False
        if not re.search(rf"\b{re.escape(symbol)}\b", source_code):
            return False  # hallucinated identifier
    return True


async def _try_enhance_questions(
    source_code: str,
    ast_summary: Dict[str, Any],
    identified_concepts: List[Dict[str, Any]],
    demo_sample_key: Optional[str],
    assessment: Optional[Dict[str, Any]] = None,
    cloud_consent: bool = False,
) -> Optional[Tuple[List[Dict[str, Any]], str]]:
    """Attempt an optional LLM enhancement of the question set.

    Returns ``(questions, source)`` or ``None``. The baseline rule questions are
    produced *before* this is called, so a ``None`` return simply means we keep
    the rule-based set — the viva is never blocked.
    """
    prompt = load_prompt_template("question_generation", "v1")
    user_prompt = render_prompt(
        prompt["user_template"],
        concepts=json.dumps(identified_concepts, indent=2),
        ast_summary=json.dumps(compact_ast_summary(ast_summary), indent=2),
        numbered_code=relevant_code_context(source_code, ast_summary),
    )

    if assessment:
        user_prompt += "\n\nAssessment requirements (use only if provided):\n" + json.dumps(
            {"title": assessment.get("title"), "description": assessment.get("description"),
             "requirements": assessment.get("requirements", "")}, ensure_ascii=False
        )

    total_lines = len(source_code.splitlines())

    def validate_output(data: Dict[str, Any]) -> None:
        parsed_questions = [GeneratedQuestion.model_validate(q) for q in data.get("questions", [])]
        validate_questions_against_ast(parsed_questions, ast_summary, total_lines)
        normalized = _normalize_enhanced(parsed_questions)
        issues = validate_generated_questions(
            normalized, ast_summary, source_code, require_exactly=5
        )
        if issues:
            raise ValueError("Viva output failed grounding checks: " + "; ".join(issues[:3]))
        requirements = (assessment or {}).get("requirements") or ""
        if not requirements and any(
            re.search(r"\bnew requirement\b|requirements you were given", q["question_text"], re.I)
            for q in normalized
        ):
            raise ValueError("Viva output refers to an unstated assessment requirement")

    result = await llm.enhance_json(
        system_prompt=prompt["system"],
        user_prompt=user_prompt,
        response_schema=QuestionGenerationOutput,
        demo_sample_key=demo_sample_key,
        cache_task_key="question_generation",
        task_type="viva_generation",
        complexity="complex",
        sensitive_data=True,
        cloud_consent=cloud_consent,
        validator=validate_output,
    )
    if result is None:
        return None

    data, source = result
    try:
        parsed = [GeneratedQuestion.model_validate(q) for q in data.get("questions", [])]
    except ValidationError:
        return None

    total_lines = len(source_code.splitlines())
    try:
        validate_questions_against_ast(parsed, ast_summary, total_lines)
    except VeritasError:
        return None

    normalized = _normalize_enhanced(parsed)
    if validate_generated_questions(normalized, ast_summary, source_code, require_exactly=5):
        return None

    src = SOURCE_DEMO_CACHE if source == "demo_cache" else SOURCE_LLM_ENHANCED
    return normalized, src


async def generate_grounded_questions(
    source_code: str,
    ast_summary: Dict[str, Any],
    identified_concepts: List[Dict[str, Any]],
    demo_sample_key: Optional[str] = None,
    assessment: Optional[Dict[str, Any]] = None,
    cloud_consent: bool = False,
) -> Tuple[List[Dict[str, Any]], str]:
    """Fallback-first question generation.

    1. Always produce five rule-based questions from the AST (never blocks).
    2. Optionally try to improve them via an LLM / demo cache.
    3. Adopt the enhancement only if it validates; otherwise keep the baseline.
    """
    baseline = generate_baseline_questions(
        source_code, ast_summary, identified_concepts, assessment, count=5
    )

    enhanced = await _try_enhance_questions(
        source_code, ast_summary, identified_concepts, demo_sample_key,
        assessment, cloud_consent,
    )
    if enhanced is not None:
        return enhanced

    return baseline, SOURCE_RULE_BASED


async def _try_enhance_evaluation(
    source_code: str,
    question: Dict[str, Any],
    student_answer: str,
    demo_sample_key: Optional[str],
    question_index: int,
    ast_summary: Optional[Dict[str, Any]] = None,
    cloud_consent: bool = False,
) -> Optional[Dict[str, Any]]:
    sp = question.get("source_pointer", {})
    lines = source_code.splitlines()
    start_idx = max(0, int(sp.get("start_line", 1)) - 1)
    end_idx = min(len(lines), int(sp.get("end_line", len(lines))))
    snippet = "\n".join(f"{i + 1}: {lines[i]}" for i in range(start_idx, end_idx))

    prompt = load_prompt_template("viva_followup", "v1")
    user_prompt = render_prompt(
        prompt["user_template"],
        question_text=question["question_text"],
        source_pointer=json.dumps(sp),
        related_concept=question.get("related_concept", ""),
        evaluation_focus=question.get("evaluation_focus", ""),
        code_snippet=snippet,
        student_answer=student_answer,
    )

    total_lines = max(len(source_code.splitlines()), 1)

    def validate_output(data: Dict[str, Any]) -> None:
        if not _text_is_grounded(
            str(data.get("assessment_note", "")), question, ast_summary or {}, source_code, total_lines
        ):
            raise ValueError("Examiner note is not grounded in the current question")
        followup = str(data.get("followup_question") or "")
        if followup and not _text_is_grounded(
            followup, question, ast_summary or {}, source_code, total_lines
        ):
            raise ValueError("Follow-up is not grounded in the current question")

    result = await llm.enhance_json(
        system_prompt=prompt["system"],
        user_prompt=user_prompt,
        response_schema=VivaFollowupOutput,
        demo_sample_key=demo_sample_key,
        cache_task_key=f"viva_followup_q{question_index}",
        task_type="viva_followup",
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


async def evaluate_viva_answer(
    source_code: str,
    question: Dict[str, Any],
    student_answer: str,
    demo_sample_key: Optional[str] = None,
    question_index: int = 0,
    ast_summary: Optional[Dict[str, Any]] = None,
    cloud_consent: bool = False,
) -> Tuple[Dict[str, Any], str]:
    """Evidence-based answer evaluation.

    The deterministic layer (Layers 1–2) always runs and decides whether the
    answer is weak. An optional LLM layer (Layer 3) may enrich the note and the
    follow-up wording, but it can never hide a genuinely weak answer. All output
    is advisory; faculty approval (Layer 4) remains authoritative.
    """
    assessment = assess_answer(student_answer, question, source_code, ast_summary)
    weak = assessment.weak
    note = assessment.suggested_note
    followup = build_followup_question(question, assessment, source_code, ast_summary) if weak else None
    source = SOURCE_RULE_BASED
    llm_evidence: Optional[Dict[str, Any]] = None

    enhanced = await _try_enhance_evaluation(
        source_code, question, student_answer, demo_sample_key, question_index,
        ast_summary, cloud_consent,
    )
    if enhanced is not None:
        source = enhanced.pop("_source", "live")
        total_lines = max(len(source_code.splitlines()), 1)
        # Only adopt enhanced feedback that is grounded in the *current* question;
        # a note/follow-up that names a different symbol or cites missing lines is
        # discarded so the deterministic, code-grounded text is kept instead.
        candidate_note = (enhanced.get("assessment_note") or "").strip()
        candidate_followup = (enhanced.get("followup_question") or "").strip()
        note_grounded = _text_is_grounded(
            candidate_note, question, ast_summary or {}, source_code, total_lines
        )
        followup_grounded = _text_is_grounded(
            candidate_followup, question, ast_summary or {}, source_code, total_lines
        )
        llm_evidence = {
            "demonstrates_understanding": bool(enhanced.get("demonstrates_understanding", False)),
            "assessment_note": candidate_note,
        }
        # Union of signals: any weakness detected by either layer still triggers a follow-up.
        if not enhanced.get("demonstrates_understanding", False):
            weak = True
        if note_grounded and candidate_note:
            note = candidate_note
        if followup_grounded and candidate_followup:
            followup = candidate_followup

    if not weak:
        followup = None
    elif not followup:
        followup = build_followup_question(question, assessment, source_code, ast_summary)

    result = {
        "demonstrates_understanding": not weak,
        "needs_followup": weak,
        "assessment_note": note,
        "followup_question": followup,
        # Evidence trail (Phase 7) — advisory only.
        "evaluation_source": source,
        "deterministic_signals": assessment.signals,
        "confidence": assessment.confidence,
        "llm_signal": llm_evidence,
    }
    return result, source
