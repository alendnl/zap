from typing import Dict, List, Optional, Union
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from app.admin.router import is_authorized_admin
from app.admin.service import AdminService
from app.auth.access import current_user, require_admin
from app.auth.models import StudentProfile
from app.contests.papers import find_contests_using_question
from app.db.mongodb import get_database
from app.questions.models import (
    AdminQuestionDetail,
    IOSchema,
    Question,
    QuestionCreate,
    QuestionSummary,
    QuestionUpdate,
    TestCaseTextResponse,
    Solution,
)
from app.questions.schema_utils import generate_starter_code
from app.questions.service import QuestionService, QuestionVersionConflictError

router = APIRouter(prefix="", tags=["questions"])


def get_question_service(db=Depends(get_database)) -> QuestionService:
    return QuestionService(db)


@router.get("/api/v1/questions", response_model=Union[List[QuestionSummary], List[Question]])
def list_questions(
    response: Response,
    status: Optional[str] = None,
    difficulty: Optional[str] = None,
    search: Optional[str] = None,
    page: Optional[int] = Query(None, ge=1, description="Page number for pagination"),
    limit: Optional[int] = Query(None, ge=1, le=100, description="Items per page (max 100)"),
    summary: bool = Query(True, description="Return lightweight summaries without statements or test cases"),
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: QuestionService = Depends(get_question_service),
):
    is_admin = is_authorized_admin(AdminService(db), user.email)
    effective_status = status if is_admin else "PUBLISHED"
    if not is_admin and status and status.upper() != "PUBLISHED":
        return []
    # Lists have no option for tests over HTTP.
    result = service.list_questions(
        status=effective_status,
        difficulty=difficulty,
        search=search,
        page=page,
        limit=limit,
        summary=summary,
        include_hidden=False,
        include_tests=False,
    )
    if isinstance(result, dict) and "items" in result:
        response.headers["X-Total-Count"] = str(result["total"])
        response.headers["X-Page"] = str(result["page"])
        response.headers["X-Total-Pages"] = str(result["totalPages"])
        return _without_solutions(result["items"], is_admin)
    return _without_solutions(result, is_admin)


def _without_solutions(questions: list, is_admin: bool) -> list:
    """Full questions (summary=false) carry the reference solutions: only admins get them."""
    if is_admin:
        return questions
    return [q.model_copy(update={"solutions": []}) if isinstance(q, Question) else q for q in questions]


@router.get("/api/v1/questions/{question_id}/solutions", response_model=List[Solution])
def get_question_solutions(
    question_id: str,
    _admin: StudentProfile = Depends(require_admin),
    service: QuestionService = Depends(get_question_service),
):
    solutions = service.get_solutions(question_id)
    if solutions is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Question '{question_id}' not found")
    return solutions


@router.get("/api/v1/questions/{question_id}", response_model=Union[AdminQuestionDetail, Question])
def get_question(
    question_id: str,
    include_hidden: bool = Query(False, description="Include hidden test cases (admin only; ignored for others)"),
    slim_tests: bool = Query(False, description="Admin only: return test sizes and 200-char previews instead of full texts"),
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: QuestionService = Depends(get_question_service),
):
    is_admin = is_authorized_admin(AdminService(db), user.email)
    if is_admin and slim_tests:
        detail = service.get_admin_question_detail(question_id)
        if not detail:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Question '{question_id}' not found",
            )
        return detail

    if is_admin and include_hidden:
        question = service.get_question(question_id, include_hidden=True)
    else:
        question = service.get_student_question(question_id)

    if not question:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Question '{question_id}' not found",
        )
    if not is_admin and str(question.status) != "PUBLISHED" and getattr(question.status, "value", None) != "PUBLISHED":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Question '{question_id}' not found",
        )
    return question


@router.get("/api/v1/questions/{question_id}/tests/{test_id}", response_model=TestCaseTextResponse)
def get_question_test_case(
    question_id: str,
    test_id: str,
    _admin: StudentProfile = Depends(require_admin),
    service: QuestionService = Depends(get_question_service),
):
    result = service.get_question_test_text(question_id, test_id)
    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Test case '{test_id}' not found for question '{question_id}'",
        )
    return result


@router.post("/api/v1/questions/starter-code", response_model=Dict[str, str])
def build_starter_code(
    payload: IOSchema,
    _admin: StudentProfile = Depends(require_admin),
):
    return generate_starter_code(payload)


@router.post("/api/v1/questions", response_model=Question, status_code=status.HTTP_201_CREATED)
def create_question(
    payload: QuestionCreate,
    _admin: StudentProfile = Depends(require_admin),
    service: QuestionService = Depends(get_question_service),
):
    existing = service.get_question(payload.slug, include_tests=False)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Question with slug '{payload.slug}' already exists",
        )
    try:
        return service.create_question(payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        )


@router.put("/api/v1/questions/{question_id}", response_model=Question)
def update_question(
    question_id: str,
    payload: QuestionUpdate,
    _admin: StudentProfile = Depends(require_admin),
    service: QuestionService = Depends(get_question_service),
):
    if payload.slug:
        existing_with_slug = service.get_question(payload.slug, include_tests=False)
        if existing_with_slug and existing_with_slug.id != question_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Question with slug '{payload.slug}' already exists",
            )
    try:
        updated = service.update_question(question_id, payload)
    except QuestionVersionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        )
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Question '{question_id}' not found",
        )
    return updated


@router.delete("/api/v1/questions/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_question(
    question_id: str,
    _admin: StudentProfile = Depends(require_admin),
    db=Depends(get_database),
    service: QuestionService = Depends(get_question_service),
):
    existing = service.get_question(question_id, include_tests=False)
    if not existing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Question '{question_id}' not found",
        )
    referencing = find_contests_using_question(db, "coding", [existing.id, existing.slug])
    if referencing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot delete question: it is used by contest(s): {', '.join(referencing)}",
        )
    service.delete_question(existing.id)
    return None
