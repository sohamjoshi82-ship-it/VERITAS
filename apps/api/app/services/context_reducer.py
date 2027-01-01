"""AST-guided prompt context reduction with original line numbers preserved."""

from __future__ import annotations

from typing import Any, Dict, List, Tuple

from app.core.config import get_settings


def relevant_code_context(source: str, ast_summary: Dict[str, Any], *, budget: int = 12000) -> str:
    """Return all small submissions or representative AST function excerpts.

    Excerpts always carry source line numbers so downstream grounding validators
    can check claims against the original file. Large module-level regions are
    omitted instead of silently renumbering code.
    """
    lines = source.splitlines()
    if not lines:
        return "(empty source file)"
    budget = max(1000, min(int(budget), int(get_settings().LLM_MAX_CONTEXT_CHARS)))
    numbered = "\n".join(f"{i + 1}: {line}" for i, line in enumerate(lines))
    if len(numbered) <= budget:
        return numbered

    spans: List[Tuple[int, int, str]] = []
    for fn in (ast_summary or {}).get("functions", []) or []:
        try:
            start = int(fn["start_line"])
            end = int(fn["end_line"])
            name = str(fn["name"])
        except (KeyError, TypeError, ValueError):
            continue
        if 1 <= start <= end <= len(lines):
            spans.append((start, end, name))
    spans.sort(key=lambda item: (item[0], item[1]))
    if not spans:
        head = "\n".join(f"{i + 1}: {line}" for i, line in enumerate(lines[: min(60, len(lines))]))
        return head[:budget] + "\n[remaining module context omitted by configured context budget]"

    selected: List[str] = []
    used = 0
    for start, end, name in spans:
        block_lines = [f"{i}: {lines[i - 1]}" for i in range(start, end + 1)]
        block = f"## {name} (source lines {start}-{end})\n" + "\n".join(block_lines)
        if len(block) <= budget - used:
            selected.append(block)
            used += len(block) + 2
            continue
        remaining = budget - used
        if remaining > 120:
            clipped = block[: remaining - 70]
            selected.append(clipped + "\n[function excerpt truncated at context budget]")
        break
    return "\n\n".join(selected) or "[no source excerpt fits configured context budget]"


def compact_ast_summary(ast_summary: Dict[str, Any], *, max_items: int = 80) -> Dict[str, Any]:
    """Keep high-value AST facts while bounding repeated arrays in prompts."""
    if not isinstance(ast_summary, dict):
        return {}
    max_items = max(8, min(int(max_items), 200))
    result: Dict[str, Any] = {}
    for key, value in ast_summary.items():
        if isinstance(value, list):
            result[key] = value[:max_items]
            if len(value) > max_items:
                result[f"{key}_truncated"] = True
        elif isinstance(value, dict):
            result[key] = {
                subkey: subvalue[:max_items] if isinstance(subvalue, list) else subvalue
                for subkey, subvalue in list(value.items())[:max_items]
            }
        elif isinstance(value, (str, int, float, bool)) or value is None:
            result[key] = value[:2000] if isinstance(value, str) else value
    return result
