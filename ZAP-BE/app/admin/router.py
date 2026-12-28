from fastapi import APIRouter, Depends, HTTPException, Query, Header, status, Request
from typing import Optional
from app.auth.access import current_user, require_admin
from app.auth.models import StudentProfile
from app.db.mongodb import get_database, get_database_for_env
from app.admin.models import (
    AdminCheckResponse,
    AdminUsersResponse,
    AdminOverviewResponse,
    UserDetailActivityResponse,
)
from app.admin.service import AdminService

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


def get_admin_service(request: Request, db=Depends(get_database)) -> AdminService:
    return AdminService(db)


def is_authorized_admin(service: AdminService, target_email: str) -> bool:
    """Verifies admin access in current DB or falls back across production and QA databases."""
    if not target_email:
        return False
    if service.is_admin(target_email):
        return True
    try:
        prod_db = get_database_for_env("production")
        qa_db = get_database_for_env("qa")
        if AdminService(prod_db).is_admin(target_email) or AdminService(qa_db).is_admin(target_email):
            return True
    except Exception:
        pass
    return False


@router.get("/check-access", response_model=AdminCheckResponse)
def check_admin_access(
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    user: StudentProfile = Depends(current_user),
    service: AdminService = Depends(get_admin_service),
):
    is_admin = is_authorized_admin(service, user.email)
    return AdminCheckResponse(isAdmin=is_admin, email=user.email)


@router.get("/overview", response_model=AdminOverviewResponse)
def get_admin_overview(
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: AdminService = Depends(get_admin_service),
):
    return service.get_overview()


@router.get("/users", response_model=AdminUsersResponse)
def get_users_dashboard(
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    college: Optional[str] = Query(None, description="Filter by college name"),
    search: Optional[str] = Query(None, description="Search by student name, email, id, or college"),
    page: Optional[int] = Query(1, ge=1, description="Page number for pagination"),
    limit: Optional[int] = Query(10, ge=1, le=100, description="Items per page"),
    sort_by: Optional[str] = Query("solved_desc", description="Sort option (solved_desc, accuracy_desc, name_asc, recent_joined)"),
    _admin: StudentProfile = Depends(require_admin),
    service: AdminService = Depends(get_admin_service),
):
    return service.get_users_dashboard(
        college=college,
        search=search,
        page=page,
        limit=limit,
        sort_by=sort_by,
    )


@router.get("/users/{user_id}", response_model=UserDetailActivityResponse)
def get_user_detail(
    user_id: str,
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    _admin: StudentProfile = Depends(require_admin),
    service: AdminService = Depends(get_admin_service),
):
    detail = service.get_user_details(user_id)
    if not detail:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"User '{user_id}' not found.",
        )

    return detail
