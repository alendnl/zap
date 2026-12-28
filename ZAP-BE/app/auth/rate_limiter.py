import time
from collections import deque
from threading import Lock

from fastapi import HTTPException, status

WINDOW_SECONDS = 300  # 5 minutes
MAX_PER_IDENTIFIER = 10
MAX_PER_ADDRESS = 60


class LoginRateLimiter:
    """Limits sign-in attempts in memory per machine: 10 per 5 minutes for each account
    identifier, and 60 per 5 minutes for each network address (a whole classroom shares one)."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._by_name: dict[str, deque[float]] = {}
        self._by_address: dict[str, deque[float]] = {}

    def _prune(self, bucket: deque[float], now: float) -> None:
        cutoff = now - WINDOW_SECONDS
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

    def _check_bucket(
        self,
        store: dict[str, deque[float]],
        key: str,
        limit: int,
        now: float,
        message: str,
    ) -> None:
        bucket = store.get(key)
        if bucket is None:
            bucket = deque()
            store[key] = bucket
        self._prune(bucket, now)
        if len(bucket) >= limit:
            wait = max(1, int(bucket[0] + WINDOW_SECONDS - now) + 1)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"{message} Please try again in {wait} seconds.",
                headers={"Retry-After": str(wait)},
            )
        bucket.append(now)

    def check(self, identifier: str, address: str) -> None:
        name_key = identifier.strip().lower()
        addr_key = address.strip() or "unknown"
        now = time.monotonic()
        with self._lock:
            self._check_bucket(
                self._by_name,
                name_key,
                MAX_PER_IDENTIFIER,
                now,
                "Too many sign-in attempts for this account.",
            )
            self._check_bucket(
                self._by_address,
                addr_key,
                MAX_PER_ADDRESS,
                now,
                "Too many sign-in attempts from your network.",
            )

    def reset(self) -> None:
        with self._lock:
            self._by_name.clear()
            self._by_address.clear()


login_rate_limiter = LoginRateLimiter()
