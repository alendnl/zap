from typing import List, Optional, Union, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Query, Header, status
from app.auth.access import current_user, require_admin, user_matches_identifier
from app.auth.models import StudentProfile
from app.db.mongodb import get_database
from app.contests.models import (
    Contest,
    ContestCreate,
    ContestStatus,
    ContestUpdate,
    ContestSummary,
    ContestStartResponse,
    ContestSubmitRequest,
    ContestSubmitResponse,
    ContestResultUpdate,
    ContestSessionSyncRequest,
    ContestAnalyticsResponse,
    ContestSubmissionsResponse,
)
from app.contests.service import ContestNotEnded, ContestService
from app.admin.service import AdminService
from app.admin.router import is_authorized_admin

router = APIRouter(prefix="", tags=["contests"])


def get_contest_service(db=Depends(get_database)) -> ContestService:
    return ContestService(db)


def verify_admin_access(
    email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    admin: StudentProfile = Depends(require_admin),
) -> str:
    return admin.email


def _is_draft(contest: Contest) -> bool:
    return contest.status == ContestStatus.DRAFT or getattr(contest.status, "value", None) == "DRAFT"


def _owns_contest_session(db, contest_id: str, session_id: str, user: StudentProfile) -> bool:
    if db is None or not hasattr(db, "contest_submissions"):
        return False
    doc = db.contest_submissions.find_one(
        {"_id": session_id, "contestId": contest_id},
        {"_id": 0, "studentId": 1, "studentEmail": 1},
    )
    if not doc:
        return False
    sid = str(doc.get("studentId") or "")
    email = str(doc.get("studentEmail") or "")
    return (sid and user_matches_identifier(user, sid)) or (email and email.lower() == user.email.lower())


@router.get("/contests", response_model=Union[List[ContestSummary], List[Contest]])
@router.get("/api/v1/contests", response_model=Union[List[ContestSummary], List[Contest]])
def list_contests(
    status: Optional[str] = Query(None, description="Filter by status (PUBLISHED, COMPLETED, DRAFT, ARCHIVED, or comma-separated)"),
    summary: bool = Query(True, description="Return lightweight summaries"),
    student_id: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    student_email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    student_college: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: ContestService = Depends(get_contest_service),
):
    is_admin = is_authorized_admin(AdminService(db), user.email)
    if is_admin:
        return service.list_contests(
            status=status,
            summary=summary,
            is_admin=True,
        )
    return service.list_contests(
        status=status,
        summary=summary,
        student_id=user.id,
        student_email=user.email,
        student_college=user.collegeName,
        is_admin=False,
    )


@router.post("/contests/seed-sample", response_model=Contest)
@router.post("/api/v1/contests/seed-sample", response_model=Contest)
def seed_sample_contest(
    force: bool = Query(False, description="Force re-seed sample contest"),
    _admin: StudentProfile = Depends(require_admin),
    service: ContestService = Depends(get_contest_service),
):
    contest = service.seed_sample_contest(force=force)
    if not contest:
        raise HTTPException(status_code=500, detail="Failed to seed sample contest")
    return contest


@router.get("/contests/{contest_id_or_slug}", response_model=Contest)
@router.get("/api/v1/contests/{contest_id_or_slug}", response_model=Contest)
def get_contest(
    contest_id_or_slug: str,
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: ContestService = Depends(get_contest_service),
):
    contest = service.get_contest(contest_id_or_slug)
    if not contest:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Contest '{contest_id_or_slug}' not found"
        )
    if _is_draft(contest) and not is_authorized_admin(AdminService(db), user.email):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Contest '{contest_id_or_slug}' not found"
        )
    return contest


@router.post("/contests", response_model=Contest, status_code=status.HTTP_201_CREATED)
@router.post("/api/v1/contests", response_model=Contest, status_code=status.HTTP_201_CREATED)
def create_contest(
    payload: ContestCreate,
    service: ContestService = Depends(get_contest_service),
    admin_email: str = Depends(verify_admin_access),
):
    return service.create_contest(payload, created_by=admin_email)


@router.put("/contests/{contest_id}", response_model=Contest)
@router.put("/api/v1/contests/{contest_id}", response_model=Contest)
def update_contest(
    contest_id: str,
    payload: ContestUpdate,
    service: ContestService = Depends(get_contest_service),
    admin_email: str = Depends(verify_admin_access),
):
    updated = service.update_contest(contest_id, payload)
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Contest '{contest_id}' not found"
        )
    return updated


@router.delete("/contests/{contest_id}", status_code=status.HTTP_204_NO_CONTENT)
@router.delete("/api/v1/contests/{contest_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_contest(
    contest_id: str,
    service: ContestService = Depends(get_contest_service),
    admin_email: str = Depends(verify_admin_access),
):
    success = service.delete_contest(contest_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Contest '{contest_id}' not found"
        )
    return None


@router.post("/contests/{contest_id_or_slug}/start", response_model=ContestStartResponse)
@router.post("/api/v1/contests/{contest_id_or_slug}/start", response_model=ContestStartResponse)
def start_contest(
    contest_id_or_slug: str,
    student_id: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    student_email: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    student_name: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    student_college: Optional[str] = Query(None, description="ignored, remove in Task 3"),
    x_admin_email: Optional[str] = Header(None, alias="X-Admin-Email", description="ignored, remove in Task 3"),
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: ContestService = Depends(get_contest_service),
):
    is_admin = is_authorized_admin(AdminService(db), user.email)
    try:
        return service.start_contest_session(
            contest_id_or_slug,
            student_id=user.id,
            student_email=user.email,
            student_name=user.name,
            student_college=user.collegeName,
            is_admin=is_admin,
        )
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post("/contests/{contest_id_or_slug}/sync")
@router.post("/api/v1/contests/{contest_id_or_slug}/sync")
def sync_contest(
    contest_id_or_slug: str,
    payload: ContestSessionSyncRequest,
    user: StudentProfile = Depends(current_user),
    service: ContestService = Depends(get_contest_service),
):
    # Client-sent identity fields are accepted for compatibility and ignored; remove in Task 3.
    server_payload = payload.model_copy(
        update={
            "studentId": user.id,
            "studentEmail": user.email,
            "studentName": user.name,
        }
    )
    try:
        return service.sync_contest_session(contest_id_or_slug, server_payload)
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post("/contests/{contest_id_or_slug}/submit", response_model=ContestSubmitResponse)
@router.post("/api/v1/contests/{contest_id_or_slug}/submit", response_model=ContestSubmitResponse)
def submit_contest(
    contest_id_or_slug: str,
    payload: ContestSubmitRequest,
    user: StudentProfile = Depends(current_user),
    service: ContestService = Depends(get_contest_service),
):
    # Client-sent identity fields are accepted for compatibility and ignored; remove in Task 3.
    server_payload = payload.model_copy(
        update={
            "studentId": user.id,
            "studentEmail": user.email,
            "studentName": user.name,
        }
    )
    try:
        return service.submit_contest(contest_id_or_slug, server_payload)
    except ContestNotEnded as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": "The contest is still running.", **e.clock},
        )
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.get("/api/v1/contests/{contest_id}/results/{session_id}", response_model=ContestResultUpdate)
def get_contest_result(
    contest_id: str,
    session_id: str,
    waiting_for: str = Query("", max_length=4000, description="pendingSubmits of the scorecard, comma-separated"),
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: ContestService = Depends(get_contest_service),
):
    """For a scorecard that waits for code that is still running. Costs one small read as long as
    nothing has changed."""
    if not _owns_contest_session(db, contest_id, session_id, user) and not is_authorized_admin(
        AdminService(db), user.email
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="This contest result does not exist.",
        )
    try:
        return service.get_result(contest_id, session_id, [i for i in waiting_for.split(",") if i])
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.get("/contests/{contest_id_or_slug}/analytics", response_model=ContestAnalyticsResponse)
@router.get("/api/v1/contests/{contest_id_or_slug}/analytics", response_model=ContestAnalyticsResponse)
def get_contest_analytics(
    contest_id_or_slug: str,
    page: Optional[int] = Query(1, ge=1, description="Page number for candidate submissions"),
    limit: Optional[int] = Query(10, ge=1, le=100, description="Items per page for candidate submissions"),
    search: Optional[str] = Query(None, description="Search candidate by name, email, or id"),
    status: Optional[str] = Query(None, description="Filter candidate by status"),
    integrity: Optional[str] = Query(None, description="Filter candidate by integrity (ALL, CLEAN, FLAGGED)"),
    sort_by: Optional[str] = Query("rank_asc", description="Sort criteria"),
    include_submissions: Optional[bool] = Query(True, description="Whether to include initial candidate submissions page"),
    service: ContestService = Depends(get_contest_service),
    admin_email: str = Depends(verify_admin_access),
):
    try:
        return service.get_contest_analytics(
            contest_id_or_slug,
            page=page,
            limit=limit,
            search=search,
            status=status,
            integrity=integrity,
            sort_by=sort_by,
            include_submissions=include_submissions,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.get("/contests/{contest_id_or_slug}/submissions", response_model=ContestSubmissionsResponse)
@router.get("/api/v1/contests/{contest_id_or_slug}/submissions", response_model=ContestSubmissionsResponse)
def get_contest_submissions(
    contest_id_or_slug: str,
    page: Optional[int] = Query(1, ge=1, description="Page number for candidate submissions"),
    limit: Optional[int] = Query(10, ge=1, le=100, description="Items per page for candidate submissions"),
    search: Optional[str] = Query(None, description="Search candidate by name, email, or id"),
    status: Optional[str] = Query(None, description="Filter candidate by status"),
    integrity: Optional[str] = Query(None, description="Filter candidate by integrity (ALL, CLEAN, FLAGGED)"),
    sort_by: Optional[str] = Query("rank_asc", description="Sort criteria"),
    service: ContestService = Depends(get_contest_service),
    admin_email: str = Depends(verify_admin_access),
):
    try:
        return service.get_contest_submissions(
            contest_id_or_slug,
            page=page,
            limit=limit,
            search=search,
            status=status,
            integrity=integrity,
            sort_by=sort_by,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.get("/contests/{contest_id_or_slug}/submissions/{student_id_or_sub_id}")
@router.get("/api/v1/contests/{contest_id_or_slug}/submissions/{student_id_or_sub_id}")
def get_contest_candidate_submission(
    contest_id_or_slug: str,
    student_id_or_sub_id: str,
    service: ContestService = Depends(get_contest_service),
    admin_email: str = Depends(verify_admin_access),
):
    try:
        candidate_sub = service.get_candidate_submission(contest_id_or_slug, student_id_or_sub_id)
        if not candidate_sub:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Candidate submission '{student_id_or_sub_id}' not found for contest '{contest_id_or_slug}'"
            )
        return candidate_sub
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.delete("/contests/{contest_id_or_slug}/submissions/{student_id_or_sub_id}")
@router.delete("/api/v1/contests/{contest_id_or_slug}/submissions/{student_id_or_sub_id}")
def reset_contest_candidate_submission(
    contest_id_or_slug: str,
    student_id_or_sub_id: str,
    service: ContestService = Depends(get_contest_service),
    admin_email: str = Depends(verify_admin_access),
):
    try:
        deleted = service.delete_contest_submission(contest_id_or_slug, student_id_or_sub_id)
        if not deleted:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Candidate submission '{student_id_or_sub_id}' not found for contest '{contest_id_or_slug}'"
            )
        return {"ok": True, "message": "Candidate contest submission deleted/reset successfully"}
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
