"""Phase 13 — performance benchmarks for the VERITAS offline intelligence engine.

Measures the deterministic core only (AST analysis, rule-based question
generation, and the full baseline pipeline). The optional LLM enhancement is
bounded separately by ``LLM_ENHANCEMENT_TIMEOUT_SECONDS`` (Phase 5 hard ceiling).

Run:  .\\.venv\\Scripts\\python.exe -m scripts.benchmark_intelligence
"""

from __future__ import annotations

import statistics
import time
from pathlib import Path

from app.core.config import get_settings
from app.services.ast_analyzer import analyze_python_code
from app.services.rule_engine import generate_baseline_questions

SAMPLE = Path(__file__).resolve().parents[3] / "eval" / "samples" / "dijkstra_router.py"

FALLBACK_SOURCE = '''
import heapq


def shortest_paths(graph, start):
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
'''

ITERATIONS = 50
TARGETS = {
    "ast_analysis": 0.500,       # < 500 ms
    "rule_generation": 0.500,    # < 500 ms
    "baseline_pipeline": 1.000,  # < 1000 ms
}


def _time(fn, iterations: int = ITERATIONS) -> dict:
    samples = []
    for _ in range(iterations):
        start = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - start) * 1000.0)
    return {
        "min_ms": round(min(samples), 3),
        "avg_ms": round(statistics.mean(samples), 3),
        "max_ms": round(max(samples), 3),
        "p95_ms": round(sorted(samples)[int(len(samples) * 0.95) - 1], 3),
    }


def main() -> None:
    source = SAMPLE.read_text(encoding="utf-8") if SAMPLE.exists() else FALLBACK_SOURCE
    ast_dict = analyze_python_code(source).model_dump()

    # Warm-up (imports / regex compilation caches).
    for _ in range(5):
        analyze_python_code(source)
        generate_baseline_questions(source, ast_dict, [], None, count=5)

    ast_stats = _time(lambda: analyze_python_code(source))
    rule_stats = _time(lambda: generate_baseline_questions(source, ast_dict, [], None, count=5))

    def _baseline_pipeline() -> None:
        a = analyze_python_code(source).model_dump()
        generate_baseline_questions(source, a, [], None, count=5)

    pipeline_stats = _time(_baseline_pipeline)

    settings = get_settings()

    print("VERITAS Intelligence Engine — offline benchmarks")
    print(f"source: {SAMPLE.name if SAMPLE.exists() else 'inline fallback'} "
          f"({len(source.splitlines())} lines), iterations={ITERATIONS}")
    print("-" * 64)
    rows = [
        ("ast_analysis", ast_stats, TARGETS["ast_analysis"]),
        ("rule_generation", rule_stats, TARGETS["rule_generation"]),
        ("baseline_pipeline", pipeline_stats, TARGETS["baseline_pipeline"]),
    ]
    all_ok = True
    for name, stats, target in rows:
        ok = stats["avg_ms"] < target * 1000
        all_ok = all_ok and ok
        print(
            f"{name:<20} avg={stats['avg_ms']:>7.3f}ms  p95={stats['p95_ms']:>7.3f}ms  "
            f"max={stats['max_ms']:>7.3f}ms  target<{int(target * 1000)}ms  "
            f"{'PASS' if ok else 'FAIL'}"
        )
    print("-" * 64)
    print(
        "optional enhancement ceiling: "
        f"{settings.LLM_ENHANCEMENT_TIMEOUT_SECONDS:.1f}s "
        "(baseline results are returned immediately; enhancement can only replace "
        "them within this window)"
    )
    print("RESULT:", "ALL TARGETS MET" if all_ok else "TARGETS MISSED")


if __name__ == "__main__":
    main()
