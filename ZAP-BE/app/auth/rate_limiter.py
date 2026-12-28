import time
from collections import deque
from threading import Lock

from fastapi import HTTPException, status

WINDOW_SECONDS = 300  # 5 minutes
MAX_PER_IDENTIFIER = 10
MAX_PER_ADDRESS = 60
PRUNE_KEY_THRESHOLD = 1000

RESET_CODE_WINDOW_SECONDS = 600  # 10 minutes
RESET_CODE_MAX_PER_ADDRESS = 25
RESET_CONFIRM_WINDOW_SECONDS = 300  # 5 minutes
RESET_CONFIRM_MAX_PER_ADDRESS = 30


def _prune_deque(bucket: deque[float], now: float, window: int) -> None:
    cutoff = now - window
    while bucket and bucket[0] <= cutoff:
        bucket.popleft()


def _prune_store(store: dict[str, deque[float]], now: float, window: int) -> None:
    if len(store) < PRUNE_KEY_THRESHOLD:
        return
    stale = []
    for key, bucket in store.items():
        _prune_deque(bucket, now, window)
        if not bucket:
            stale.append(key)
    for key in stale:
        store.pop(key, None)


class LoginRateLimiter:
    """Limits failed sign-in attempts in memory per machine: 10 per 5 minutes for each
    account identifier, and 60 per 5 minutes for each network address. Successful sign-ins
    never count against a shared classroom NAT address and clear the account bucket."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._by_name: dict[str, deque[float]] = {}
        self._by_address: dict[str, deque[float]] = {}

    def _raise_if_limited(
        self,
        store: dict[str, deque[float]],
        key: str,
        limit: int,
        now: float,
        message: str,
    ) -> None:
        bucket = store.get(key)
        if not bucket:
            return
        _prune_deque(bucket, now, WINDOW_SECONDS)
        if not bucket:
            store.pop(key, None)
            return
        if len(bucket) >= limit:
            wait = max(1, int(bucket[0] + WINDOW_SECONDS - now) + 1)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"{message} Please try again in {wait} seconds.",
                headers={"Retry-After": str(wait)},
            )

    def _record_bucket(self, store: dict[str, deque[float]], key: str, now: float) -> None:
        _prune_store(store, now, WINDOW_SECONDS)
        bucket = store.get(key)
        if bucket is None:
            bucket = deque()
            store[key] = bucket
        _prune_deque(bucket, now, WINDOW_SECONDS)
        bucket.append(now)

    def check(self, identifier: str, address: str) -> None:
        name_key = identifier.strip().lower()
        addr_key = address.strip() or "unknown"
        now = time.monotonic()
        with self._lock:
            self._raise_if_limited(
                self._by_name,
                name_key,
                MAX_PER_IDENTIFIER,
                now,
                "Too many sign-in attempts for this account.",
            )
            self._raise_if_limited(
                self._by_address,
                addr_key,
                MAX_PER_ADDRESS,
                now,
                "Too many sign-in attempts from your network.",
            )

    def record_failure(self, identifier: str, address: str) -> None:
        name_key = identifier.strip().lower()
        addr_key = address.strip() or "unknown"
        now = time.monotonic()
        with self._lock:
            self._record_bucket(self._by_name, name_key, now)
            self._record_bucket(self._by_address, addr_key, now)

    def clear_identifier(self, identifier: str) -> None:
        name_key = identifier.strip().lower()
        with self._lock:
            self._by_name.pop(name_key, None)

    def reset(self) -> None:
        with self._lock:
            self._by_name.clear()
            self._by_address.clear()


class AddressRateLimiter:
    """Sliding-window per-network-address limiter for password reset endpoints."""

    def __init__(self, *, window_seconds: int, max_requests: int, message: str) -> None:
        self._window = window_seconds
        self._limit = max_requests
        self._message = message
        self._lock = Lock()
        self._by_address: dict[str, deque[float]] = {}

    def check(self, address: str) -> None:
        addr_key = address.strip() or "unknown"
        now = time.monotonic()
        with self._lock:
            _prune_store(self._by_address, now, self._window)
            bucket = self._by_address.get(addr_key)
            if bucket is None:
                bucket = deque()
                self._by_address[addr_key] = bucket
            _prune_deque(bucket, now, self._window)
            if len(bucket) >= self._limit:
                wait = max(1, int(bucket[0] + self._window - now) + 1)
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"{self._message} Please try again in {wait} seconds.",
                    headers={"Retry-After": str(wait)},
                )
            bucket.append(now)

    def reset(self) -> None:
        with self._lock:
            self._by_address.clear()


login_rate_limiter = LoginRateLimiter()
reset_code_rate_limiter = AddressRateLimiter(
    window_seconds=RESET_CODE_WINDOW_SECONDS,
    max_requests=RESET_CODE_MAX_PER_ADDRESS,
    message="Too many password reset requests from your network.",
)
reset_confirm_rate_limiter = AddressRateLimiter(
    window_seconds=RESET_CONFIRM_WINDOW_SECONDS,
    max_requests=RESET_CONFIRM_MAX_PER_ADDRESS,
    message="Too many password reset attempts from your network.",
)
