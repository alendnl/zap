from __future__ import annotations
import logging
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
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

@router.post("", response_model=SubmissionCreateResponse, status_code=status.HTTP_202_ACCEPTED)
@router.post("/", response_model=SubmissionCreateResponse, status_code=status.HTTP_202_ACCEPTED)
def submit_code(
    payload: SubmissionCreateRequest,
    request: Request,
    service: SubmissionService = Depends(get_submission_service),
    rate_limiter: SubmissionRateLimiter = Depends(get_submission_rate_limiter),
):
    user_key = (payload.userId or "").strip() or (request.client.host if request.client else "anonymous")
    rate_limiter.check_rate_limit(user_key)

    # Answered here, because an unhandled error reaches the browser without its text.
    try:
        submission = service.create_submission(payload)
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
    limit: int = 50,
    skip: int = 0,
    service: SubmissionService = Depends(get_submission_service)
):
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    submissions = service.list_submissions(
        user_id=userId,
        question_id=questionId,
        mode=mode,
        contest_id=contestId,
        limit=limit,
        skip=skip
    )
    return [service.fail_if_too_old(submission) for submission in submissions]

@router.get("/{submission_id}", response_model=Submission)
def get_submission_status(
    submission_id: str,
    response: Response,
    service: SubmissionService = Depends(get_submission_service)
):
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    submission = service.get_submission(submission_id)
    if not submission:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Submission '{submission_id}' not found"
        )
    return service.fail_if_too_old(submission)

@router.post("/{submission_id}/cancel", response_model=Submission)
def cancel_submission(
    submission_id: str,
    service: SubmissionService = Depends(get_submission_service)
):
    """Cancels a waiting or running submission. One that is already finished stays as it is and
    is returned, so the student sees the result."""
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
