"""Phase 12 — end-to-end OFFLINE viva tests.

These tests prove VERITAS completes a full student viva using only its own AST +
rule engine, with every external AI provider unavailable (no key / quota / stopped
provider). Nothing here touches the network.
"""

import pytest

from app.core.config import get_settings
from app.services.providers.openai_compatible import OpenAICompatibleProvider
from app.services.providers.base import ProviderError
from app.services.providers.registry import registry

SOURCE = '''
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
'''


@pytest.fixture(autouse=True)
def _reset_provider_state():
    registry._failure_until.clear()
    registry._last_error.clear()
    registry._rate_limited.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
    registry._failure_until.clear()
    registry._last_error.clear()
    registry._rate_limited.clear()


def _offline_env(monkeypatch):
    """No usable cloud provider and no internet — Gemini key cleared."""
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("LLM_API_KEY", "")
    get_settings.cache_clear()


async def _make_submission(client, faculty_headers, student_headers, source=SOURCE):
    a = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Offline Algorithms Lab",
            "description": "Implement shortest paths and explain the edge cases.",
            "requirements": "Handle disconnected and empty graphs safely.",
            "rubric_criteria": [
                {"name": "Algorithmic Correctness", "description": "Correct logic", "weight": 40},
                {"name": "Complexity Reasoning", "description": "Explains Big-O", "weight": 30},
                {"name": "Practical Modification", "description": "Sandbox change", "weight": 30},
            ],
        },
    )
    assert a.status_code == 201, a.text
    assessment_id = a.json()["id"]
    s = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": assessment_id,
            "student_identifier": "offline.student",
            "explanation": "I implemented Dijkstra with a heap.",
        },
        files={"file": ("shortest_paths.py", source.encode("utf-8"), "text/x-python")},
    )
    assert s.status_code == 201, s.text
    return s.json()["id"]


def _strong_answer(pointer):
    fn = pointer.get("function_name") or "the module"
    return (
        f"In `{fn}` the code works because it iterates over the input, checks each "
        f"condition, updates the running value, and then return the computed result; "
        f"skipping invalid cases prevents incorrect output."
    )


@pytest.mark.asyncio
async def test_full_viva_completes_fully_offline(
    client, faculty_headers, student_headers, monkeypatch
):
    _offline_env(monkeypatch)
    submission_id = await _make_submission(client, faculty_headers, student_headers)

    start = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    assert start.status_code == 200, start.text
    session = start.json()

    # Rule engine produced a complete, grounded set with no provider.
    assert session["llm_source"] == "rule_based"
    assert len(session["questions"]) == 5
    meta = session["generation_metadata"]
    assert meta is not None
    assert meta["provider_configured"] is False
    for q in session["questions"]:
        assert q["category"]
        assert q["difficulty"] in {"foundational", "intermediate", "advanced"}

    session_id = session["id"]
    status = "in_progress"
    for _ in range(6):  # 5 questions (+ safety) — must finish without any provider
        if status == "completed":
            break
        idx = session["current_question_index"]
        q = session["questions"][idx]
        resp = await client.post(
            f"/viva/{session_id}/answer",
            headers=student_headers,
            json={
                "question_id": q["id"],
                "answer_text": _strong_answer(q["source_pointer"]),
                "is_followup": False,
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        session = body["session"]
        if body["needs_followup"]:
            fu = await client.post(
                f"/viva/{session_id}/answer",
                headers=student_headers,
                json={
                    "question_id": q["id"],
                    "answer_text": _strong_answer(q["source_pointer"]),
                    "is_followup": True,
                },
            )
            assert fu.status_code == 200, fu.text
            session = fu.json()["session"]
        status = session["session_status"]

    assert session["session_status"] == "completed"
    # Every recorded evaluation was produced by the deterministic engine.
    assert len(session["answers"]) >= 5
    assert all(a.get("evaluation_source") == "rule_based" for a in session["answers"])


@pytest.mark.asyncio
async def test_weak_answer_triggers_single_followup_then_advances(
    client, faculty_headers, student_headers, monkeypatch
):
    _offline_env(monkeypatch)
    submission_id = await _make_submission(client, faculty_headers, student_headers)
    start = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    session = start.json()
    session_id = session["id"]
    q0 = session["questions"][0]

    weak = await client.post(
        f"/viva/{session_id}/answer",
        headers=student_headers,
        json={"question_id": q0["id"], "answer_text": "It checks.", "is_followup": False},
    )
    assert weak.status_code == 200, weak.text
    wbody = weak.json()
    assert wbody["needs_followup"] is True
    assert wbody["followup_question"]

    follow = await client.post(
        f"/viva/{session_id}/answer",
        headers=student_headers,
        json={
            "question_id": q0["id"],
            "answer_text": _strong_answer(q0["source_pointer"]),
            "is_followup": True,
        },
    )
    assert follow.status_code == 200, follow.text
    fbody = follow.json()
    # Max-one-follow-up rule: the follow-up answer advances to the next question.
    assert fbody["needs_followup"] is False
    assert fbody["advance_to_next"] is True
    assert fbody["session"]["current_question_index"] == 1


@pytest.mark.asyncio
async def test_unchanged_source_reuses_session(
    client, faculty_headers, student_headers, monkeypatch
):
    _offline_env(monkeypatch)
    submission_id = await _make_submission(client, faculty_headers, student_headers)

    first = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    second = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    assert first.json()["id"] == second.json()["id"]
    assert len(second.json()["questions"]) == 5


@pytest.mark.asyncio
async def test_changed_source_invalidates_session(
    client, mock_db, faculty_headers, student_headers, monkeypatch
):
    _offline_env(monkeypatch)
    submission_id = await _make_submission(client, faculty_headers, student_headers)

    first = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    first_id = first.json()["id"]

    # Simulate the student resubmitting different code.
    from app.utils.oid import parse_object_id

    await mock_db.submissions.update_one(
        {"_id": parse_object_id(submission_id)},
        {"$set": {"source_code": SOURCE + "\ndef extra():\n    return 1\n"}},
    )

    second = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    assert second.status_code == 200, second.text
    assert second.json()["id"] != first_id
    assert len(second.json()["questions"]) == 5


@pytest.mark.parametrize("failure_kind", ["network", "rate_limit"])
@pytest.mark.asyncio
async def test_viva_still_completes_when_provider_fails(
    client, faculty_headers, student_headers, monkeypatch, failure_kind
):
    """Simulates Ollama stopped (network) and Gemini quota exceeded (rate_limit)."""
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("LLM_API_KEY", "")
    monkeypatch.setenv("LLM_BASE_URL", "http://host.docker.internal:11434/v1")
    get_settings.cache_clear()

    async def boom(self, system_prompt, user_prompt, *, timeout, retries=0, backoff=0.5):
        raise ProviderError("provider down", kind=failure_kind)

    monkeypatch.setattr(OpenAICompatibleProvider, "complete_json", boom)

    submission_id = await _make_submission(client, faculty_headers, student_headers)
    start = await client.post(f"/viva/{submission_id}/start", headers=student_headers)
    assert start.status_code == 200, start.text
    session = start.json()
    # The optional provider failed, but the viva is still fully available.
    assert len(session["questions"]) == 5
    assert session["llm_source"] == "rule_based"
