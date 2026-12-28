from __future__ import annotations

from typing import Optional
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status

from app.auth.access import current_user, require_admin
from app.auth.models import StudentProfile
from app.config import get_settings
from app.db.mongodb import get_database
from app.live_quiz.models import (
    CreateLiveQuizRequest,
    JoinLiveQuizRequest,
    LiveQuizAdminDetail,
    LiveQuizConfigResponse,
    LiveQuizStudentStateResponse,
    LiveQuizSummary,
    StudentAnswerState,
    SubmitLiveQuizAnswerRequest,
    UpdateLiveQuizRequest,
)
from app.live_quiz.service import LiveQuizError, LiveQuizService

router = APIRouter(prefix="/api/v1", tags=["live-quiz"])


def get_live_quiz_service(db=Depends(get_database)) -> LiveQuizService:
    return LiveQuizService(db)


def require_live_quiz_enabled() -> None:
    if not get_settings().ENABLE_LIVE_QUIZ:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Live Quiz feature is currently disabled.",
        )


@router.get("/live-quiz/config", response_model=LiveQuizConfigResponse)
def get_live_quiz_config(
    _user: StudentProfile = Depends(current_user),
):
    return LiveQuizConfigResponse(enabled=bool(get_settings().ENABLE_LIVE_QUIZ))


# ── Admin Endpoints ───────────────────────────────────────────────────────────


@router.get(
    "/admin/live-quiz",
    response_model=list[LiveQuizSummary],
    dependencies=[Depends(require_live_quiz_enabled)],
)
def list_admin_quizzes(
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    return service.list_admin_quizzes()


@router.post(
    "/admin/live-quiz",
    response_model=LiveQuizAdminDetail,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def create_live_quiz(
    payload: CreateLiveQuizRequest,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.create_quiz(payload, admin.email)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.get(
    "/admin/live-quiz/{quiz_id}",
    response_model=LiveQuizAdminDetail,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def get_admin_live_quiz(
    quiz_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.get_admin_quiz(quiz_id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.put(
    "/admin/live-quiz/{quiz_id}",
    response_model=LiveQuizAdminDetail,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def update_admin_live_quiz(
    quiz_id: str,
    payload: UpdateLiveQuizRequest,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.update_quiz(quiz_id, payload)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.delete(
    "/admin/live-quiz/{quiz_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def delete_admin_live_quiz(
    quiz_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        service.delete_quiz(quiz_id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post(
    "/admin/live-quiz/{quiz_id}/open-lobby",
    response_model=LiveQuizAdminDetail,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def open_live_quiz_lobby(
    quiz_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.open_lobby(quiz_id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post(
    "/admin/live-quiz/{quiz_id}/start",
    response_model=LiveQuizAdminDetail,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def start_live_quiz(
    quiz_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.start_quiz(quiz_id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post(
    "/admin/live-quiz/{quiz_id}/close-question",
    response_model=LiveQuizAdminDetail,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def close_live_quiz_question(
    quiz_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.close_current_question(quiz_id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post(
    "/admin/live-quiz/{quiz_id}/next-question",
    response_model=LiveQuizAdminDetail,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def next_live_quiz_question(
    quiz_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.next_question(quiz_id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post(
    "/admin/live-quiz/{quiz_id}/finish",
    response_model=LiveQuizAdminDetail,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def finish_live_quiz(
    quiz_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.finish_quiz(quiz_id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post(
    "/admin/live-quiz/{quiz_id}/reset",
    response_model=LiveQuizAdminDetail,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def reset_live_quiz(
    quiz_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.reset_quiz(quiz_id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


# ── Student Endpoints ─────────────────────────────────────────────────────────


@router.get(
    "/live-quiz",
    response_model=list[LiveQuizSummary],
    dependencies=[Depends(require_live_quiz_enabled)],
)
def list_student_quizzes(
    _user: StudentProfile = Depends(current_user),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    return service.list_student_quizzes()


@router.post(
    "/live-quiz/{quiz_id}/join",
    response_model=LiveQuizStudentStateResponse,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def join_live_quiz(
    quiz_id: str,
    payload: JoinLiveQuizRequest,
    user: StudentProfile = Depends(current_user),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    # Client-sent identity fields are accepted for compatibility and ignored; remove in Task 3.
    server_payload = payload.model_copy(
        update={
            "studentId": user.id,
            "studentEmail": user.email,
            "studentName": user.name,
            "collegeName": user.collegeName,
        }
    )
    try:
        return service.join_quiz(quiz_id, server_payload)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.get(
    "/live-quiz/{quiz_id}/state",
    response_model=LiveQuizStudentStateResponse,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def get_live_quiz_state(
    quiz_id: str,
    studentId: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    user: StudentProfile = Depends(current_user),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    try:
        return service.get_student_state(quiz_id, user.id)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post(
    "/live-quiz/{quiz_id}/answer",
    response_model=StudentAnswerState,
    dependencies=[Depends(require_live_quiz_enabled)],
)
def submit_live_quiz_answer(
    quiz_id: str,
    payload: SubmitLiveQuizAnswerRequest,
    user: StudentProfile = Depends(current_user),
    service: LiveQuizService = Depends(get_live_quiz_service),
):
    # Client-sent studentId is accepted for compatibility and ignored; remove in Task 3.
    server_payload = payload.model_copy(update={"studentId": user.id})
    try:
        return service.submit_answer(quiz_id, server_payload)
    except LiveQuizError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)
