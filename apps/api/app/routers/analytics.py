"""Read-only performance analytics built from real assessment evidence."""

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, Query

from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.schemas.analytics import (
    AssessmentAnalyticsResponse,
    StudentPerformanceResponse,
)
from app.services.analytics_service import (
    compute_assessment_analytics,
    compute_student_performance,
)
from app.services.auth_service import ROLE_FACULTY, ROLE_STUDENT

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/student/me", response_model=StudentPerformanceResponse)
async def my_performance(user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT))):
    """Performance snapshot for the signed-in student, from their own evidence."""
    db = get_database()
    result = await compute_student_performance(db, query={"user_id": str(user["_id"])})
    return StudentPerformanceResponse(**result)


@router.get("/student/by-identifier", response_model=StudentPerformanceResponse)
async def student_performance_by_identifier(
    student_identifier: str = Query(..., min_length=1),
    _: Dict[str, Any] = Depends(require_roles(ROLE_FACULTY)),
):
    """Performance snapshot for a given student, for faculty review/comparison."""
    db = get_database()
    result = await compute_student_performance(
        db,
        query={"student_identifier": student_identifier},
        student_identifier=student_identifier,
    )
    return StudentPerformanceResponse(**result)


@router.get("/assessment/{assessment_id}", response_model=AssessmentAnalyticsResponse)
async def assessment_analytics(
    assessment_id: str,
    _: Dict[str, Any] = Depends(require_roles(ROLE_FACULTY)),
):
    """Cohort analytics for a single assessment (faculty only)."""
    db = get_database()
    result = await compute_assessment_analytics(db, assessment_id=assessment_id)
    if result is None:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    return AssessmentAnalyticsResponse(**result)


@router.get("/compare", response_model=List[StudentPerformanceResponse])
async def compare_students(
    student_identifier: List[str] = Query(..., min_length=1),
    _: Dict[str, Any] = Depends(require_roles(ROLE_FACULTY)),
):
    """Compare several students in one request, each from their own real evidence.

    Comparisons never rank incomplete submissions: students without evidence simply
    report empty mastery and a ``None`` provisional mark.
    """
    db = get_database()
    results: List[StudentPerformanceResponse] = []
    for identifier in student_identifier[:10]:
        snapshot = await compute_student_performance(
            db,
            query={"student_identifier": identifier},
            student_identifier=identifier,
        )
        results.append(StudentPerformanceResponse(**snapshot))
    return results
