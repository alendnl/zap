from typing import List, Optional, Union, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from app.admin.router import is_authorized_admin
from app.admin.service import AdminService
from app.auth.access import current_user, require_admin
from app.auth.models import StudentProfile
from app.contests.papers import find_contests_using_question
from app.db.mongodb import get_database
from app.mcq.models import (
    MCQQuestion,
    MCQQuestionCreate,
    MCQQuestionUpdate,
    MCQQuestionSummary,
    MCQCountsResponse,
)
from app.mcq.service import MCQService

router = APIRouter(prefix="", tags=["mcq"])

MIN_MCQ_OPTIONS = 2
MAX_MCQ_OPTIONS = 6


def _validate_mcq_options(options) -> None:
    if len(options) < MIN_MCQ_OPTIONS or len(options) > MAX_MCQ_OPTIONS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"An MCQ question must have between {MIN_MCQ_OPTIONS} and {MAX_MCQ_OPTIONS} options.",
        )
    correct_count = sum(1 for opt in options if opt.isCorrect)
    if correct_count != 1:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="An MCQ question must have exactly 1 correct option.",
        )


def get_mcq_service(db=Depends(get_database)) -> MCQService:
    return MCQService(db)


@router.get("/mcq/counts", response_model=MCQCountsResponse)
@router.get("/api/v1/mcq/counts", response_model=MCQCountsResponse)
def get_mcq_counts(
    _admin: StudentProfile = Depends(require_admin),
    service: MCQService = Depends(get_mcq_service),
):
    return service.get_counts()


@router.get("/mcq/questions", response_model=Union[List[MCQQuestionSummary], List[MCQQuestion]])
@router.get("/api/v1/mcq/questions", response_model=Union[List[MCQQuestionSummary], List[MCQQuestion]])
def list_mcq_questions(
    response: Response,
    category: Optional[str] = Query(None, description="Filter by category (DSA, DBMS, NETWORKS, OOPS)"),
    difficulty: Optional[str] = Query(None, description="Filter by difficulty (EASY, MEDIUM, HARD)"),
    status: Optional[str] = Query(None, description="Filter by status (PUBLISHED, DRAFT, ARCHIVED)"),
    search: Optional[str] = Query(None, description="Search query across title, statement, category, tags"),
    page: Optional[int] = Query(None, ge=1, description="Page number for pagination"),
    limit: Optional[int] = Query(None, ge=1, le=100, description="Items per page"),
    summary: bool = Query(True, description="Return lightweight summaries without full explanations"),
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: MCQService = Depends(get_mcq_service),
):
    is_admin = is_authorized_admin(AdminService(db), user.email)
    effective_status = status if is_admin else "PUBLISHED"
    if not is_admin and status and status.upper() != "PUBLISHED":
        return []
    result = service.list_questions(
        category=category,
        difficulty=difficulty,
        status=effective_status,
        search=search,
        page=page,
        limit=limit,
        summary=summary,
    )
    if isinstance(result, dict) and "items" in result:
        response.headers["X-Total-Count"] = str(result["total"])
        response.headers["X-Page"] = str(result["page"])
        response.headers["X-Total-Pages"] = str(result["totalPages"])
        return result["items"]
    return result


@router.get("/mcq/questions/{question_id}", response_model=MCQQuestion)
@router.get("/api/v1/mcq/questions/{question_id}", response_model=MCQQuestion)
def get_mcq_question(
    question_id: str,
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: MCQService = Depends(get_mcq_service),
):
    is_admin = is_authorized_admin(AdminService(db), user.email)
    question = service.get_question(question_id)
    if not question:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"MCQ Question '{question_id}' not found",
        )
    if not is_admin and str(question.status) != "PUBLISHED" and getattr(question.status, "value", None) != "PUBLISHED":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"MCQ Question '{question_id}' not found",
        )
    return question


@router.post("/mcq/questions", response_model=MCQQuestion, status_code=status.HTTP_201_CREATED)
@router.post("/api/v1/mcq/questions", response_model=MCQQuestion, status_code=status.HTTP_201_CREATED)
def create_mcq_question(
    payload: MCQQuestionCreate,
    _admin: StudentProfile = Depends(require_admin),
    service: MCQService = Depends(get_mcq_service),
):
    if not payload.title.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Question title cannot be blank.",
        )
    if not payload.statement.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Question statement cannot be blank.",
        )
    _validate_mcq_options(payload.options)

    # Check for existing slug if provided
    if payload.slug:
        existing = service.get_question(payload.slug)
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"MCQ Question with slug '{payload.slug}' already exists",
            )

    return service.create_question(payload)


@router.put("/mcq/questions/{question_id}", response_model=MCQQuestion)
@router.put("/api/v1/mcq/questions/{question_id}", response_model=MCQQuestion)
def update_mcq_question(
    question_id: str,
    payload: MCQQuestionUpdate,
    _admin: StudentProfile = Depends(require_admin),
    service: MCQService = Depends(get_mcq_service),
):
    if payload.options is not None:
        _validate_mcq_options(payload.options)

    if payload.slug:
        existing_with_slug = service.get_question(payload.slug)
        if existing_with_slug and existing_with_slug.id != question_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"MCQ Question with slug '{payload.slug}' already exists",
            )

    updated = service.update_question(question_id, payload)
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"MCQ Question '{question_id}' not found",
        )
    return updated


@router.delete("/mcq/questions/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
@router.delete("/api/v1/mcq/questions/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_mcq_question(
    question_id: str,
    _admin: StudentProfile = Depends(require_admin),
    db=Depends(get_database),
    service: MCQService = Depends(get_mcq_service),
):
    existing = service.get_question(question_id)
    if not existing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"MCQ Question '{question_id}' not found",
        )
    referencing = find_contests_using_question(db, "mcq", [existing.id, existing.slug])
    if referencing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot delete MCQ question: it is used by contest(s): {', '.join(referencing)}",
        )
    service.delete_question(existing.id)
    return None
