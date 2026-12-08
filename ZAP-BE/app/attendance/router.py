from __future__ import annotations

from typing import Optional
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status

from app.admin.router import get_admin_service, is_authorized_admin
from app.admin.service import AdminService
from app.auth.models import StudentProfile
from app.auth.service import AuthService
from app.config import get_settings
from app.attendance.models import (
    AttendanceAttemptLog,
    AttendanceConfigResponse,
    AttendanceDashboardOverview,
    AttendanceRecordsPage,
    AttendanceSessionSummary,
    CancelChallengeRequest,
    CreateAttendanceSessionRequest,
    DeleteAttendanceRecordsResponse,
    MarkAttendanceRequest,
    MarkAttendanceResponse,
    RollingQrPayload,
    StudentAttendanceHistoryResponse,
    StudentReportsResponse,
    VerifyQrRequest,
    VerifyQrResponse,
)
from app.attendance.service import AttendanceError, AttendanceService
from app.db.mongodb import get_database

router = APIRouter(prefix="/api/v1", tags=["attendance"])


def get_attendance_service(db=Depends(get_database)) -> AttendanceService:
    return AttendanceService(db)


def _require_admin(
    email: Optional[str],
    x_admin_email: Optional[str],
    admin_service: AdminService,
) -> str:
    target_email = (email or x_admin_email or "").strip()
    if not is_authorized_admin(admin_service, target_email):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Admin access required. User email is not present in admin collection.",
        )
    return target_email


@router.post(
    "/admin/attendance/sessions",
    response_model=AttendanceSessionSummary,
    status_code=status.HTTP_201_CREATED,
)
def create_attendance_session(
    payload: CreateAttendanceSessionRequest,
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    admin_email = _require_admin(email, x_admin_email, admin_service)
    try:
        return service.create_session(payload, admin_email)
    except AttendanceError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.get("/admin/attendance/sessions", response_model=list[AttendanceSessionSummary])
def list_attendance_sessions(
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    class_batch: Optional[str] = Query(None),
    subject: Optional[str] = Query(None),
    session_status: Optional[str] = Query(None, alias="status"),
    limit: int = Query(50, ge=1, le=200),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    return service.list_sessions(
        class_batch=class_batch,
        subject=subject,
        status=session_status,
        limit=limit,
    )


@router.get("/admin/attendance/sessions/{session_id}/qr", response_model=RollingQrPayload)
def get_rolling_qr(
    session_id: str,
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    try:
        return service.get_rolling_qr(session_id)
    except AttendanceError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post("/admin/attendance/sessions/{session_id}/close", response_model=AttendanceSessionSummary)
def close_attendance_session(
    session_id: str,
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    try:
        return service.close_session(session_id)
    except AttendanceError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.get("/admin/attendance/overview", response_model=AttendanceDashboardOverview)
def get_attendance_overview(
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    return service.get_dashboard_overview()


@router.get("/admin/attendance/records", response_model=AttendanceRecordsPage)
def list_attendance_records(
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    class_batch: Optional[str] = Query(None),
    subject: Optional[str] = Query(None),
    session_id: Optional[str] = Query(None),
    date_range: Optional[str] = Query(None),
    exact_date: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=1, le=500),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    return service.list_records(
        class_batch=class_batch,
        subject=subject,
        session_id=session_id,
        date_range=date_range,
        exact_date=exact_date,
        search=search,
        page=page,
        limit=limit,
    )


@router.get("/admin/attendance/reports", response_model=StudentReportsResponse)
def list_student_attendance_reports(
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    class_batch: Optional[str] = Query(None),
    subject: Optional[str] = Query(None),
    date_range: Optional[str] = Query(None),
    exact_date: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=1, le=500),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    return service.get_student_reports(
        class_batch=class_batch,
        subject=subject,
        date_range=date_range,
        exact_date=exact_date,
        search=search,
        page=page,
        limit=limit,
    )


@router.get("/admin/attendance/attempts", response_model=list[AttendanceAttemptLog])
def list_attendance_attempt_logs(
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    session_id: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    return service.list_attempt_logs(session_id=session_id, limit=limit)


@router.get("/attendance/config", response_model=AttendanceConfigResponse)
def get_attendance_config():
    return AttendanceConfigResponse(faceAuthEnabled=get_settings().ENABLE_FACE_AUTH)


@router.post("/attendance/verify-qr", response_model=VerifyQrResponse)
def verify_attendance_qr(
    payload: VerifyQrRequest,
    service: AttendanceService = Depends(get_attendance_service),
):
    try:
        return service.verify_qr(payload)
    except AttendanceError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post("/attendance/cancel-challenge")
def cancel_attendance_challenge(
    payload: CancelChallengeRequest,
    service: AttendanceService = Depends(get_attendance_service),
):
    try:
        service.cancel_challenge(payload)
    except AttendanceError:
        pass
    return {"cancelled": True}


@router.post("/attendance/mark", response_model=MarkAttendanceResponse)
def mark_student_attendance(
    payload: MarkAttendanceRequest,
    service: AttendanceService = Depends(get_attendance_service),
):
    try:
        return service.mark_attendance(payload)
    except AttendanceError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.post("/admin/attendance/users/{identifier}/reset-face", response_model=StudentProfile)
def reset_student_face_signature(
    identifier: str,
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    admin_service: AdminService = Depends(get_admin_service),
    db=Depends(get_database),
):
    _require_admin(email, x_admin_email, admin_service)
    try:
        return AuthService(db).reset_face(identifier)
    except ValueError as err:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(err))


@router.get("/attendance/my-history", response_model=StudentAttendanceHistoryResponse)
def get_my_attendance_history(
    email: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None),
    subject: Optional[str] = Query(None),
    month: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    service: AttendanceService = Depends(get_attendance_service),
):
    return service.get_student_history(
        email=email,
        user_id=user_id,
        subject=subject,
        month=month,
        search=search,
    )


@router.delete(
    "/admin/attendance/records/{record_id}",
    response_model=DeleteAttendanceRecordsResponse,
)
def delete_attendance_record(
    record_id: str,
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    try:
        return service.delete_record(record_id)
    except AttendanceError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message)


@router.delete(
    "/admin/attendance/records",
    response_model=DeleteAttendanceRecordsResponse,
)
def delete_all_attendance_records(
    email: Optional[str] = Query(None),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email"),
    class_batch: Optional[str] = Query(None),
    subject: Optional[str] = Query(None),
    session_id: Optional[str] = Query(None),
    service: AttendanceService = Depends(get_attendance_service),
    admin_service: AdminService = Depends(get_admin_service),
):
    _require_admin(email, x_admin_email, admin_service)
    return service.delete_all_records(
        class_batch=class_batch,
        subject=subject,
        session_id=session_id,
    )
