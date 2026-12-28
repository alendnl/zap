import ipaddress
import time
from collections import Counter
from threading import Lock

from fastapi import HTTPException, Request, status
from app.config import get_settings

WINDOW_SECONDS = 60


def client_address(request: Request) -> str:
    """The address of the caller, as Google's front end saw it.

    The browser calls Cloud Run directly, not through Vercel. Cloud Run adds the real address at
    the end of X-Forwarded-For. Everything before it, and headers such as X-Real-IP, can be made
    up by the caller. request.client is only the front end itself."""
    last = ",".join(request.headers.getlist("X-Forwarded-For")).split(",")[-1].strip()
    address = last or (request.client.host if request.client else "unknown")
    try:
        if ipaddress.ip_address(address).version == 6:
            # One home or phone has a whole /64 and can use any address in it.
            return str(ipaddress.ip_network(f"{address}/64", strict=False))
    except ValueError:
        pass
    return address


class CompilerRateLimiter:
    """Runs of the plain compiler per client address and minute, apart from the submission limit.

    A whole classroom can share one address, so COMPILER_RATE_LIMIT_PER_MINUTE is for a class and
    not for one person. Counts are in memory: each zap-api instance allows the full number, and a
    restart forgets them."""

    def __init__(self):
        self._lock = Lock()
        self._window_start = 0.0
        self._runs: Counter[str] = Counter()

    def check(self, address: str) -> None:
        limit = get_settings().COMPILER_RATE_LIMIT_PER_MINUTE
        if limit <= 0:
            return
        now = time.monotonic()
        with self._lock:
            if now - self._window_start >= WINDOW_SECONDS:
                self._window_start = now
                self._runs.clear()
            if self._runs[address] >= limit:
                wait = int(self._window_start + WINDOW_SECONDS - now) + 1
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Too many runs from your network in one minute. Please try again in {wait} seconds.",
                    headers={"Retry-After": str(wait)},
                )
            self._runs[address] += 1

    def reset(self) -> None:
        with self._lock:
            self._window_start = 0.0
            self._runs.clear()


compiler_rate_limiter = CompilerRateLimiter()
