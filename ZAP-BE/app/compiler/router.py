import logging
from urllib.parse import urlsplit
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from app.auth.access import current_user
from app.auth.models import StudentProfile
from app.compiler.rate_limiter import client_address, compiler_rate_limiter
from app.config import get_settings
from app.db.mongodb import get_request_environment
from executor.compiler_runner import (
    CompilerRunRequest,
    CompilerRunResponse,
    execute_compiler_run,
)

router = APIRouter(prefix="/api/v1/compiler", tags=["compiler"])
logger = logging.getLogger(__name__)

# Waiting for a free machine and starting it (up to 20 s), compiling (20 s) and running (5 s).
PLAY_TIMEOUT_SECONDS = 45.0


def _resolve_executor_compiler_url(settings) -> str:
    if settings.EXECUTOR_COMPILER_URL:
        return settings.EXECUTOR_COMPILER_URL
    task_url = settings.EXECUTOR_TASK_URL.rstrip("/")
    if task_url.endswith("/internal/tasks/execute"):
        base = task_url[: -len("/internal/tasks/execute")]
        return f"{base}/internal/compiler/run"
    parts = urlsplit(task_url)
    return f"{parts.scheme}://{parts.netloc}/internal/compiler/run"


def _fetch_executor_oidc_token(audience: str) -> str:
    from google.auth.transport.requests import Request as GoogleAuthRequest
    from google.oauth2 import id_token

    return id_token.fetch_id_token(GoogleAuthRequest(), audience)


def _forward_to_executor(payload: CompilerRunRequest, settings) -> CompilerRunResponse:
    compiler_url = _resolve_executor_compiler_url(settings)
    parts = urlsplit(compiler_url)
    audience = settings.TASKS_OIDC_AUDIENCE or f"{parts.scheme}://{parts.netloc}"

    try:
        token = _fetch_executor_oidc_token(audience)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to authenticate with executor service: {exc}",
        )

    timeout_seconds = max(15.0, ((payload.timeoutMs or 5000) / 1000.0) + 15.0)
    try:
        resp = httpx.post(
            compiler_url,
            json=payload.model_dump(),
            headers={"Authorization": f"Bearer {token}"},
            timeout=timeout_seconds,
        )
    except httpx.TimeoutException:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Executor service timed out while running code.",
        )
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to reach executor service: {exc}",
        )

    if resp.status_code >= 400:
        detail = None
        try:
            detail = resp.json().get("detail")
        except Exception:
            detail = resp.text
        if resp.status_code == status.HTTP_400_BAD_REQUEST:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=detail or f"Executor returned HTTP {resp.status_code}",
        )

    return CompilerRunResponse(**resp.json())


async def _run_on_new_judge(payload: CompilerRunRequest, settings) -> CompilerRunResponse:
    """Runs the code on zap-judge-play. Waiting takes no thread, so a busy playground cannot
    use up the threads that submissions need."""
    base = settings.JUDGE_PLAY_URL.rstrip("/")
    if not base:
        logger.error("The new judge is on, but JUDGE_PLAY_URL is not set")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The compiler is not set up: JUDGE_PLAY_URL is missing.",
        )
    try:
        headers = {}
        if settings.GCP_PROJECT_ID:
            headers["Authorization"] = f"Bearer {await run_in_threadpool(_fetch_executor_oidc_token, base)}"
        async with httpx.AsyncClient(timeout=PLAY_TIMEOUT_SECONDS) as client:
            # Only what the caller set: the judge knows the memory each language needs.
            resp = await client.post(
                f"{base}/internal/compiler/run",
                json=payload.model_dump(exclude_unset=True),
                headers=headers,
            )
        if resp.status_code == status.HTTP_200_OK:
            return CompilerRunResponse(**resp.json())
        if resp.status_code == status.HTTP_400_BAD_REQUEST:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=resp.json()["detail"])
    except HTTPException:
        raise
    except httpx.TimeoutException:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Running your code took too long. Please try again.",
        )
    except Exception as exc:  # no token, no connection, or an answer that is not from the judge
        logger.error("zap-judge-play failed: %s", type(exc).__name__)
    else:
        if resp.status_code == status.HTTP_429_TOO_MANY_REQUESTS:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="The compiler is busy. Please try again in a moment.",
                headers={"Retry-After": "5"},
            )
        logger.error("zap-judge-play answered HTTP %s", resp.status_code)
    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail="The compiler is not available right now. Please try again in a moment.",
    )


@router.post("/run", response_model=CompilerRunResponse)
async def run_compiler_code(
    payload: CompilerRunRequest,
    request: Request,
    _user: StudentProfile = Depends(current_user),
):
    compiler_rate_limiter.check(client_address(request))
    settings = get_settings()
    if settings.judge_v2_enabled(get_request_environment(request)):
        return await _run_on_new_judge(payload, settings)
    if settings.GCP_PROJECT_ID:
        return await run_in_threadpool(_forward_to_executor, payload, settings)
    return await run_in_threadpool(execute_compiler_run, payload)
