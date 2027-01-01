"""Phase 3/12 — rule-based question engine tests (no LLM, fully offline)."""

from app.services.ast_analyzer import analyze_python_code
from app.services.rule_engine import (
    ALL_CATEGORIES,
    generate_baseline_questions,
    validate_generated_questions,
)

RICH_SAMPLE = '''
import heapq


def shortest_paths(graph, start):
    """Dijkstra's single source shortest path."""
    distances = {node: float("inf") for node in graph}
    distances[start] = 0
    heap = [(0, start)]
    while heap:
        current_dist, node = heapq.heappop(heap)
        if current_dist > distances[node]:
            continue
        for neighbor, weight in graph.get(node, []):
            candidate = current_dist + weight
            if candidate < distances.get(neighbor, float("inf")):
                distances[neighbor] = candidate
                heapq.heappush(heap, (candidate, neighbor))
    return distances


def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)


class Counter:
    def __init__(self):
        self.total = 0

    def add(self, value):
        self.total += value
        return self.total
'''


def _questions(source: str):
    ast = analyze_python_code(source).model_dump()
    return generate_baseline_questions(source, ast, [], None, count=5), ast


def test_generates_exactly_five_grounded_questions():
    questions, ast = _questions(RICH_SAMPLE)
    assert len(questions) == 5
    # Every question must pass the grounding validator (real functions/lines, no dupes).
    assert validate_generated_questions(questions, ast, RICH_SAMPLE, require_exactly=5) == []

    total_lines = len(RICH_SAMPLE.splitlines())
    for q in questions:
        assert q["question_text"].strip()
        assert q["category"] in ALL_CATEGORIES
        assert q["difficulty"] in {"foundational", "intermediate", "advanced"}
        sp = q["source_pointer"]
        assert 1 <= sp["start_line"] <= sp["end_line"] <= total_lines
        assert q["question_type"]


def test_questions_are_unique_and_diverse():
    questions, _ = _questions(RICH_SAMPLE)
    texts = [q["question_text"] for q in questions]
    assert len(set(texts)) == 5, "questions must not be duplicates"
    # The engine must draw from multiple distinct categories on non-trivial code.
    assert len({q["category"] for q in questions}) >= 3
    # And span more than one difficulty level.
    assert len({q["difficulty"] for q in questions}) >= 2


def test_generation_is_deterministic():
    first, _ = _questions(RICH_SAMPLE)
    second, _ = _questions(RICH_SAMPLE)
    assert [q["question_text"] for q in first] == [q["question_text"] for q in second]


def test_still_produces_five_when_functions_present():
    source = "def add(a, b):\n    return a + b\n"
    questions, ast = _questions(source)
    assert len(questions) == 5
    assert validate_generated_questions(questions, ast, source, require_exactly=5) == []


def test_still_produces_five_for_script_without_functions():
    source = "x = 1\ny = x + 2\nprint(y)\n"
    questions, ast = _questions(source)
    assert len(questions) == 5
    assert validate_generated_questions(questions, ast, source, require_exactly=5) == []


def test_never_returns_fewer_than_five_even_for_empty_ast():
    # A pathological (but valid) call: empty AST + empty source must still yield 5.
    questions = generate_baseline_questions("", {}, [], None, count=5)
    assert len(questions) == 5
    for q in questions:
        assert q["question_text"].strip()


def test_never_references_identifiers_absent_from_source():
    questions, ast = _questions(RICH_SAMPLE)
    issues = validate_generated_questions(questions, ast, RICH_SAMPLE)
    assert issues == [], f"grounding issues: {issues}"
