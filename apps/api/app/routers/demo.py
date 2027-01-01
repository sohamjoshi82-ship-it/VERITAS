import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict
from fastapi import APIRouter, Depends
from app.core.config import get_settings
from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.services.auth_service import (
    ROLE_FACULTY,
    ROLE_STUDENT,
    _upsert_university,
    _upsert_user,
)

router = APIRouter(prefix="/demo", tags=["demo"])

# Dedicated demo identities. These are NOT production credentials — demo seeding
# is guarded by DEMO_SEED_ENABLED so it cannot run against a real deployment.
DEMO_UNIVERSITY = ("Northgate University", "university.edu")
DEMO_FACULTY = {
    "email": "faculty@university.edu",
    "name": "Dr. Morgan Faculty",
    "password": "Faculty@12345",
    "department": "Computer Science",
}
DEMO_STUDENTS = [
    {"email": "alex.chen@university.edu", "name": "Alex Chen", "student_number": "S-2001"},
    {"email": "priya.nair@university.edu", "name": "Priya Nair", "student_number": "S-2002"},
    {"email": "jordan.lee@university.edu", "name": "Jordan Lee", "student_number": "S-2003"},
]
DEMO_STUDENT_PASSWORD = "Student@12345"

SECOND_ASSESSMENT_TITLE = "CS202: Data Structures Practical Verification"


async def _ensure_assessment(db, doc: Dict[str, Any]) -> str:
    """Idempotently create an assessment by title; returns its id.

    When the assessment already exists we backfill the ownership and status
    fields if they are missing, so an environment seeded before those fields
    existed is upgraded in place instead of leaving the demo content unowned
    (and therefore invisible to the demo faculty's review queue).
    """
    existing = await db.assessments.find_one({"title": doc["title"]})
    if existing:
        patch = {
            key: doc[key]
            for key in ("status", "created_by", "created_by_name")
            if doc.get(key) and not existing.get(key)
        }
        if patch:
            await db.assessments.update_one({"_id": existing["_id"]}, {"$set": patch})
        return str(existing["_id"])
    res = await db.assessments.insert_one(doc)
    return str(res.inserted_id)


@router.post("/seed")
async def seed_demo_data(
    _: Dict[str, Any] = Depends(require_roles(ROLE_FACULTY))
):
    """
    Idempotently seed a repeatable demo environment:

    - a demo faculty account and three demo student accounts,
    - two published assessments ("courses"),
    - three curated sample submissions (Samples A, B, C).

    Running it twice never creates duplicates and never deletes real data.
    """
    settings = get_settings()
    if not settings.DEMO_SEED_ENABLED:
        raise VeritasError(
            "Demo seeding is disabled in this environment.",
            status_code=403,
            code="DEMO_SEED_DISABLED",
        )
    db = get_database()
    eval_dir = Path(settings.EVAL_DIR)

    # 0. Shared university + demo accounts (idempotent upserts by email).
    university_id = await _upsert_university(db, *DEMO_UNIVERSITY)
    faculty_id = await _upsert_user(
        db,
        email=DEMO_FACULTY["email"],
        name=DEMO_FACULTY["name"],
        password=DEMO_FACULTY["password"],
        role=ROLE_FACULTY,
        university_id=university_id,
        department=DEMO_FACULTY["department"],
    )
    student_ids: Dict[str, str] = {}
    for student in DEMO_STUDENTS:
        student_ids[student["email"]] = await _upsert_user(
            db,
            email=student["email"],
            name=student["name"],
            password=DEMO_STUDENT_PASSWORD,
            role=ROLE_STUDENT,
            university_id=university_id,
        )

    # 1. Upsert Demo Assessment
    demo_title = "CS201: Algorithms & Data Structures Verification"
    assessment_id = await _ensure_assessment(
        db,
        {
            "title": demo_title,
            "description": (
                "Implement an algorithmic Python module with clear time/space complexity "
                "and be prepared to explain edge cases, data structure choices, and modify "
                "your code during practical verification."
            ),
            "programming_language": "python",
            "requirements": (
                "1. Implement core algorithm in clean Python functions.\n"
                "2. Handle empty or edge-case inputs safely.\n"
                "3. Document your design choices in the written explanation."
            ),
            "rubric_criteria": [
                {
                    "name": "Algorithmic Logic & Correctness",
                    "description": "Demonstrates accurate understanding of control flow, base cases, and edge-case behavior.",
                    "weight": 30,
                },
                {
                    "name": "Data Structure & Complexity Reasoning",
                    "description": "Explains why chosen data structures and time/space trade-offs are appropriate.",
                    "weight": 25,
                },
                {
                    "name": "Practical Code Modification",
                    "description": "Successfully adapts and verifies the submitted code under new requirements in the sandbox.",
                    "weight": 30,
                },
                {
                    "name": "Code Structure & Clarity",
                    "description": "Written explanation aligns with actual code structure, modularity, and naming.",
                    "weight": 15,
                },
            ],
            "created_at": datetime.now(timezone.utc),
            "status": "published",
            "created_by": faculty_id,
            "created_by_name": DEMO_FACULTY["name"],
        },
    )

    # 1b. A second published assessment so the workspace has more than one "course".
    second_assessment_id = await _ensure_assessment(
        db,
        {
            "title": SECOND_ASSESSMENT_TITLE,
            "description": (
                "Build and verify a data-structure implementation, then defend your "
                "design and complexity trade-offs during the viva."
            ),
            "programming_language": "python",
            "requirements": (
                "1. Implement the data structure with correct invariants.\n"
                "2. Justify every complexity claim in your explanation."
            ),
            "rubric_criteria": [
                {
                    "name": "Data Structure Correctness",
                    "description": "Invariants hold across insert, lookup and eviction.",
                    "weight": 40,
                },
                {
                    "name": "Complexity Reasoning",
                    "description": "Accurately explains time and space complexity.",
                    "weight": 30,
                },
                {
                    "name": "Practical Code Modification",
                    "description": "Adapts the structure to a new requirement in the sandbox.",
                    "weight": 30,
                },
            ],
            "created_at": datetime.now(timezone.utc),
            "status": "published",
            "created_by": faculty_id,
            "created_by_name": DEMO_FACULTY["name"],
        },
    )

    samples_meta = [
        {
            "key": "sample_a",
            "student_identifier": "alex.chen (Sample A - Student-Written)",
            "owner_email": "alex.chen@university.edu",
            "filename": "binary_search_range.py",
            "explanation": (
                "I wrote two binary search helpers: find_first and find_last. Both keep left and right "
                "pointers and narrow down even after finding target so we get the leftmost and rightmost "
                "indices in O(log n) time. count_occurrences subtracts them."
            ),
        },
        {
            "key": "sample_b",
            "student_identifier": "priya.nair (Sample B - AI-Assisted, Understands)",
            "owner_email": "priya.nair@university.edu",
            "filename": "lru_cache.py",
            "explanation": (
                "I used an AI assistant to help structure the OrderedDict-based LRUCache class, and I "
                "verified how move_to_end maintains recency in O(1) time. On get(), if the key exists we "
                "mark it most recently used; on put(), we update or insert and popitem(last=False) when full."
            ),
        },
        {
            "key": "sample_c",
            "student_identifier": "jordan.lee (Sample C - AI-Assisted, Gaps)",
            "owner_email": "jordan.lee@university.edu",
            "filename": "dijkstra_router.py",
            "explanation": (
                "This code finds shortest paths in a graph using a dictionary and heapq. I generated the "
                "structure and tested it on a small sample graph."
            ),
        },
    ]

    seeded_submissions = []
    for meta in samples_meta:
        existing_sub = await db.submissions.find_one({"demo_sample_key": meta["key"]})
        if existing_sub:
            seeded_submissions.append(
                {
                    "id": str(existing_sub["_id"]),
                    "demo_sample_key": meta["key"],
                    "student_identifier": existing_sub["student_identifier"],
                }
            )
            continue

        sample_file = eval_dir / "samples" / meta["filename"]
        source_code = sample_file.read_text(encoding="utf-8")
        sub_doc = {
            "assessment_id": assessment_id,
            "user_id": student_ids.get(meta.get("owner_email")),
            "student_identifier": meta["student_identifier"],
            "original_filename": meta["filename"],
            "source_code": source_code,
            "explanation": meta["explanation"],
            "artifact_summary": None,
            "identified_concepts": [],
            "ai_summary": None,
            "submitted_at": datetime.now(timezone.utc),
            "analysis_status": "pending",
            "is_demo_sample": True,
            "demo_sample_key": meta["key"],
        }
        res = await db.submissions.insert_one(sub_doc)
        seeded_submissions.append(
            {
                "id": str(res.inserted_id),
                "demo_sample_key": meta["key"],
                "student_identifier": meta["student_identifier"],
            }
        )

    return {
        "assessment_id": assessment_id,
        "assessment_ids": [assessment_id, second_assessment_id],
        "seeded_submissions": seeded_submissions,
        "demo_accounts": {
            "faculty": {"email": DEMO_FACULTY["email"], "role": ROLE_FACULTY},
            "students": [
                {"email": s["email"], "role": ROLE_STUDENT} for s in DEMO_STUDENTS
            ],
        },
    }
