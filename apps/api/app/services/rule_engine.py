"""Rule-based viva question engine — the LLM-independent core of VERITAS.

This module generates exactly five, code-grounded viva questions directly from the
structural analysis produced by :mod:`app.services.ast_analyzer`. It never performs
network calls and never requires an API key, so the viva workflow is always available.

Design principles
-----------------
* **Grounded** — every question references a real function, variable, loop, conditional
  or line range that actually exists in the submitted source.
* **Diverse** — questions are drawn from distinct categories where the code supports it.
* **Validated** — a validator rejects questions referencing non-existent identifiers or
  out-of-bounds line ranges, and removes near-duplicates.
* **Deterministic** — identical input yields identical output, which makes testing and
  caching reliable.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

# --- Category catalogue (Phase 3 requirement: 12 categories) -------------------
CAT_FUNCTION = "function_understanding"
CAT_ALGORITHM = "algorithm_explanation"
CAT_VARIABLE = "variable_understanding"
CAT_LOOP = "loop_logic"
CAT_CONDITIONAL = "conditional_logic"
CAT_EDGE_CASE = "edge_case_handling"
CAT_RECURSION = "recursion"
CAT_COMPLEXITY = "complexity_analysis"
CAT_DEBUGGING = "debugging"
CAT_MODIFICATION = "code_modification"
CAT_OUTPUT = "output_prediction"
CAT_DESIGN = "design_decision"

ALL_CATEGORIES = [
    CAT_FUNCTION,
    CAT_ALGORITHM,
    CAT_VARIABLE,
    CAT_LOOP,
    CAT_CONDITIONAL,
    CAT_EDGE_CASE,
    CAT_RECURSION,
    CAT_COMPLEXITY,
    CAT_DEBUGGING,
    CAT_MODIFICATION,
    CAT_OUTPUT,
    CAT_DESIGN,
]

# Maps the 12 rich categories onto the 5 canonical question_type values
# already understood by the storage schema and the frontend.
_CATEGORY_TO_TYPE = {
    CAT_FUNCTION: "explain_implementation",
    CAT_ALGORITHM: "explain_implementation",
    CAT_VARIABLE: "explain_implementation",
    CAT_LOOP: "explain_implementation",
    CAT_CONDITIONAL: "logical_issue",
    CAT_EDGE_CASE: "logical_issue",
    CAT_RECURSION: "logical_issue",
    CAT_COMPLEXITY: "complexity_tradeoff",
    CAT_DEBUGGING: "logical_issue",
    CAT_MODIFICATION: "design_choice",
    CAT_OUTPUT: "predict_output",
    CAT_DESIGN: "design_choice",
}

_DIFFICULTIES = ("foundational", "intermediate", "advanced")


@dataclass
class _Candidate:
    category: str
    text: str
    pointer: Dict[str, Any]
    concept: str
    difficulty: str
    evaluation_focus: str = ""
    priority: int = 50
    # internal tag used for dedup of "same construct" collisions
    anchor: str = ""

    def to_question(self) -> Dict[str, Any]:
        return {
            "question_text": self.text.strip(),
            "question_type": _CATEGORY_TO_TYPE.get(self.category, "explain_implementation"),
            "category": self.category,
            "source_pointer": self.pointer,
            "related_concept": self.concept,
            "difficulty": self.difficulty,
            "evaluation_focus": self.evaluation_focus,
        }


# --- small helpers -------------------------------------------------------------

def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


# Matches "line 12", "lines 8–11", "lines 8-11" and "lines 8 to 11".
_LINE_REF_RE = re.compile(
    r"\blines?\s+(\d+)(?:\s*(?:[-\u2013\u2014]|to)\s*(\d+))?", re.IGNORECASE
)


def _out_of_bounds_line_refs(text: str, total_lines: int) -> List[int]:
    """Return any line numbers cited in `text` that fall outside the source."""
    bad: List[int] = []
    for match in _LINE_REF_RE.finditer(text or ""):
        start = int(match.group(1))
        end = int(match.group(2)) if match.group(2) else start
        for value in (start, end):
            if value < 1 or value > max(total_lines, 1):
                bad.append(value)
    return bad


def _tokens(text: str) -> set:
    return {t for t in _norm(text).split() if len(t) > 2}


def _similar(a: str, b: str) -> bool:
    ta, tb = _tokens(a), _tokens(b)
    if not ta or not tb:
        return _norm(a) == _norm(b)
    inter = len(ta & tb)
    union = len(ta | tb)
    return bool(union) and (inter / union) >= 0.75


def _functions(ast: Dict[str, Any]) -> List[Dict[str, Any]]:
    return list(ast.get("functions") or [])


def _primary_function(ast: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    fns = _functions(ast)
    if not fns:
        return None
    return max(fns, key=lambda f: (f.get("end_line", 0) - f.get("start_line", 0), -f.get("start_line", 0)))


def _span(ast: Dict[str, Any], total_lines: int) -> Dict[str, Any]:
    """Whole-module pointer used when the code has no functions."""
    return {"function_name": None, "start_line": 1, "end_line": max(total_lines, 1)}


def _fn_pointer(fn: Dict[str, Any], total_lines: int) -> Dict[str, Any]:
    start = max(1, int(fn.get("start_line", 1)))
    end = min(int(fn.get("end_line", start)), max(total_lines, start))
    return {"function_name": fn.get("name"), "start_line": start, "end_line": max(start, end)}


def _difficulty_for_complexity(complexity: float) -> str:
    if complexity < 4.0:
        return "foundational"
    if complexity < 8.0:
        return "intermediate"
    return "advanced"


# --- candidate generators (one per category) -----------------------------------

def _gen_function(ast, total, cfg) -> List[_Candidate]:
    out: List[_Candidate] = []
    for fn in _functions(ast)[:3]:
        p = _fn_pointer(fn, total)
        params = ", ".join(fn.get("parameters") or []) or "no parameters"
        out.append(
            _Candidate(
                category=CAT_FUNCTION,
                text=(
                    f"Explain what the function `{fn['name']}` does (lines {p['start_line']}–{p['end_line']}). "
                    f"It accepts {params}. Walk through the responsibility of the function as a whole."
                ),
                pointer=p,
                concept="Function responsibility",
                difficulty="intermediate",
                evaluation_focus="Describes the function's purpose without reading line-by-line.",
                priority=10,
                anchor=f"fn:{fn['name']}",
            )
        )
    return out


def _gen_algorithm(ast, total, cfg) -> List[_Candidate]:
    fn = _primary_function(ast)
    if not fn:
        return []
    p = _fn_pointer(fn, total)
    return [
        _Candidate(
            category=CAT_ALGORITHM,
            text=(
                f"Describe the algorithm implemented by `{fn['name']}` (lines {p['start_line']}–{p['end_line']}) "
                f"as an ordered sequence of steps. What is the high-level strategy?"
            ),
            pointer=p,
            concept=cfg.get("algorithm_concept", "Algorithmic strategy"),
            difficulty="intermediate",
            evaluation_focus="Identifies the algorithmic approach and the order of operations.",
            priority=20,
            anchor=f"algo:{fn['name']}",
        )
    ]


def _gen_variable(ast, total, cfg) -> List[_Candidate]:
    variables = list(ast.get("variables") or [])
    if not variables:
        return []
    primary = _primary_function(ast)
    fn_name = primary["name"] if primary else None

    # Prefer a local (non-parameter) variable inside the primary function.
    preferred = [
        v for v in variables
        if v.get("scope") == "local" and primary
        and primary.get("start_line", 0) <= v.get("line", 0) <= primary.get("end_line", 0)
    ]
    pool = preferred or [v for v in variables if v.get("scope") == "local"] or variables
    out: List[_Candidate] = []
    for v in pool[:2]:
        line = int(v.get("line", 1))
        where = f" inside `{fn_name}`" if fn_name else ""
        out.append(
            _Candidate(
                category=CAT_VARIABLE,
                text=(
                    f"What role does the variable `{v['name']}` play{where} (first assigned near line {line})? "
                    f"How does its value change while the program runs?"
                ),
                pointer={"function_name": fn_name, "start_line": line, "end_line": line},
                concept="Variable lifecycle",
                difficulty="foundational",
                evaluation_focus="Explains the variable's purpose and how/when it is updated.",
                priority=30,
                anchor=f"var:{v['name']}",
            )
        )
    return out


def _gen_loop(ast, total, cfg) -> List[_Candidate]:
    loops = list(ast.get("loops") or [])
    if not loops:
        return []
    out: List[_Candidate] = []
    for loop in loops[:2]:
        s = max(1, int(loop.get("start_line", 1)))
        e = min(int(loop.get("end_line", s)), max(total, s))
        out.append(
            _Candidate(
                category=CAT_LOOP,
                text=(
                    f"Focus on the `{loop.get('type', 'for')}` loop on lines {s}–{e}. "
                    f"What controls how many times it iterates, and under what condition does it stop?"
                ),
                pointer={"function_name": None, "start_line": s, "end_line": max(s, e)},
                concept="Loop control flow",
                difficulty="intermediate",
                evaluation_focus="Correctly identifies the iteration bound and termination condition.",
                priority=40,
                anchor=f"loop:{s}",
            )
        )
    return out


def _gen_conditional(ast, total, cfg) -> List[_Candidate]:
    conds = list(ast.get("conditionals") or [])
    if not conds:
        return []
    out: List[_Candidate] = []
    for c in conds[:2]:
        s = max(1, int(c.get("start_line", 1)))
        e = min(int(c.get("end_line", s)), max(total, s))
        else_note = " It has an `else` branch." if c.get("has_else") else " It has no `else` branch."
        out.append(
            _Candidate(
                category=CAT_CONDITIONAL,
                text=(
                    f"Why is the conditional at line {s} needed?{else_note} "
                    f"What would change in the program's behaviour if it were removed?"
                ),
                pointer={"function_name": None, "start_line": s, "end_line": max(s, e)},
                concept="Conditional branching",
                difficulty="intermediate",
                evaluation_focus="Explains the guard's purpose and the consequence of removing it.",
                priority=45,
                anchor=f"cond:{s}",
            )
        )
    return out


def _gen_edge_case(ast, total, cfg) -> List[_Candidate]:
    fn = _primary_function(ast)
    edges = list(ast.get("edge_cases") or [])
    name = f"`{fn['name']}`" if fn else "this module"
    pointer = _fn_pointer(fn, total) if fn else _span(ast, total)

    if edges:
        e0 = edges[0]
        line = int(e0.get("line", pointer["start_line"]))
        detail = e0.get("detail", "this operation")
        return [
            _Candidate(
                category=CAT_EDGE_CASE,
                text=(
                    f"Look at line {line} ({detail}). What is the worst-case or boundary input here, "
                    f"and how does {name} behave when it occurs?"
                ),
                pointer={"function_name": fn["name"] if fn else None, "start_line": line, "end_line": line},
                concept="Edge-case handling",
                difficulty="advanced",
                evaluation_focus="Reasons about boundary inputs (empty/invalid/zero) and resulting behaviour.",
                priority=50,
                anchor=f"edge:{line}",
            )
        ]
    return [
        _Candidate(
            category=CAT_EDGE_CASE,
            text=(
                f"What happens if {name} receives an empty or missing input? "
                f"Which line would misbehave first, and why?"
            ),
            pointer=pointer,
            concept="Edge-case handling",
            difficulty="advanced",
            evaluation_focus="Identifies a concrete failure mode for degenerate input.",
            priority=52,
            anchor="edge:generic",
        )
    ]


def _gen_recursion(ast, total, cfg) -> List[_Candidate]:
    recursive = list(ast.get("recursive_functions") or [])
    if not recursive:
        return []
    fn = next((f for f in _functions(ast) if f["name"] == recursive[0]), None)
    p = _fn_pointer(fn, total) if fn else _span(ast, total)
    return [
        _Candidate(
            category=CAT_RECURSION,
            text=(
                f"`{recursive[0]}` calls itself (lines {p['start_line']}–{p['end_line']}). "
                f"What is the base case, and how does each recursive call move closer to terminating?"
            ),
            pointer=p,
            concept="Recursion",
            difficulty="advanced",
            evaluation_focus="States the base case and the progress guarantee of each recursive step.",
            priority=48,
            anchor=f"rec:{recursive[0]}",
        )
    ]


def _gen_complexity(ast, total, cfg) -> List[_Candidate]:
    fn = _primary_function(ast)
    loops = list(ast.get("loops") or [])
    if not fn and not loops:
        return []
    if fn:
        p = _fn_pointer(fn, total)
        subject = f"`{fn['name']}` (lines {p['start_line']}–{p['end_line']})"
    else:
        s = max(1, int(loops[0].get("start_line", 1)))
        p = {"function_name": None, "start_line": s, "end_line": min(int(loops[0].get("end_line", s)), max(total, s))}
        subject = f"the loop on lines {p['start_line']}–{p['end_line']}"
    nested = " Note the loop nesting." if ast.get("nested_loop_depth", 0) >= 2 else ""
    return [
        _Candidate(
            category=CAT_COMPLEXITY,
            text=(
                f"What is the time complexity of {subject}?{nested} "
                f"Explain which operations dominate the running time and why."
            ),
            pointer=p,
            concept="Asymptotic complexity",
            difficulty="intermediate",
            evaluation_focus="Derives a correct Big-O bound and justifies it from the code.",
            priority=55,
            anchor="complexity",
        )
    ]


def _gen_debugging(ast, total, cfg) -> List[_Candidate]:
    fn = _primary_function(ast)
    p = _fn_pointer(fn, total) if fn else _span(ast, total)
    name = f"`{fn['name']}`" if fn else "this code"
    return [
        _Candidate(
            category=CAT_DEBUGGING,
            text=(
                f"Suppose {name} returns an incorrect result for some input. "
                f"Which lines (within {p['start_line']}–{p['end_line']}) would you inspect first, and what would you look for?"
            ),
            pointer=p,
            concept="Debugging strategy",
            difficulty="intermediate",
            evaluation_focus="Proposes a concrete, code-located debugging hypothesis.",
            priority=58,
            anchor="debug",
        )
    ]


def _gen_modification(ast, total, cfg) -> List[_Candidate]:
    requirement = (cfg.get("requirement") or "").strip()
    if not requirement:
        # Never ask about an unspecified requirement (QA finding): a code
        # modification prompt must state the concrete target it refers to.
        return []
    fn = _primary_function(ast)
    p = _fn_pointer(fn, total) if fn else _span(ast, total)
    if fn:
        subject = f"`{fn['name']}` (lines {p['start_line']}–{p['end_line']})"
    else:
        subject = "this code"
    # Quote the actual requirement so the prompt is self-contained.
    quoted = re.sub(r"\s+", " ", requirement)[:280].strip()
    return [
        _Candidate(
            category=CAT_MODIFICATION,
            text=(
                f"The assessment states this requirement: \"{quoted}\". "
                f"How would you modify {subject} to satisfy it, and why does your change work?"
            ),
            pointer=p,
            concept="Code modification",
            difficulty="advanced",
            evaluation_focus="Describes a concrete, minimal change tied to the stated requirement.",
            priority=60,
            anchor="modify",
        )
    ]


def _gen_output(ast, total, cfg) -> List[_Candidate]:
    fn = _primary_function(ast)
    if not fn or not ast.get("returns"):
        return []
    p = _fn_pointer(fn, total)
    return [
        _Candidate(
            category=CAT_OUTPUT,
            text=(
                f"Trace `{fn['name']}` (lines {p['start_line']}–{p['end_line']}) with a representative input. "
                f"What does it return, and which line produces the final value?"
            ),
            pointer=p,
            concept="Output prediction",
            difficulty="foundational",
            evaluation_focus="Correctly predicts the return value and points to the producing line.",
            priority=35,
            anchor=f"output:{fn['name']}",
        )
    ]


def _gen_design(ast, total, cfg) -> List[_Candidate]:
    fn = _primary_function(ast)
    p = _fn_pointer(fn, total) if fn else _span(ast, total)
    if ast.get("try_blocks"):
        construct = "a try/except block"
    elif ast.get("comprehensions"):
        construct = "a comprehension"
    elif ast.get("classes"):
        construct = "a class"
    elif ast.get("imports"):
        construct = f"the import of `{ast['imports'][0]}`"
    else:
        construct = "this particular control structure"
    return [
        _Candidate(
            category=CAT_DESIGN,
            text=(
                f"Why is {construct} used here (around lines {p['start_line']}–{p['end_line']})? "
                f"What would be a simpler alternative, and what is the trade-off?"
            ),
            pointer=p,
            concept="Design decisions",
            difficulty="intermediate",
            evaluation_focus="Articulates the design rationale and a real trade-off.",
            priority=62,
            anchor="design",
        )
    ]


# Order matters: earlier generators are preferred when scores tie.
_GENERATORS = (
    _gen_function,
    _gen_algorithm,
    _gen_variable,
    _gen_output,
    _gen_loop,
    _gen_conditional,
    _gen_edge_case,
    _gen_recursion,
    _gen_complexity,
    _gen_debugging,
    _gen_modification,
    _gen_design,
)


# --- selection -----------------------------------------------------------------

def _distribution_target(count: int, complexity: float) -> Dict[str, int]:
    """Decide how many questions of each difficulty to aim for."""
    if complexity < 4.0:
        base = {"foundational": 2, "intermediate": 2, "advanced": 1}
    elif complexity < 8.0:
        base = {"foundational": 1, "intermediate": 3, "advanced": 1}
    else:
        base = {"foundational": 1, "intermediate": 2, "advanced": 2}
    # Adjust to the requested count (default 5).
    while sum(base.values()) < count:
        base["intermediate"] += 1
    while sum(base.values()) > count:
        for k in ("intermediate", "advanced", "foundational"):
            if base[k] > 0:
                base[k] -= 1
                break
    return base


def _fallback_candidates(ast: Dict[str, Any], total: int) -> List[_Candidate]:
    """Always-available grounded questions so the engine can never return < 5."""
    span = _span(ast, total)
    fn = _primary_function(ast)
    p = _fn_pointer(fn, total) if fn else span
    out = [
        _Candidate(
            category=CAT_ALGORITHM,
            text="Summarize the overall purpose of this code and how its parts work together.",
            pointer=span,
            concept="Module overview",
            difficulty="foundational",
            evaluation_focus="Provides a coherent high-level summary.",
            priority=90,
            anchor="overview",
        ),
        _Candidate(
            category=CAT_VARIABLE,
            text=f"Pick the most important value tracked between lines {p['start_line']} and {p['end_line']} and explain how it flows through the code.",
            pointer=p,
            concept="Data flow",
            difficulty="intermediate",
            evaluation_focus="Traces a value through the code with reasoning.",
            priority=92,
            anchor="dataflow",
        ),
        _Candidate(
            category=CAT_DESIGN,
            text="Which design decision in this code are you most confident about, and why is it appropriate?",
            pointer=span,
            concept="Design decisions",
            difficulty="intermediate",
            evaluation_focus="Justifies a design choice.",
            priority=94,
            anchor="designfallback",
        ),
        _Candidate(
            category=CAT_EDGE_CASE,
            text="Identify one input that could break this code and explain what would happen.",
            pointer=p,
            concept="Edge-case handling",
            difficulty="advanced",
            evaluation_focus="Names a concrete failing input.",
            priority=96,
            anchor="edgefallback",
        ),
        _Candidate(
            category=CAT_DEBUGGING,
            text="If a reviewer reported a bug in this code, describe how you would locate it.",
            pointer=span,
            concept="Debugging strategy",
            difficulty="intermediate",
            evaluation_focus="Describes a systematic debugging approach.",
            priority=98,
            anchor="debugfallback",
        ),
    ]
    return out


def _select(candidates: List[_Candidate], count: int, target: Dict[str, int]) -> List[_Candidate]:
    """Greedily choose `count` candidates: diverse categories + difficulty distribution."""
    # Sort by priority (most important first), then prefer more advanced where tied.
    ordered = sorted(
        candidates,
        key=lambda c: (c.priority, _DIFFICULTIES.index(c.difficulty) if c.difficulty in _DIFFICULTIES else 1),
    )

    selected: List[_Candidate] = []
    used_categories: set = set()
    used_anchors: set = set()
    difficulty_counts = {d: 0 for d in _DIFFICULTIES}

    def _try_add(c: _Candidate, *, require_unique_category: bool) -> bool:
        if len(selected) >= count:
            return False
        if require_unique_category and c.category in used_categories:
            return False
        if c.anchor in used_anchors:
            return False
        if any(_similar(c.text, s.text) for s in selected):
            return False
        selected.append(c)
        used_categories.add(c.category)
        used_anchors.add(c.anchor)
        difficulty_counts[c.difficulty] = difficulty_counts.get(c.difficulty, 0) + 1
        return True

    # Pass 1: distinct categories, respecting difficulty quotas.
    for c in ordered:
        if len(selected) >= count:
            break
        if difficulty_counts.get(c.difficulty, 0) >= target.get(c.difficulty, count):
            continue
        _try_add(c, require_unique_category=True)

    # Pass 2: fill remaining slots with any unused category (still near-duplicate free).
    for c in ordered:
        if len(selected) >= count:
            break
        _try_add(c, require_unique_category=True)

    # Pass 3: allow category reuse if we are still short.
    for c in ordered:
        if len(selected) >= count:
            break
        _try_add(c, require_unique_category=False)

    return selected


# --- public API ----------------------------------------------------------------

def validate_generated_questions(
    questions: Sequence[Dict[str, Any]],
    ast: Dict[str, Any],
    source_code: str,
    *,
    require_exactly: Optional[int] = None,
) -> List[str]:
    """Return a list of human-readable problems; empty list means all questions are valid."""
    issues: List[str] = []
    total_lines = max(len(source_code.splitlines()), 1)
    valid_functions = {f.get("name") for f in (ast.get("functions") or [])}
    valid_classes = {c.get("name") for c in (ast.get("classes") or [])}
    symbol_spans = {
        str(item.get("name")): (int(item.get("start_line", 0)), int(item.get("end_line", 0)))
        for item in list(ast.get("functions") or []) + list(ast.get("classes") or [])
        if item.get("name")
    }
    valid_variables = {v.get("name") for v in (ast.get("variables") or [])}
    valid_symbols = {s for s in (valid_functions | valid_classes) if s}

    if require_exactly is not None and len(questions) != require_exactly:
        issues.append(f"Expected exactly {require_exactly} questions, got {len(questions)}.")

    seen_texts: List[str] = []
    for idx, q in enumerate(questions, start=1):
        text = (q.get("question_text") or "").strip()
        if len(text) < 5:
            issues.append(f"Question {idx} text is too short.")
        pointer = q.get("source_pointer") or {}
        s, e = int(pointer.get("start_line", 0)), int(pointer.get("end_line", 0))
        if s < 1 or e < s or e > total_lines:
            issues.append(f"Question {idx} has an out-of-bounds line range {s}-{e} (code has {total_lines} lines).")
        fname = pointer.get("function_name")
        if fname and valid_symbols and fname not in valid_symbols:
            issues.append(f"Question {idx} references non-existent function '{fname}'.")
        if fname in symbol_spans:
            symbol_start, symbol_end = symbol_spans[str(fname)]
            if s < symbol_start or e > symbol_end:
                issues.append(
                    f"Question {idx} pointer range {s}-{e} does not stay inside "
                    f"'{fname}' ({symbol_start}-{symbol_end})."
                )
        # Identifier grounding: any `backticked` identifier must exist somewhere in the code.
        for ident in re.findall(r"`([A-Za-z_][A-Za-z0-9_]*)`", text):
            if ident in valid_symbols or ident in valid_variables:
                continue
            if re.search(rf"\b{re.escape(ident)}\b", source_code):
                continue
            issues.append(f"Question {idx} references identifier '{ident}' that does not appear in the code.")
        if any(_similar(text, prev) for prev in seen_texts):
            issues.append(f"Question {idx} is a near-duplicate of an earlier question.")
        # Any line number cited in the prose must exist in the submitted source.
        for bad_line in _out_of_bounds_line_refs(text, total_lines):
            issues.append(
                f"Question {idx} cites line {bad_line} which is outside the code "
                f"(1-{total_lines})."
            )
        seen_texts.append(text)

    return issues


def _filter_valid(candidates: List[_Candidate], ast: Dict[str, Any], source_code: str) -> List[_Candidate]:
    good: List[_Candidate] = []
    for c in candidates:
        issues = validate_generated_questions([c.to_question()], ast, source_code)
        if not issues:
            good.append(c)
    return good


def generate_baseline_questions(
    source_code: str,
    ast_summary: Dict[str, Any],
    identified_concepts: Optional[List[Dict[str, Any]]] = None,
    assessment: Optional[Dict[str, Any]] = None,
    count: int = 5,
) -> List[Dict[str, Any]]:
    """Generate exactly `count` grounded questions using rules only — no LLM required."""
    ast = ast_summary or {}
    total_lines = max(len(source_code.splitlines()), 1)
    concepts = identified_concepts or []

    cfg: Dict[str, Any] = {}
    if concepts:
        cfg["algorithm_concept"] = concepts[0].get("name", "Algorithmic strategy")
    if assessment and assessment.get("requirements"):
        cfg["requirement"] = assessment["requirements"]

    raw: List[_Candidate] = []
    for gen in _GENERATORS:
        try:
            raw.extend(gen(ast, total_lines, cfg))
        except Exception:
            # A single generator failing must never break the engine.
            continue

    valid = _filter_valid(raw, ast, source_code)

    complexity = float(ast.get("complexity_score", 0.0) or 0.0)
    target = _distribution_target(count, complexity)
    selected = _select(valid, count, target)

    if len(selected) < count:
        # Top up with always-available grounded fallbacks.
        fallbacks = _filter_valid(_fallback_candidates(ast, total_lines), ast, source_code)
        selected = _select(selected + fallbacks, count, _distribution_target(count, complexity))

    # Absolute safety net: if somehow still short, relax dedup by cloning distinct fallbacks.
    if len(selected) < count:
        pool = _fallback_candidates(ast, total_lines)
        i = 0
        while len(selected) < count and pool:
            cand = pool[i % len(pool)]
            cand.text = f"{cand.text} (aspect {i + 2})"
            selected.append(cand)
            i += 1

    return [c.to_question() for c in selected[:count]]
