import asyncio
import json
from pathlib import Path

from run_intelligence_eval import ROOT, _call, _question_metrics, _summarize
from app.services.ast_analyzer import analyze_python_code
from app.services.rule_engine import generate_baseline_questions, validate_generated_questions


def test_line_pointer_must_match_its_function_span():
    source = "\n".join(["def init():", "    return 1", "", "def work():", "    return 2"])
    ast = {
        "functions": [
            {"name": "init", "start_line": 1, "end_line": 2},
            {"name": "work", "start_line": 4, "end_line": 5},
        ],
        "classes": [],
        "variables": [],
    }
    case = {"expected_symbols": ["init", "work"], "relevance_terms": ["work"]}
    questions = [
        {
            "question_text": "Explain work.",
            "question_type": "explain_implementation",
            "source_pointer": {"function_name": "work", "start_line": 1, "end_line": 2},
            "related_concept": "work",
            "difficulty": "foundational",
            "evaluation_focus": "work",
        }
        for _ in range(5)
    ]
    metrics = _question_metrics(questions, case, ast, source)
    assert metrics["pointer_matches_symbol_rate"] == 0.0
    assert metrics["grounded_question_rate"] == 0.0


def test_schema_failure_is_reported_without_leaking_provider_content():
    class Provider:
        name = "fake"

        async def complete_json(self, *args, **kwargs):
            return "not-json"

    _, metrics = asyncio.run(_call(Provider(), "system", "user", timeout=1, retries=0))
    assert metrics["status"] == "invalid_output"
    assert metrics["schema_valid"] is False
    assert "not-json" not in json.dumps(metrics)


def test_provider_failure_kind_is_reported():
    class Provider:
        name = "fake"

        async def complete_json(self, *args, **kwargs):
            raise RuntimeError("provider key should not be surfaced")

    _, metrics = asyncio.run(_call(Provider(), "system", "user", timeout=1, retries=0))
    assert metrics["status"] == "provider_failure"
    assert metrics["failure_kind"] == "RuntimeError"
    assert "provider key" not in json.dumps(metrics)


def test_deterministic_fixture_questions_align_with_function_spans():
    source = (ROOT / "eval" / "samples" / "lru_cache.py").read_text(encoding="utf-8")
    ast = analyze_python_code(source).model_dump()
    questions = generate_baseline_questions(source, ast, [], None, count=5)
    case = {"expected_symbols": ["LRUCache", "__init__", "get", "put"], "relevance_terms": ["cache"], "rubric_tags": []}

    metrics = _question_metrics(questions, case, ast, source)
    # Regression: the earlier baseline pointed questions about `put` at lines 5–6
    # in __init__. Generated and validated spans must now agree with the AST.
    assert validate_generated_questions(questions, ast, source, require_exactly=5) == []
    assert metrics["pointer_matches_symbol_rate"] == 1.0


def test_dataset_has_synthetic_reviewable_examples_and_valid_rubrics():
    dataset = json.loads((ROOT / "eval" / "evaluation" / "dataset.json").read_text(encoding="utf-8"))
    assert dataset["dataset_status"] == "synthetic_examples_pending_faculty_review"
    assert len(dataset["cases"]) >= 10
    topics = {topic for case in dataset["cases"] for topic in case["topics"]}
    assert {"arrays", "linked lists", "stacks", "queues", "trees", "searching", "sorting", "recursion", "object-oriented programming", "exception handling", "algorithmic complexity", "debugging and edge cases"} <= topics
    required = {"learning_objectives", "expected_concepts", "expected_evidence", "acceptable_questions", "known_edge_cases", "faculty_rubric", "faculty_ratings", "review_status"}
    for case in dataset["cases"]:
        assert required <= set(case)
        assert case["review_status"] == "synthetic_pending_faculty_review"
        assert case["faculty_ratings"] == []
        assert sum(item["weight"] for item in case["faculty_rubric"]) == 100
        assert (ROOT / "eval" / case["source"]).is_file()


def test_latency_summary_reports_p95_only_with_enough_samples():
    small = _summarize([{"status": "ok", "schema_valid": True, "latency_ms": 10}])
    assert small["average_latency_ms"] == 10
    assert small["p95_latency_ms"] is None
    large = _summarize([{"status": "ok", "schema_valid": True, "latency_ms": i} for i in range(1, 21)])
    assert large["p95_latency_ms"] == 19


def test_faculty_rating_template_is_blank_and_uses_all_required_dimensions():
    template = json.loads((ROOT / "eval" / "evaluation" / "faculty_rating_template.json").read_text(encoding="utf-8"))
    rating = template["ratings"][0]
    assert all(rating[key] is None for key in ("question_relevance", "technical_correctness", "submission_grounding", "rubric_alignment", "difficulty_appropriateness"))
