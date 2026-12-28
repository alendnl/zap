from __future__ import annotations
import logging
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from app.admin.router import is_authorized_admin
from app.admin.service import AdminService
from app.auth.access import current_user, user_matches_identifier
from app.auth.models import StudentProfile
from app.contests.submits import ContestClosed
from app.db.mongodb import get_database, get_request_environment
from app.submissions.models import (
    Submission,
    SubmissionCreateRequest,
    SubmissionCreateResponse,
    SubmissionMode,
    SubmissionStatus,
    SubmissionVerdict,
    SubmissionSummary,
)
from app.submissions.queue import QueueError, QueueNotSetUp, get_queue_for_env
from app.submissions.service import SubmissionService
from app.submissions.rate_limiter import get_submission_rate_limiter, SubmissionRateLimiter

router = APIRouter(prefix="/api/v1/submissions", tags=["submissions"])
logger = logging.getLogger(__name__)


def get_submission_service(request: Request, db = Depends(get_database)) -> SubmissionService:
    env = get_request_environment(request)
    return SubmissionService(db, get_queue_for_env(env), env)


def _owns_submission(submission: Submission, user: StudentProfile) -> bool:
    if submission.userId and user_matches_identifier(user, submission.userId):
        return True
    sub_email = getattr(submission, "userEmail", None)
    if sub_email and sub_email.strip().lower() == user.email.lower():
        return True
    return False


@router.post("", response_model=SubmissionCreateResponse, status_code=status.HTTP_202_ACCEPTED)
@router.post("/", response_model=SubmissionCreateResponse, status_code=status.HTTP_202_ACCEPTED)
def submit_code(
    payload: SubmissionCreateRequest,
    user: StudentProfile = Depends(current_user),
    service: SubmissionService = Depends(get_submission_service),
    rate_limiter: SubmissionRateLimiter = Depends(get_submission_rate_limiter),
):
    rate_limiter.check_rate_limit(user.id)
    # Client-sent userId is accepted for compatibility and ignored; remove in Task 3.
    server_payload = payload.model_copy(update={"userId": user.id})

    # Answered here, because an unhandled error reaches the browser without its text.
    try:
        submission = service.create_submission(server_payload, user=user)
    except ContestClosed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="The contest is over, so this code was not accepted. Everything you submitted before the end counts.",
        )
    except QueueNotSetUp as exc:
        logger.error("Submission refused: %s", exc)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except QueueError:
        logger.exception("Submission failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Your code could not be sent to the judge. Please try again.",
        )
    return SubmissionCreateResponse(
        submissionId=submission.id,
        status=submission.status
    )


@router.get("", response_model=List[SubmissionSummary])
@router.get("/", response_model=List[SubmissionSummary])
def list_submissions(
    response: Response,
    userId: Optional[str] = None,
    questionId: Optional[str] = None,
    mode: Optional[SubmissionMode] = None,
    contestId: Optional[str] = None,
    limit: int = Query(20, ge=1),
    skip: int = Query(0, ge=0),
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: SubmissionService = Depends(get_submission_service),
):
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    # Clamp instead of returning 422 so already-open pre-deploy tabs sending limit=200 keep working.
    effective_limit = min(limit, 50)
    if userId and user_matches_identifier(user, userId):
        effective_user_id = user.id
    else:
        is_admin = is_authorized_admin(AdminService(db), user.email)
        effective_user_id = userId if is_admin else user.id
    submissions = service.list_submissions(
        user_id=effective_user_id,
        question_id=questionId,
        mode=mode,
        contest_id=contestId,
        limit=effective_limit,
        skip=skip,
        user=user,
    )
    return [service.fail_if_too_old(submission) for submission in submissions]


@router.get("/{submission_id}", response_model=Submission)
def get_submission_status(
    submission_id: str,
    response: Response,
    include_code: bool = Query(True, description="Set false while polling to omit sourceCode"),
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: SubmissionService = Depends(get_submission_service),
):
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    submission = service.get_submission(submission_id, include_code=include_code)
    if not submission:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Submission '{submission_id}' not found"
        )
    if not _owns_submission(submission, user) and not is_authorized_admin(AdminService(db), user.email):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Submission '{submission_id}' not found"
        )
    return service.fail_if_too_old(submission)


@router.post("/{submission_id}/cancel", response_model=Submission)
def cancel_submission(
    submission_id: str,
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: SubmissionService = Depends(get_submission_service),
):
    """Cancels a waiting or running submission. One that is already finished stays as it is and
    is returned, so the student sees the result."""
    existing = service.get_submission(submission_id)
    if not existing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Submission '{submission_id}' not found"
        )
    if not _owns_submission(existing, user) and not is_authorized_admin(AdminService(db), user.email):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Submission '{submission_id}' not found"
        )
    submission = service.update_submission_status(
        submission_id=submission_id,
        status=SubmissionStatus.COMPLETED,
        verdict=SubmissionVerdict.CANCELLED
    )
    if not submission:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Submission '{submission_id}' not found"
        )
    return submission
