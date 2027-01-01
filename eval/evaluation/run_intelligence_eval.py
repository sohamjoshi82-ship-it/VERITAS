"""Compare deterministic, local, and configured cloud intelligence on safe fixtures.

This harness reports measured outputs and heuristic/structural checks only. It
does not establish that one provider is more accurate than another.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import math
import statistics
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from app.core.config import get_settings  # noqa: E402
from app.services.ast_analyzer import analyze_python_code, format_numbered_code  # noqa: E402
from app.services.providers.base import BaseProvider  # noqa: E402
from app.services.providers.gemini import GeminiProvider  # noqa: E402
from app.services.providers.openai_compatible import OpenAICompatibleProvider  # noqa: E402
from app.services.prompt_loader import render_prompt  # noqa: E402
from app.services.rule_engine import generate_baseline_questions, validate_generated_questions  # noqa: E402
from app.services.viva_service import GeneratedQuestion, QuestionGenerationOutput, validate_questions_against_ast  # noqa: E402

DATASET_PATH = ROOT / "eval" / "evaluation" / "dataset.json"
PROMPT_PATH = ROOT / "packages" / "prompts" / "question_generation" / "v1.json"


def _provider_from_env(role: str, settings) -> Optional[BaseProvider]:
    """Create one named evaluation provider without printing or persisting keys."""
    kind = os.getenv(f"EVAL_{role}_PROVIDER", "").strip().lower()
    if not kind and role == "PRIMARY":
        kind = (settings.LLM_PROVIDER or "").strip().lower()
    if not kind and role == "LOCAL" and settings.LLM_LOCAL_ENABLED:
        kind = "ollama"
    if not kind:
        return None

    if kind == "ollama":
        base = os.getenv("EVAL_LOCAL_BASE_URL") or os.getenv("OLLAMA_BASE_URL")
        if not base and role == "PRIMARY" and settings.LLM_PROVIDER == "ollama":
            base = settings.LLM_BASE_URL
        if not base and role == "LOCAL":
            base = settings.LLM_LOCAL_BASE_URL or "http://127.0.0.1:11434/v1"
        return OpenAICompatibleProvider(
            name="ollama",
            base_url=base or "http://127.0.0.1:11434/v1",
            api_key=os.getenv("EVAL_LOCAL_API_KEY", "") or settings.LLM_LOCAL_API_KEY,
            model=os.getenv("EVAL_LOCAL_MODEL") or (
                settings.LLM_MODEL if role == "PRIMARY" and settings.LLM_PROVIDER == "ollama"
                else settings.LLM_LOCAL_MODEL or "qwen3:1.7b"
            ),
            requires_key=False,
            supports_response_format=False,
            disable_thinking=True,
        )

    if kind == "gemini":
        key = os.getenv(f"EVAL_{role}_API_KEY") or (settings.LLM_API_KEY if role == "PRIMARY" else "")
        model = os.getenv(f"EVAL_{role}_MODEL") or (settings.LLM_MODEL if role == "PRIMARY" else "gemini-2.0-flash")
        return GeminiProvider(api_key=key, model=model)

    if kind in {"openai", "openai_compatible", "cloud", "groq", "openrouter"}:
        role_secondary = role == "SECONDARY"
        configured_kind = kind
        default_urls = {"groq": "https://api.groq.com/openai/v1", "openrouter": "https://openrouter.ai/api/v1", "cloud": "https://api.openai.com/v1", "openai": "https://api.openai.com/v1", "openai_compatible": "https://api.openai.com/v1"}
        default_models = {"groq": "openai/gpt-oss-20b", "openrouter": "z-ai/glm-5.3:free", "cloud": "gpt-4o-mini", "openai": "gpt-4o-mini", "openai_compatible": "gpt-4o-mini"}
        app_provider = settings.LLM_SECONDARY_PROVIDER if role_secondary else settings.LLM_PROVIDER
        app_matches = app_provider == kind or (kind == "cloud" and app_provider in {"openai", "openai_compatible"})
        app_base = settings.LLM_SECONDARY_BASE_URL if role_secondary else settings.LLM_BASE_URL
        app_model = settings.LLM_SECONDARY_MODEL if role_secondary else settings.LLM_MODEL
        app_key = settings.LLM_SECONDARY_API_KEY if role_secondary else settings.LLM_API_KEY
        base = os.getenv(f"EVAL_{role}_BASE_URL") or (app_base if app_matches else "") or default_urls.get(kind, "https://api.openai.com/v1")
        model = os.getenv(f"EVAL_{role}_MODEL") or (app_model if app_matches else "") or default_models.get(kind, "gpt-4o-mini")
        key = os.getenv(f"EVAL_{role}_API_KEY") or (app_key if app_matches else "")
        headers = {}
        if kind == "openrouter":
            if settings.OPENROUTER_HTTP_REFERER:
                headers["HTTP-Referer"] = settings.OPENROUTER_HTTP_REFERER
            if settings.OPENROUTER_APP_TITLE:
                headers["X-Title"] = settings.OPENROUTER_APP_TITLE
        return OpenAICompatibleProvider(
            name=configured_kind,
            base_url=base,
            api_key=key,
            model=model,
            requires_key=True,
            supports_response_format=True,
            extra_headers=headers,
        )
    raise ValueError(f"Unsupported EVAL_{role}_PROVIDER value: {kind}")


def _render_prompt(prompt_doc: Dict[str, Any], source: str, ast: Dict[str, Any], concepts: List[Dict[str, Any]], case: Dict[str, Any]) -> Tuple[str, str]:
    system = prompt_doc["system"]
    user = render_prompt(prompt_doc["user_template"],
        concepts=json.dumps(concepts, indent=2),
        ast_summary=json.dumps(ast, indent=2),
        numbered_code=format_numbered_code(source),
    )
    rubric = case.get("faculty_rubric", [])
    if rubric:
        user += "\n\n### Faculty rubric (assessment requirements)\n" + json.dumps(rubric, indent=2)
    return system, user


def _question_metrics(questions: List[Dict[str, Any]], case: Dict[str, Any], ast: Dict[str, Any], source: str) -> Dict[str, Any]:
    issues = validate_generated_questions(questions, ast, source, require_exactly=5)
    total_lines = max(1, len(source.splitlines()))
    symbols = set(case["expected_symbols"])
    terms = [term.casefold() for term in case["relevance_terms"]]
    rubric_tags = [str(tag).casefold() for tag in case.get("rubric_tags", [])]
    grounded = 0
    relevant = 0
    pointer_matches_symbol = 0
    all_texts: List[str] = []
    symbol_spans = {
        str(node.get("name")): (int(node.get("start_line", 0)), int(node.get("end_line", 0)))
        for group in (ast.get("functions", []), ast.get("classes", []))
        for node in group
        if node.get("name")
    }
    for q in questions:
        pointer = q.get("source_pointer") or {}
        start, end = int(pointer.get("start_line", 0) or 0), int(pointer.get("end_line", 0) or 0)
        fn = pointer.get("function_name")
        has_grounded_pointer = 1 <= start <= end <= total_lines and (not fn or fn in symbols)
        span = symbol_spans.get(str(fn)) if fn else None
        if span is None:
            matches_symbol = not fn and 1 <= start <= end <= total_lines
        else:
            matches_symbol = span[0] <= start <= span[1] and span[0] <= end <= span[1]
        pointer_matches_symbol += bool(matches_symbol)
        # The engine's static validator also checks identifiers, ranges and duplicates.
        individually_valid = not validate_generated_questions([q], ast, source)
        grounded += bool(has_grounded_pointer and individually_valid and matches_symbol)
        text = " ".join(str(q.get(k, "")) for k in ("question_text", "related_concept", "evaluation_focus")).casefold()
        relevant += bool((fn and fn in symbols) or any(term in text for term in terms))
        all_texts.append(text)
    all_questions_text = " ".join(all_texts) if questions else ""
    rubric_covered = 0
    for tag in rubric_tags:
        words = [word for word in re.findall(r"[a-z0-9]+", tag) if len(word) > 2]
        if tag in all_questions_text or (words and all(word in all_questions_text for word in words)):
            rubric_covered += 1
    return {
        "question_count": len(questions),
        "grounded_question_rate": round(grounded / len(questions), 3) if questions else 0.0,
        "pointer_matches_symbol_rate": round(pointer_matches_symbol / len(questions), 3) if questions else 0.0,
        "heuristic_relevance_rate": round(relevant / len(questions), 3) if questions else 0.0,
        "rubric_alignment_rate": round(rubric_covered / len(rubric_tags), 3) if rubric_tags else None,
        "duplicate_question_rate": round((len(all_texts) - len(set(all_texts))) / len(all_texts), 3) if all_texts else 0.0,
        "quality_valid": not issues,
        "validation_issue_count": len(issues),
        "validation_issues": issues[:12],
    }


async def _call(provider: BaseProvider, system: str, user: str, timeout: float, retries: int,
                pricing_role: str = "PRIMARY") -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    start = time.perf_counter()
    try:
        raw = await provider.complete_json(system, user, timeout=timeout, retries=retries, backoff=0.2)
        elapsed_ms = (time.perf_counter() - start) * 1000
        try:
            data = json.loads(raw)
            parsed = QuestionGenerationOutput.model_validate(data)
            usage = getattr(provider, "last_usage", {}) or {}
            input_tokens = usage.get("prompt_tokens", usage.get("input_tokens", usage.get("promptTokenCount")))
            output_tokens = usage.get("completion_tokens", usage.get("output_tokens", usage.get("candidatesTokenCount")))
            try:
                input_tokens = max(0, int(input_tokens)) if input_tokens is not None else None
            except (TypeError, ValueError):
                input_tokens = None
            try:
                output_tokens = max(0, int(output_tokens)) if output_tokens is not None else None
            except (TypeError, ValueError):
                output_tokens = None
            settings = get_settings()
            secondary = pricing_role == "SECONDARY"
            prefix = "LLM_SECONDARY_" if secondary else "LLM_"
            input_rate = os.getenv(f"EVAL_{pricing_role}_INPUT_USD_PER_MILLION_TOKENS", "") or getattr(settings, prefix + "INPUT_USD_PER_MILLION_TOKENS")
            output_rate = os.getenv(f"EVAL_{pricing_role}_OUTPUT_USD_PER_MILLION_TOKENS", "") or getattr(settings, prefix + "OUTPUT_USD_PER_MILLION_TOKENS")
            pricing_source = os.getenv(f"EVAL_{pricing_role}_PRICING_SOURCE", "") or getattr(settings, prefix + "PRICING_SOURCE")
            pricing_as_of = os.getenv(f"EVAL_{pricing_role}_PRICING_AS_OF", "") or getattr(settings, prefix + "PRICING_AS_OF")
            estimated_cost = None
            if input_tokens is not None and output_tokens is not None and str(input_rate).strip() and str(output_rate).strip() and pricing_source.strip() and pricing_as_of.strip():
                try:
                    estimated_cost = (input_tokens * float(input_rate) + output_tokens * float(output_rate)) / 1_000_000
                except (TypeError, ValueError):
                    estimated_cost = None
            return {"questions": [q.model_dump() for q in parsed.questions]}, {
                "status": "ok", "latency_ms": round(elapsed_ms, 2), "schema_valid": True,
                "failure_kind": None, "retry_policy_requested": retries,
                "input_tokens": input_tokens, "output_tokens": output_tokens,
                "estimated_cost_usd": estimated_cost,
                "pricing_source": pricing_source or None, "pricing_as_of": pricing_as_of or None,
            }
        except Exception as exc:
            return None, {
                "status": "invalid_output", "latency_ms": round(elapsed_ms, 2), "schema_valid": False,
                "failure_kind": type(exc).__name__, "retry_policy_requested": retries,
                "input_tokens": None, "output_tokens": None, "estimated_cost_usd": None,
            }
    except Exception as exc:
        return None, {
            "status": "provider_failure", "latency_ms": round((time.perf_counter() - start) * 1000, 2),
            "schema_valid": False, "failure_kind": getattr(exc, "kind", type(exc).__name__),
            "http_status": getattr(exc, "status_code", None),
            "provider_error_code": getattr(exc, "provider_code", None),
            "retry_after_seconds": getattr(exc, "retry_after_seconds", None),
            "retry_policy_requested": retries, "input_tokens": None, "output_tokens": None,
            "estimated_cost_usd": None,
        }


async def run(args: argparse.Namespace) -> Dict[str, Any]:
    settings = get_settings()
    dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    prompt_doc = json.loads(PROMPT_PATH.read_text(encoding="utf-8"))
    providers: Dict[str, Optional[BaseProvider]] = {
        "local": _provider_from_env("LOCAL", settings),
        "primary_cloud": _provider_from_env("PRIMARY", settings),
        "secondary_cloud": _provider_from_env("SECONDARY", settings),
    }
    report: Dict[str, Any] = {
        "dataset_version": dataset["version"],
        "privacy_note": dataset["privacy"],
        "cloud_calls_allowed": bool(args.allow_cloud),
        "provider_results": {},
        "deterministic_results": [],
        "hybrid_results": [],
        "benchmark_policy": "Faculty ratings are authoritative. Code-grounding checks and relevance/rubric heuristics are screening measurements only.",
        "interpretation": "Measurements and heuristic checks only; no comparative accuracy claim is made.",
        "runs_per_case": max(1, args.runs),
        "cost_semantics": "Estimated cost is reported only when provider token usage and explicitly configured dated pricing are both available; it is not a billed amount.",
    }
    configured: Dict[str, BaseProvider] = {}
    for name, provider in providers.items():
        if provider is None or not provider.is_configured():
            report["provider_results"][name] = {"status": "not_configured", "cases": []}
            continue
        if name.endswith("cloud") and not args.allow_cloud:
            report["provider_results"][name] = {"status": "skipped_privacy_policy", "cases": []}
            continue
        configured[name] = provider

    semaphore = asyncio.Semaphore(max(1, args.concurrency))
    rate_limited_providers: set[str] = set()
    async def one_provider_case(provider: BaseProvider, provider_key: str, case: Dict[str, Any], source: str, ast: Dict[str, Any], concepts: List[Dict[str, Any]]) -> Dict[str, Any]:
        system, user = _render_prompt(prompt_doc, source, ast, concepts, case)
        async with semaphore:
            available = await provider.health_check(timeout=min(3.0, args.timeout))
            if not available:
                runs = [{"status": "unavailable", "latency_ms": 0.0, "schema_valid": False, "failure_kind": "health_check_failed", "quality_valid": False, "input_tokens": None, "output_tokens": None, "estimated_cost_usd": None}]
            else:
                runs = []
                for _ in range(max(1, args.runs)):
                    if provider.name in rate_limited_providers:
                        payload, metrics = None, {"status": "not_attempted_rate_limit", "latency_ms": 0.0,
                            "schema_valid": False, "failure_kind": "rate_limit", "http_status": 429,
                            "retry_policy_requested": 0, "input_tokens": None, "output_tokens": None,
                            "estimated_cost_usd": None}
                    else:
                        payload, metrics = await _call(provider, system, user, args.timeout, args.retries,
                                                       "SECONDARY" if provider_key == "secondary_cloud" else "PRIMARY")
                        if metrics.get("failure_kind") == "rate_limit":
                            rate_limited_providers.add(provider.name)
                    if payload:
                        metrics.update(_question_metrics(payload["questions"], case, ast, source))
                        metrics["submission_reference_valid"] = metrics["quality_valid"]
                    else:
                        metrics.update({"question_count": 0, "grounded_question_rate": 0.0,
                            "pointer_matches_symbol_rate": 0.0, "heuristic_relevance_rate": 0.0,
                            "rubric_alignment_rate": None, "duplicate_question_rate": 0.0,
                            "quality_valid": False, "submission_reference_valid": False,
                            "validation_issue_count": 0, "validation_issues": []})
                    runs.append(metrics)
        summary = _summarize(runs)
        return {"case_id": case["id"], "provider": provider.name, "model": provider.model,
                "runs": runs, **summary}

    def baseline_row(case, baseline, ast, source, valid):
        metrics = _question_metrics(baseline, case, ast, source)
        return {"case_id": case["id"], "question_count": len(baseline), "schema_valid": True,
            "grounded_question_rate": metrics["grounded_question_rate"],
            "pointer_matches_symbol_rate": metrics["pointer_matches_symbol_rate"],
            "heuristic_relevance_rate": metrics["heuristic_relevance_rate"],
            "rubric_alignment_rate": metrics["rubric_alignment_rate"],
            "duplicate_question_rate": metrics["duplicate_question_rate"],
            "quality_valid": valid, "validation_issues": validate_generated_questions(baseline, ast, source, require_exactly=5)}

    for case in dataset["cases"][:args.max_cases or None]:
        source_path = ROOT / "eval" / case["source"]
        source = source_path.read_text(encoding="utf-8")
        ast = analyze_python_code(source).model_dump()
        concepts = [{"name": symbol, "source": "deterministic_ast"} for symbol in case["expected_symbols"] if symbol in {f.get("name") for f in ast.get("functions", [])} | {c.get("name") for c in ast.get("classes", [])}]
        deterministic_start = time.perf_counter()
        rubric = case.get("faculty_rubric", [])
        assessment = {"title": case["id"], "requirements": "; ".join(row["description"] for row in rubric)}
        baseline = generate_baseline_questions(source, ast, concepts, assessment, count=5)
        deterministic_latency = round((time.perf_counter() - deterministic_start) * 1000, 2)
        baseline_issues = validate_generated_questions(baseline, ast, source, require_exactly=5)
        baseline_valid = not baseline_issues
        deterministic_metrics = _question_metrics(baseline, case, ast, source)
        det = baseline_row(case, baseline, ast, source, baseline_valid)
        det["latency_ms"] = deterministic_latency
        report["deterministic_results"].append(det)
        for name, provider in configured.items():
            row = await one_provider_case(provider, name, case, source, ast, concepts)
            row["deterministic_fallback_available"] = baseline_valid
            failed_runs = [r for r in row["runs"] if r["status"] != "ok" or not r.get("quality_valid")]
            row["fallback_action"] = "use_deterministic_baseline" if failed_runs and baseline_valid else "none"
            row["fallback_recovered"] = len(failed_runs) / max(1, len(row["runs"])) if baseline_valid else 0.0
            entry = report["provider_results"].setdefault(name, {
                "status": "evaluated", "provider": provider.name, "model": provider.model, "cases": []
            })
            entry["cases"].append(row)

        # The benchmark task is complex viva generation. Hybrid routing tries
        # configured cloud providers in order, validates every response under the
        # same contract, then uses the deterministic baseline. Local Ollama is not
        # eligible for this task class.
        primary_candidates = [(n, configured[n]) for n in ("primary_cloud", "secondary_cloud") if n in configured]
        hybrid_runs = []
        system, user = _render_prompt(prompt_doc, source, ast, concepts, case)
        for _ in range(max(1, args.runs)):
            tried = []
            attempts = []
            accepted = None
            total_latency = 0.0
            for provider_key, provider in primary_candidates:
                tried.append(provider.name)
                if provider.name in rate_limited_providers:
                    attempt = {"status": "not_attempted_rate_limit", "latency_ms": 0.0,
                               "schema_valid": False, "failure_kind": "rate_limit", "http_status": 429}
                else:
                    async with semaphore:
                        if not await provider.health_check(timeout=min(3.0, args.timeout)):
                            attempt = {"status": "unavailable", "latency_ms": 0.0, "schema_valid": False, "failure_kind": "health_check_failed"}
                        else:
                            payload, attempt = await _call(provider, system, user, args.timeout, args.retries,
                                "SECONDARY" if provider_key == "secondary_cloud" else "PRIMARY")
                            if payload:
                                attempt.update(_question_metrics(payload["questions"], case, ast, source))
                            else:
                                attempt["quality_valid"] = False
                            if attempt.get("failure_kind") == "rate_limit":
                                rate_limited_providers.add(provider.name)
                total_latency += float(attempt.get("latency_ms", 0))
                attempts.append({"provider": provider.name, **attempt})
                if attempt.get("status") == "ok" and attempt.get("quality_valid"):
                    accepted = {"source": provider.name, **attempt}
                    break
            if accepted is None:
                accepted = {"source": "deterministic", **baseline_row(case, baseline, ast, source, baseline_valid),
                            "status": "deterministic_fallback", "schema_valid": True,
                            "fallback_success": baseline_valid, "latency_ms": total_latency + deterministic_latency,
                            "tried_providers": tried, "attempts": attempts}
            else:
                accepted.update({"fallback_success": False, "latency_ms": total_latency,
                                 "tried_providers": tried, "attempts": attempts})
            hybrid_runs.append(accepted)
        hybrid_entry = {"case_id": case["id"], "runs": hybrid_runs, **_summarize(hybrid_runs)}
        report["hybrid_results"].append(hybrid_entry)

    report["provider_summaries"] = {
        name: _summarize([run for case in entry.get("cases", []) for run in case.get("runs", [])])
        for name, entry in report["provider_results"].items()
    }
    report["hybrid_summary"] = _summarize([run for case in report["hybrid_results"] for run in case.get("runs", [])])

    return report


def _summarize(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    if not rows:
        return {"samples": 0, "average_latency_ms": None, "median_latency_ms": None,
                "p95_latency_ms": None, "successful_response_rate": None,
                "timeout_rate": None, "provider_failure_rate": None,
                "rate_limited_skip_rate": None,
                "schema_validity_rate": None, "average_relevance_heuristic": None,
                "average_rubric_heuristic": None, "average_grounding_rate": None,
                "average_duplicate_question_rate": None, "fallback_success_rate": None,
                "input_tokens": None, "output_tokens": None, "estimated_cost_usd": None}
    latencies = [max(0.0, float(row.get("latency_ms", 0))) for row in rows]
    attempts = [attempt for row in rows for attempt in row.get("attempts", [])]
    def ratio(predicate):
        return round(sum(bool(predicate(row)) for row in rows) / len(rows), 3)
    def average(key):
        values = [float(row[key]) for row in rows if row.get(key) is not None]
        return round(statistics.mean(values), 3) if values else None
    usage_rows = attempts or rows
    token_rows = [row for row in usage_rows if row.get("input_tokens") is not None and row.get("output_tokens") is not None]
    cost_rows = [row["estimated_cost_usd"] for row in usage_rows if row.get("estimated_cost_usd") is not None]
    return {
        "samples": len(rows),
        "average_latency_ms": round(statistics.mean(latencies), 2),
        "median_latency_ms": round(statistics.median(latencies), 2),
        "p95_latency_ms": round(sorted(latencies)[max(0, math.ceil(0.95 * len(latencies)) - 1)], 2) if len(latencies) >= 20 else None,
        "p95_note": None if len(latencies) >= 20 else "requires at least 20 samples",
        "successful_response_rate": ratio(lambda r: r.get("status") == "ok"),
        "timeout_rate": (sum(r.get("failure_kind") == "timeout" for r in attempts) / len(attempts)) if attempts else ratio(lambda r: r.get("failure_kind") == "timeout"),
        "provider_failure_rate": (sum(r.get("status") in {"provider_failure", "unavailable"} for r in attempts) / len(attempts)) if attempts else ratio(lambda r: r.get("status") in {"provider_failure", "unavailable"}),
        "rate_limited_skip_rate": (sum(r.get("status") == "not_attempted_rate_limit" for r in attempts) / len(attempts)) if attempts else ratio(lambda r: r.get("status") == "not_attempted_rate_limit"),
        "schema_validity_rate": ratio(lambda r: r.get("schema_valid") is True),
        "average_relevance_heuristic": average("heuristic_relevance_rate"),
        "average_rubric_heuristic": average("rubric_alignment_rate"),
        "average_grounding_rate": average("grounded_question_rate"),
        "average_duplicate_question_rate": average("duplicate_question_rate"),
        "fallback_success_rate": ratio(lambda r: r.get("fallback_success") is True),
        "input_tokens": sum(int(r["input_tokens"]) for r in token_rows) if token_rows else None,
        "output_tokens": sum(int(r["output_tokens"]) for r in token_rows) if token_rows else None,
        "estimated_cost_usd": round(sum(float(x) for x in cost_rows), 10) if cost_rows else None,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-cloud", action="store_true", help="Allow sending the approved synthetic eval fixtures to configured cloud providers.")
    parser.add_argument("--max-cases", type=int, default=0, help="Limit number of dataset cases (0 means all).")
    parser.add_argument("--timeout", type=float, default=float(os.getenv("EVAL_TIMEOUT_SECONDS", "20")))
    parser.add_argument("--retries", type=int, default=1)
    parser.add_argument("--concurrency", type=int, default=1)
    parser.add_argument("--runs", type=int, default=1, help="Repeat each provider/case pair to measure latency distributions; P95 is emitted with at least 20 samples.")
    parser.add_argument("--output", type=Path, help="Optional path for JSON results. Defaults to stdout.")
    args = parser.parse_args()
    report = asyncio.run(run(args))
    rendered = json.dumps(report, indent=2, ensure_ascii=False)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered + "\n", encoding="utf-8")
        print(f"Wrote evaluation measurements to {args.output}")
        for name, entry in report["provider_results"].items():
            print(f"{name}: {entry['status']} ({len(entry.get('cases', []))} cases)")
    else:
        print(rendered)


if __name__ == "__main__":
    main()
