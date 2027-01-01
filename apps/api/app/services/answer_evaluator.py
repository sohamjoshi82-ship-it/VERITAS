"""Deterministic, evidence-based analysis of a student's viva answer.

This module implements **Layers 1 and 2** of the Phase 7 evaluation model:

* Layer 1 — deterministic checks: concept identification, identifier matching,
  expected terms, completeness, code references.
* Layer 2 — structured reasoning checks: logic explanation, control-flow
  awareness, edge-case awareness, explanation↔implementation links.

It runs entirely offline (no LLM, no network) and is the always-available
baseline. Keyword overlap is only *one* signal among several — never the sole
basis for a judgement. All outputs are advisory: the faculty layer remains the
final authority.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

_STOPWORDS = {
    "the", "a", "an", "is", "are", "was", "were", "be", "been", "to", "of", "in",
    "on", "at", "by", "for", "with", "and", "or", "but", "if", "then", "else",
    "this", "that", "these", "those", "it", "its", "as", "so", "we", "i", "you",
    "they", "he", "she", "them", "his", "her", "our", "my", "your", "not", "no",
    "do", "does", "did", "can", "could", "would", "should", "will", "just",
    "also", "into", "from", "up", "down", "out", "about", "here", "there",
}

_REASONING_MARKERS = {
    "because", "therefore", "since", "thus", "hence", "otherwise", "ensures",
    "prevents", "avoids", "handles", "checks", "compares", "iterates", "repeats",
    "updates", "stores", "returns", "skips", "guards", "edge", "case", "reason",
    "why", "so", "when", "while", "after", "before", "first", "then", "finally",
}

_FLOW_MARKERS = {
    "loop", "iterate", "iteration", "condition", "branch", "return", "recursion",
    "recursive", "heap", "queue", "stack", "index", "pointer", "dictionary",
    "dict", "list", "array", "node", "graph", "distance", "complexity",
}

_FOCUS_TYPES = {
    "explain_implementation", "predict_output", "design_choice",
    "logical_issue", "complexity_tradeoff",
}


@dataclass
class AnswerAssessment:
    word_count: int
    concept_match: bool
    references_identifiers: bool
    has_reasoning: bool
    has_flow_awareness: bool
    completeness: float  # 0..1
    demonstrates_understanding: bool
    weak: bool
    confidence: float
    signals: List[str] = field(default_factory=list)
    suggested_note: str = ""


def _words(text: str) -> List[str]:
    return re.findall(r"[A-Za-z_][A-Za-z0-9_]*", text.lower())


def _content_words(text: str) -> List[str]:
    return [w for w in _words(text) if w not in _STOPWORDS and len(w) > 2]


def _expected_terms(question: Dict[str, Any], ast_summary: Optional[Dict[str, Any]]) -> set:
    """Build the set of terms a strong answer is likely to mention."""
    terms: set = set()
    qtext = question.get("question_text", "")
    for ident in re.findall(r"`([A-Za-z_][A-Za-z0-9_]*)`", qtext):
        terms.add(ident.lower())
    for word in _content_words(question.get("related_concept", "")):
        terms.add(word)
    pointer = question.get("source_pointer") or {}
    if pointer.get("function_name"):
        terms.add(str(pointer["function_name"]).lower())
    start = int(pointer.get("start_line", 0) or 0)
    end = int(pointer.get("end_line", 0) or 0)
    ast_summary = ast_summary or {}
    if start and end:
        for v in ast_summary.get("variables", []):
            if start <= int(v.get("line", 0)) <= end:
                terms.add(str(v.get("name", "")).lower())
        for f in ast_summary.get("functions", []):
            if start <= int(f.get("start_line", 0)) <= end:
                terms.add(str(f.get("name", "")).lower())
    terms.discard("")
    return terms


def _code_identifiers(source_code: str) -> set:
    return {w.lower() for w in re.findall(r"[A-Za-z_][A-Za-z0-9_]*", source_code)}


def assess_answer(
    answer_text: str,
    question: Dict[str, Any],
    source_code: str,
    ast_summary: Optional[Dict[str, Any]] = None,
) -> AnswerAssessment:
    """Deterministically assess an answer. Never raises; never calls a model."""
    answer = (answer_text or "").strip()
    words = _words(answer)
    content = _content_words(answer)
    word_count = len(words)
    content_set = set(content)

    expected = _expected_terms(question, ast_summary)
    code_ids = _code_identifiers(source_code)

    matched = content_set & expected
    concept_match = bool(matched)
    identifiers_named = [w for w in content_set if w in code_ids]
    references_identifiers = bool(identifiers_named)
    has_reasoning = bool(content_set & _REASONING_MARKERS)
    has_flow_awareness = bool(content_set & _FLOW_MARKERS)

    coverage = (len(matched) / len(expected)) if expected else 0.0
    length_score = min(1.0, word_count / 25.0)
    completeness = round(min(1.0, 0.6 * coverage + 0.4 * length_score), 2)

    signals: List[str] = []
    signals.append(f"Length: {word_count} words")
    signals.append(
        "Mentions question concepts" if concept_match
        else "Does not mention the key concepts of the question"
    )
    signals.append(
        "References real code identifiers" if references_identifiers
        else "References no identifiers from the submitted code"
    )
    signals.append(
        "Provides reasoning/justification" if has_reasoning
        else "Provides no explicit reasoning"
    )
    if has_flow_awareness:
        signals.append("Shows control-flow / data-structure awareness")
    signals.append(f"Estimated completeness: {int(completeness * 100)}%")

    # A weak answer is one that is too short, off-topic, or purely assertional.
    weak = (
        word_count < 8
        or not (concept_match or references_identifiers)
        or (not has_reasoning and word_count < 15)
    )

    confidence = round(
        min(1.0, 0.25 * (1 if concept_match else 0) + 0.25 * (1 if references_identifiers else 0)
            + 0.25 * (1 if has_reasoning else 0) + 0.25 * completeness),
        2,
    )

    if weak:
        if word_count < 8:
            note = "Answer was too brief to demonstrate understanding; a follow-up was asked."
        elif not (concept_match or references_identifiers):
            note = "Answer did not engage with the specific code or concept in the question."
        else:
            note = "Answer asserted a fact without explaining the underlying reasoning."
    else:
        note = "Answer demonstrates concrete, code-grounded understanding."

    return AnswerAssessment(
        word_count=word_count,
        concept_match=concept_match,
        references_identifiers=references_identifiers,
        has_reasoning=has_reasoning,
        has_flow_awareness=has_flow_awareness,
        completeness=completeness,
        demonstrates_understanding=not weak,
        weak=weak,
        confidence=confidence,
        signals=signals,
        suggested_note=note,
    )


def build_followup_question(
    question: Dict[str, Any],
    assessment: AnswerAssessment,
    source_code: str,
    ast_summary: Optional[Dict[str, Any]] = None,
) -> str:
    """Rule-based, code-grounded follow-up — always available, never a network call."""
    pointer = question.get("source_pointer") or {}
    start = int(pointer.get("start_line", 1) or 1)
    end = int(pointer.get("end_line", start) or start)
    fname = pointer.get("function_name")
    concept = question.get("related_concept") or "the logic in this question"

    if not assessment.concept_match:
        return (
            f"Let's focus on the key idea: {concept}. Walk through what lines "
            f"{start}\u2013{end} do, step by step, in your own words."
        )
    if not assessment.references_identifiers:
        target = f"the function `{fname}`" if fname else "the variables on these lines"
        return (
            f"Can you name {target} and explain how its value changes between lines "
            f"{start} and {end}?"
        )
    if not assessment.has_reasoning:
        return (
            f"You mentioned the mechanism, but can you justify *why* the approach on lines "
            f"{start}\u2013{end} is correct, and name one input where it could fail?"
        )
    return (
        f"Go one level deeper: explain a specific edge case for lines {start}\u2013{end} "
        f"and how the code behaves in that case."
    )
