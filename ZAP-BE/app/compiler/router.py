from urllib.parse import urlsplit
import httpx
from fastapi import APIRouter, HTTPException, status
from app.config import get_settings
from executor.compiler_runner import (
    CompilerRunRequest,
    CompilerRunResponse,
    execute_compiler_run,
)

router = APIRouter(prefix="/api/v1/compiler", tags=["compiler"])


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


@router.post("/run", response_model=CompilerRunResponse)
def run_compiler_code(payload: CompilerRunRequest):
    settings = get_settings()
    if settings.GCP_PROJECT_ID:
        return _forward_to_executor(payload, settings)
    return execute_compiler_run(payload)
