"""Assessment-intelligence endpoints (Part 2.C) — faculty/admin read-only views."""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Query

from app.core.database import get_database
from app.core.deps import require_roles
from app.schemas.intelligence import QuestionBankResponse
from app.services.auth_service import ROLE_FACULTY
from app.services.intelligence_service import build_question_bank

router = APIRouter(prefix="/intelligence", tags=["intelligence"])

FACULTY_ONLY = (ROLE_FACULTY,)


@router.get("/questions", response_model=QuestionBankResponse)
async def get_question_bank(
    assessment_id: Optional[str] = Query(default=None),
    _: Dict[str, Any] = Depends(require_roles(*FACULTY_ONLY)),
):
    """Recurring viva question themes with an evidence-based quality indicator.

    Each theme is scored from how often it is answered and how often a follow-up
    is required — both drawn from real stored viva sessions, never inferred.
    """
    db = get_database()
    result = await build_question_bank(db, assessment_id=assessment_id)
    return QuestionBankResponse(**result)
