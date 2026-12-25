"""Executor task handler — HTTP consumer for Google Cloud Tasks.

Cloud Tasks delivers execution jobs to this endpoint. The endpoint:

1. Verifies the request comes from Cloud Tasks (OIDC token / service account).
2. Atomically transitions the submission QUEUED -> RUNNING.
3. Loads the submission and question from MongoDB.
4. Runs the JudgeEngine inside the sandbox.
5. Stores the final result in MongoDB.
6. Returns HTTP 200 on success (acknowledge) or a retryable status on failure.
"""
import logging
import threading
import time
from collections import OrderedDict
from typing import Any
from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel
from app.config import get_settings
from app.db.mongodb import get_database_for_env
from app.questions.models import TestCaseVisibility
from app.submissions.models import SubmissionStatus, SubmissionVerdict, SubmissionMode
from app.submissions.queue import get_queue_for_env
from app.submissions.service import SubmissionService
from executor.compiler_runner import CompilerRunRequest, CompilerRunResponse, execute_compiler_run
from executor.languages import get_runner
from executor.judge.judge import JudgeEngine
from executor.core.runner import ExecutionLimits

router = APIRouter(prefix="/internal/tasks", tags=["internal-tasks"])
compiler_router = APIRouter(prefix="/internal/compiler", tags=["internal-compiler"])
logger = logging.getLogger(__name__)


class PermanentExecutionError(Exception):
    """An invalid job that will not succeed if Cloud Tasks retries it."""


def create_app():
    """Build the minimal HTTP app used by the separately deployed executor."""
    from fastapi import FastAPI

    app = FastAPI(title="ZAP Executor", docs_url=None, redoc_url=None, openapi_url=None)
    app.include_router(router)
    app.include_router(compiler_router)

    @app.get("/health")
    def health_check():
        return {"status": "healthy", "service": "ZAP-EXECUTOR", "environment": get_settings().ENVIRONMENT}

    return app


class TaskPayload(BaseModel):
    submissionId: str
    environment: str = "production"


def _verify_google_id_token(token: str, audience: str) -> dict:
    from google.auth.transport.requests import Request as GoogleAuthRequest
    from google.oauth2 import id_token

    return id_token.verify_oauth2_token(token, GoogleAuthRequest(), audience=audience)


def _verify_oidc_caller(request: Request, allowed_emails: set[str], caller_label: str) -> None:
    """Verifies an OIDC Bearer token from an authorized GCP service account."""
    settings = get_settings()
    if not settings.GCP_PROJECT_ID:
        # Local development / tests: allow unauthenticated internal calls.
        return

    token = request.headers.get("Authorization", "")
    if not token.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Missing {caller_label} authorization token",
        )

    try:
        claims = _verify_google_id_token(token[7:], settings.TASKS_OIDC_AUDIENCE)
        email = claims.get("email")
        if not email or email not in allowed_emails or not claims.get("email_verified"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Unexpected {caller_label} caller identity",
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid {caller_label} token: {exc}",
        )


def verify_cloud_tasks(request: Request) -> None:
    """Verifies that the request originates from Google Cloud Tasks."""
    settings = get_settings()
    allowed = {settings.TASKS_SERVICE_ACCOUNT} if settings.TASKS_SERVICE_ACCOUNT else set()
    _verify_oidc_caller(request, allowed, "Cloud Tasks")


def verify_compiler_caller(request: Request) -> None:
    """Verifies that internal compiler requests originate from zap-api or Cloud Tasks."""
    settings = get_settings()
    allowed = {
        email
        for email in (settings.API_SERVICE_ACCOUNT, settings.TASKS_SERVICE_ACCOUNT)
        if email
    }
    _verify_oidc_caller(request, allowed, "internal compiler")


@compiler_router.post("/run", response_model=CompilerRunResponse)
def run_internal_compiler(
    request: Request,
    payload: CompilerRunRequest,
):
    verify_compiler_caller(request)
    return execute_compiler_run(payload)


@router.post("/execute")
def execute_task(
    request: Request,
    payload: TaskPayload,
):
    verify_cloud_tasks(request)

    submission_id = payload.submissionId
    if not submission_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing submissionId in task payload",
        )

    env = payload.environment
    retry_count = request.headers.get("X-CloudTasks-TaskRetryCount", "0")
    try:
        retry_count_value = int(retry_count)
    except ValueError:
        retry_count_value = 0
    task_name = request.headers.get("X-CloudTasks-TaskName", "unknown")
    logger.info(
        "Starting submission execution",
        extra={
            "submission_id": submission_id,
            "environment": env,
            "task_name": task_name,
            "task_retry_count": retry_count_value,
        },
    )
    db = get_database_for_env(env)
    service = SubmissionService(db, get_queue_for_env(env), env)

    submission = service.get_submission(submission_id)
    if not submission:
        # Submission no longer exists; acknowledge to stop retries.
        return {"status": "acknowledged", "reason": "submission_not_found"}

    # Atomically claim QUEUED -> RUNNING. Duplicate task delivery is acknowledged.
    running = service.claim_submission(submission_id)
    if not running:
        latest = service.get_submission(submission_id)
        if latest and latest.status in [SubmissionStatus.COMPLETED, SubmissionStatus.FAILED]:
            return {"status": "acknowledged", "reason": "already_terminal"}
        # Do not acknowledge a task whose submission is actively being processed;
        # an executor may have timed out while Cloud Tasks is retrying it.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Submission is already being processed; retry later",
        )

    try:
        result = _run_judge(submission_id, submission, env)
        _persist_result(service, submission_id, result)
        logger.info(
            "Submission execution completed",
            extra={
                "submission_id": submission_id,
                "environment": env,
                "task_name": task_name,
                "verdict": result.verdict,
            },
        )
        return {"status": "completed", "verdict": result.verdict}
    except PermanentExecutionError as exc:
        logger.warning(
            "Submission rejected permanently",
            extra={
                "submission_id": submission_id,
                "environment": env,
                "task_name": task_name,
                "task_retry_count": retry_count_value,
                "error": str(exc),
            },
        )
        service.update_submission_status(
            submission_id=submission_id,
            status=SubmissionStatus.FAILED,
            verdict=SubmissionVerdict.SYSTEM_ERROR,
            error_message=str(exc),
        )
        return {"status": "failed", "reason": "permanent_execution_error"}
    except Exception as exc:
        logger.exception(
            "Submission execution failed",
            extra={
                "submission_id": submission_id,
                "environment": env,
                "task_name": task_name,
                "task_retry_count": retry_count_value,
            },
        )
        max_retries = 3  # must match TASKS_MAX_ATTEMPTS in infra/profiles/*.env
        if retry_count_value >= max_retries - 1:
            service.update_submission_status(
                submission_id=submission_id,
                status=SubmissionStatus.FAILED,
                verdict=SubmissionVerdict.SYSTEM_ERROR,
                error_message=f"Execution failed after {max_retries} attempts: {exc}",
            )
            return {"status": "failed", "reason": "retry_limit_exceeded"}

        # Make the job claimable before returning 5xx so Cloud Tasks can retry.
        service.requeue_submission(submission_id, str(exc))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Execution failed: {exc}",
        )


_QUESTION_CACHE_TTL_SECONDS = 60.0
_QUESTION_CACHE_MAX_ENTRIES = 32
_question_cache_lock = threading.Lock()
_question_cache: "OrderedDict[tuple[str, int, str, bool], tuple[float, Any]]" = OrderedDict()


def clear_question_cache() -> None:
    """Clear the in-memory question cache (useful in tests)."""
    with _question_cache_lock:
        _question_cache.clear()


def _get_cached_question(db: Any, question_id: str, include_hidden: bool, environment: str) -> Any:
    """Fetch a question with a short-TTL bounded LRU cache to avoid repeated large Atlas reads."""
    from app.questions.service import QuestionService

    cache_key = (environment, id(db), question_id, include_hidden)
    now = time.monotonic()

    with _question_cache_lock:
        entry = _question_cache.get(cache_key)
        if entry is not None:
            expires_at, cached_q = entry
            if now < expires_at:
                _question_cache.move_to_end(cache_key)
                return cached_q
            del _question_cache[cache_key]

    question = QuestionService(db).get_question(question_id, include_hidden=include_hidden)
    if question is not None:
        with _question_cache_lock:
            _question_cache[cache_key] = (time.monotonic() + _QUESTION_CACHE_TTL_SECONDS, question)
            _question_cache.move_to_end(cache_key)
            while len(_question_cache) > _QUESTION_CACHE_MAX_ENTRIES:
                _question_cache.popitem(last=False)
    return question


def _run_judge(submission_id: str, submission, environment: str = "production") -> Any:
    """Runs the JudgeEngine for a submission loaded from MongoDB."""
    db = get_database_for_env(environment)
    is_run_mode = getattr(submission, "mode", None) in [SubmissionMode.RUN, "RUN"]
    # RUN mode: only visible test cases are fetched from MongoDB (hidden filtered at DB level)
    # SUBMIT mode: all test cases are loaded into sandbox/judge for complete grading
    question = _get_cached_question(db, submission.questionId, include_hidden=not is_run_mode, environment=environment)
    if not question:
        raise PermanentExecutionError(f"Question '{submission.questionId}' not found")

    try:
        runner = get_runner(submission.language)
    except ValueError as exc:
        raise PermanentExecutionError(str(exc)) from exc

    if runner.language not in question.supportedLanguages:
        raise PermanentExecutionError(
            f"Language '{runner.language}' is not enabled for question '{question.slug}'"
        )

    enabled_test_cases = [tc for tc in question.testCases if tc.enabled]
    if not enabled_test_cases:
        raise PermanentExecutionError(f"Question '{question.slug}' has no enabled test cases")

    limits = ExecutionLimits(
        timeout_seconds=question.executionLimits.timeMs / 1000.0,
        memory_mb=question.executionLimits.memoryMb,
        output_limit_bytes=question.executionLimits.outputKb * 1024,
    )

    judge = JudgeEngine()
    is_run_mode = getattr(submission, "mode", None) in [SubmissionMode.RUN, "RUN"]
    if is_run_mode:
        tests_to_judge = [
            tc for tc in enabled_test_cases
            if getattr(tc, "visibility", None) in [TestCaseVisibility.PUBLIC, "PUBLIC"]
            or str(getattr(tc, "visibility", "")).upper().endswith("PUBLIC")
        ]
        if not tests_to_judge:
            tests_to_judge = enabled_test_cases
        serialized_tests = [tc.model_dump() for tc in tests_to_judge]
        custom_input = getattr(submission, "customInput", None)
        if custom_input is not None:
            serialized_tests.append({
                "id": "custom-input",
                "visibility": "CUSTOM",
                "input": custom_input,
                "expectedOutput": "",
                "enabled": True,
            })
    else:
        serialized_tests = [tc.model_dump() for tc in enabled_test_cases]

    return judge.judge(
        runner=runner,
        source_code=submission.sourceCode,
        test_cases=serialized_tests,
        limits=limits,
        submission_id=submission_id,
        fail_fast=False,
        io_schema=question.ioSchema.model_dump() if getattr(question, "ioSchema", None) else None,
    )


def _persist_result(service: SubmissionService, submission_id: str, result) -> None:
    """Stores the judge result in MongoDB."""
    test_results_data = []
    if hasattr(result, "test_results") and result.test_results:
        for tr in result.test_results:
            test_results_data.append({
                "id": tr.id,
                "visibility": tr.visibility,
                "passed": tr.passed,
                "status": tr.status,
                "executionTimeMs": tr.execution_time_ms,
                "input": tr.input,
                "expectedOutput": tr.expected_output,
                "actualOutput": tr.actual_output,
                "error": tr.error,
            })

    service.update_submission_status(
        submission_id=submission_id,
        status=SubmissionStatus.FAILED if result.verdict == "SYSTEM_ERROR" else SubmissionStatus.COMPLETED,
        verdict=SubmissionVerdict(result.verdict),
        execution_time_ms=result.execution_time_ms,
        memory_used_bytes=result.memory_used_bytes,
        tests={
            "total": result.total_tests,
            "passed": result.passed_tests,
            "failed": result.failed_tests,
        },
        test_results=test_results_data,
        compile_output=result.compile_output,
        error_message=result.error_message,
    )