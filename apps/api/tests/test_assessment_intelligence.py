"""Assessment intelligence (Part 2.C): evidence timeline, question bank and
explainable scoring.

All values are asserted against real stored evidence — nothing is fabricated.
"""

import pytest


async def _seed_and_analyze(client, faculty_headers, key="sample_a"):
    resp = await client.post("/demo/seed", headers=faculty_headers)
    assert resp.status_code == 200, resp.text
    seeded = resp.json()["seeded_submissions"]
    sub_id = next(s["id"] for s in seeded if s["demo_sample_key"] == key)
    an = await client.post(f"/submissions/{sub_id}/analyze", headers=faculty_headers)
    assert an.status_code == 200, an.text
    return resp.json()["assessment_id"], sub_id


@pytest.mark.asyncio
async def test_timeline_follows_submission_lifecycle(client, faculty_headers):
    assessment_id, sub_id = await _seed_and_analyze(client, faculty_headers)

    # Start viva and answer one question so viva events exist.
    viva = await client.post(f"/viva/{sub_id}/start", headers=faculty_headers)
    assert viva.status_code == 200, viva.text
    session = viva.json()
    q0 = session["questions"][0]
    await client.post(
        f"/viva/{session['id']}/answer",
        headers=faculty_headers,
        json={
            "question_id": q0["id"],
            "answer_text": "I keep left and right pointers and narrow the range in O(log n).",
            "is_followup": False,
        },
    )

    # Generate the evidence report.
    ev = await client.get(f"/evidence/{sub_id}", headers=faculty_headers)
    assert ev.status_code == 200, ev.text

    tl = await client.get(f"/submissions/{sub_id}/timeline", headers=faculty_headers)
    assert tl.status_code == 200, tl.text
    body = tl.json()
    assert body["submission_id"] == sub_id

    types = [e["event_type"] for e in body["events"]]
    for expected in ("submission", "analysis", "viva_started", "viva_answer", "evidence_generated"):
        assert expected in types, f"missing {expected} in {types}"

    # Chronological ordering by occurred_at.
    stamps = [e["occurred_at"] for e in body["events"]]
    assert stamps == sorted(stamps)


@pytest.mark.asyncio
async def test_timeline_requires_access(client, faculty_headers, student_headers):
    _, sub_id = await _seed_and_analyze(client, faculty_headers)

    # The owning demo submission has no user_id, so a student must be denied.
    denied = await client.get(f"/submissions/{sub_id}/timeline", headers=student_headers)
    assert denied.status_code == 403, denied.text

    # Faculty (privileged) can always read it.
    allowed = await client.get(f"/submissions/{sub_id}/timeline", headers=faculty_headers)
    assert allowed.status_code == 200, allowed.text


@pytest.mark.asyncio
async def test_timeline_unknown_submission_is_404(client, faculty_headers):
    resp = await client.get(
        "/submissions/64b7f8f9f9f9f9f9f9f9f9f9/timeline", headers=faculty_headers
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_question_bank_aggregates_and_scores(client, faculty_headers):
    assessment_id, sub_id = await _seed_and_analyze(client, faculty_headers, key="sample_c")

    viva = await client.post(f"/viva/{sub_id}/start", headers=faculty_headers)
    assert viva.status_code == 200, viva.text
    session = viva.json()
    assert len(session["questions"]) == 5

    bank = await client.get(
        f"/intelligence/questions?assessment_id={assessment_id}", headers=faculty_headers
    )
    assert bank.status_code == 200, bank.text
    body = bank.json()
    assert body["assessment_id"] == assessment_id
    assert body["total_questions"] == 5
    assert body["total_submissions"] == 3  # three demo samples
    assert len(body["items"]) >= 1

    for item in body["items"]:
        assert item["times_generated"] >= 1
        assert 0.0 <= item["answer_rate"] <= 1.0
        assert 0.0 <= item["quality_score"] <= 1.0
        assert item["quality_label"] in {
            "strong",
            "fair",
            "weak",
            "unanswered",
        }


@pytest.mark.asyncio
async def test_question_bank_requires_faculty(client, faculty_headers, student_headers):
    resp = await client.get("/intelligence/questions", headers=student_headers)
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_mark_breakdown_matches_provisional_mark(client, faculty_headers):
    _, sub_id = await _seed_and_analyze(client, faculty_headers)

    ev = await client.get(f"/evidence/{sub_id}", headers=faculty_headers)
    assert ev.status_code == 200, ev.text
    body = ev.json()

    breakdown = body["mark_breakdown"]
    assert breakdown is not None
    assert breakdown["final_mark"] == body["provisional_mark"]
    assert len(breakdown["criteria"]) == len(body["rubric_results"])

    # Each criterion contributes; contributions should reconcile with the base mark.
    summed = round(sum(c["contribution"] for c in breakdown["criteria"]), 1)
    assert abs(summed - breakdown["base_mark"]) <= 0.3

    # final = max(0, base - penalty)
    expected_final = round(max(0.0, breakdown["base_mark"] - breakdown["proctoring_penalty"]), 1)
    assert breakdown["final_mark"] == expected_final
