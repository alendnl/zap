from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException, Response, status
from app.admin.router import is_authorized_admin
from app.admin.service import AdminService
from app.auth.access import current_user, user_matches_identifier
from app.auth.models import StudentProfile
from app.db.mongodb import get_database
from app.activity.models import UserActivity, UserActivitySummary
from app.activity.service import ActivityService

router = APIRouter(prefix="/api/v1/users", tags=["activity"])


def get_activity_service(db = Depends(get_database)) -> ActivityService:
    return ActivityService(db)


def _assert_can_view_activity(user_id: str, user: StudentProfile, db) -> None:
    if user_matches_identifier(user, user_id):
        return
    if is_authorized_admin(AdminService(db), user.email):
        return
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Activity not found.")


@router.get("/{user_id}/activity", response_model=UserActivity)
def get_user_activity(
    user_id: str,
    response: Response,
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: ActivityService = Depends(get_activity_service),
):
    _assert_can_view_activity(user_id, user, db)
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    target = user.id if user_matches_identifier(user, user_id) else user_id
    return service.get_activity(target)


@router.get("/{user_id}/activity/summary", response_model=UserActivitySummary)
def get_user_activity_summary(
    user_id: str,
    response: Response,
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: ActivityService = Depends(get_activity_service),
):
    _assert_can_view_activity(user_id, user, db)
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    target = user.id if user_matches_identifier(user, user_id) else user_id
    return service.get_summary(target)
