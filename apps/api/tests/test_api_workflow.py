import pytest


@pytest.mark.asyncio
async def test_health_endpoint(client):
    resp = await client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["mongodb"] == "connected"


@pytest.mark.asyncio
async def test_assessment_creation_and_validation(client, faculty_headers):
    # Fewer than 3 rubric criteria should fail Pydantic validation
    bad_payload = {
        "title": "Test Assessment",
        "description": "A test programming assessment description.",
        "rubric_criteria": [
            {"name": "Logic", "description": "Correct logic"}
        ],
    }
    bad_resp = await client.post(
        "/assessments", json=bad_payload, headers=faculty_headers
    )
    assert bad_resp.status_code == 422

    good_payload = {
        "title": "Binary Search Lab",
        "description": "Implement binary search and explain edge cases.",
        "programming_language": "python",
        "requirements": "Must run in O(log n) time.",
        "rubric_criteria": [
            {"name": "Correctness", "description": "Handles edge cases", "weight": 40},
            {"name": "Complexity", "description": "Explains O(log n)", "weight": 30},
            {"name": "Modification", "description": "Passes practical task", "weight": 30},
        ],
    }
    resp = await client.post("/assessments", json=good_payload, headers=faculty_headers)
    assert resp.status_code == 201
    created = resp.json()
    assert created["title"] == "Binary Search Lab"
    assert len(created["rubric_criteria"]) == 3

    list_resp = await client.get("/assessments", headers=faculty_headers)
    assert list_resp.status_code == 200
    assert len(list_resp.json()) == 1


@pytest.mark.asyncio
async def test_submission_validation_rejects_non_python(client, faculty_headers, student_headers):
    a_resp = await client.post(
        "/assessments",
        headers=faculty_headers,
        json={
            "title": "Lab 1",
            "description": "Python lab assignment description",
            "rubric_criteria": [
                {"name": "C1", "description": "Criterion 1"},
                {"name": "C2", "description": "Criterion 2"},
                {"name": "C3", "description": "Criterion 3"},
            ],
        },
    )
    a_id = a_resp.json()["id"]

    resp = await client.post(
        "/submissions",
        headers=student_headers,
        data={
            "assessment_id": a_id,
            "student_identifier": "student1",
            "explanation": "This is my explanation for the submission.",
        },
        files={"file": ("notes.txt", b"print('hi')", "text/plain")},
    )
    assert resp.status_code == 400
    assert ".py" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_seeded_demo_end_to_end_viva_followup_and_evidence_override(
    client, faculty_headers, monkeypatch
):
    monkeypatch.setenv("LLM_API_KEY", "")
    from app.core.config import get_settings
    get_settings.cache_clear()

    seed_resp = await client.post("/demo/seed", headers=faculty_headers)
    assert seed_resp.status_code == 200
    seeded = seed_resp.json()["seeded_submissions"]
    assert len(seeded) == 3

    sample_c_id = next(s["id"] for s in seeded if s["demo_sample_key"] == "sample_c")

    # 1. Analyze Sample C
    analyze_resp = await client.post(
        f"/submissions/{sample_c_id}/analyze", headers=faculty_headers
    )
    assert analyze_resp.status_code == 200
    assert analyze_resp.json()["analysis_status"] == "completed"
    assert analyze_resp.json()["llm_source"] == "demo_cache"

    # 2. Start Viva (5 grounded questions)
    viva_resp = await client.post(
        f"/viva/{sample_c_id}/start", headers=faculty_headers
    )
    assert viva_resp.status_code == 200
    session = viva_resp.json()
    assert len(session["questions"]) == 5
    session_id = session["id"]
    q0 = session["questions"][0]

    # 3. Submit weak answer to Q0 -> triggers 1 follow-up
    ans1 = await client.post(
        f"/viva/{session_id}/answer",
        headers=faculty_headers,
        json={"question_id": q0["id"], "answer_text": "It just checks distances.", "is_followup": False},
    )
    assert ans1.status_code == 200
    assert ans1.json()["needs_followup"] is True
    assert ans1.json()["followup_question"] is not None

    # 4. Submit follow-up answer -> advances to next question (max 1 follow-up)
    ans2 = await client.post(
        f"/viva/{session_id}/answer",
        headers=faculty_headers,
        json={"question_id": q0["id"], "answer_text": "The old tuple stays in the heap.", "is_followup": True},
    )
    assert ans2.status_code == 200
    assert ans2.json()["needs_followup"] is False
    assert ans2.json()["advance_to_next"] is True

    # 5. Generate Evidence Report & Faculty Override
    ev_resp = await client.get(f"/evidence/{sample_c_id}", headers=faculty_headers)
    assert ev_resp.status_code == 200
    ev = ev_resp.json()
    assert len(ev["rubric_results"]) >= 3

    first_criterion = ev["rubric_results"][0]["criterion_name"]
    review_resp = await client.patch(
        f"/evidence/{sample_c_id}/review",
        headers=faculty_headers,
        json={
            "overall_decision": "overridden",
            "reviewer_note": "Overriding after manual review of follow-up.",
            "criterion_overrides": [
                {
                    "criterion_name": first_criterion,
                    "override_status": "Needs review",
                    "override_reason": "Student needs in-person office hours walkthrough.",
                }
            ],
        },
    )
    assert review_resp.status_code == 200
    reviewed = review_resp.json()
    assert reviewed["faculty_decision"]["overall_decision"] == "overridden"
    assert reviewed["rubric_results"][0]["faculty_override_status"] == "Needs review"
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_practical_endpoint_hides_reference_solution_and_runs_twice_consecutively(
    client, faculty_headers, monkeypatch
):
    monkeypatch.setenv("LLM_API_KEY", "")
    from app.core.config import get_settings
    get_settings.cache_clear()

    for _ in range(2):
        seed_resp = await client.post("/demo/seed", headers=faculty_headers)
        assert seed_resp.status_code == 200
        seeded = seed_resp.json()["seeded_submissions"]
        assert len(seeded) == 3

        sample_a_id = next(s["id"] for s in seeded if s["demo_sample_key"] == "sample_a")
        an = await client.post(
            f"/submissions/{sample_a_id}/analyze", headers=faculty_headers
        )
        assert an.status_code == 200

        pr = await client.post(
            f"/practical/{sample_a_id}/generate", headers=faculty_headers
        )
        assert pr.status_code == 200
        pr_body = pr.json()
        assert "reference_solution" not in pr_body
        assert "test_cases" not in pr_body
        assert len(pr_body["test_summary"]) >= 1

    get_settings.cache_clear()
