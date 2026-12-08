from __future__ import annotations

import hashlib
import hmac
import math
import secrets
import time
from datetime import datetime, timezone
from typing import Optional, Tuple


TOKEN_PREFIX = "ZAPQR1"


def compute_grace_seconds(interval_seconds: int) -> int:
    """Short grace window so a scan captured right before rotation still succeeds."""
    return min(4, max(2, interval_seconds // 2))


def current_epoch_info(interval_seconds: int, now_ts: Optional[float] = None) -> Tuple[int, int, str]:
    """Return (epoch, seconds_remaining, expires_at_iso) for the given interval."""
    now = time.time() if now_ts is None else now_ts
    epoch = int(now // interval_seconds)
    next_boundary = (epoch + 1) * interval_seconds
    seconds_remaining = max(1, int(math.ceil(next_boundary - now)))
    expires_at = datetime.fromtimestamp(next_boundary, tz=timezone.utc).isoformat()
    return epoch, seconds_remaining, expires_at


def sign_qr_token(session_id: str, epoch: int, nonce: str, secret: str) -> str:
    """Create a compact HMAC-SHA256 rolling QR token."""
    message = f"{session_id}:{epoch}:{nonce}".encode("utf-8")
    sig = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()[:24]
    return f"{TOKEN_PREFIX}:{session_id}:{epoch}:{nonce}:{sig}"


def generate_epoch_nonce() -> str:
    return secrets.token_hex(4)


def parse_qr_token(token: str) -> Optional[Tuple[str, int, str, str]]:
    """Parse `ZAPQR1:<sessionId>:<epoch>:<nonce>:<sig>` or return None if malformed."""
    parts = token.strip().split(":")
    if len(parts) != 5 or parts[0] != TOKEN_PREFIX:
        return None
    _, session_id, epoch_str, nonce, sig = parts
    if not session_id or not nonce or not sig:
        return None
    try:
        epoch = int(epoch_str)
    except ValueError:
        return None
    if epoch < 0:
        return None
    return session_id, epoch, nonce, sig


def verify_qr_token_timing_and_sig(
    session_id: str,
    epoch: int,
    nonce: str,
    sig: str,
    secret: str,
    interval_seconds: int,
    stored_epochs: Optional[dict[str, str]] = None,
    now_ts: Optional[float] = None,
) -> Tuple[bool, str]:
    """
    Verify HMAC signature, stored epoch nonce, and short rolling validity window.
    Returns (is_valid, reason_code).
    """
    expected_token = sign_qr_token(session_id, epoch, nonce, secret)
    expected_sig = expected_token.rsplit(":", 1)[-1]
    if not hmac.compare_digest(sig, expected_sig):
        return False, "INVALID_SIGNATURE"

    if stored_epochs is not None:
        expected_nonce = stored_epochs.get(str(epoch))
        if not expected_nonce or not hmac.compare_digest(nonce, expected_nonce):
            return False, "EXPIRED_QR"

    now = time.time() if now_ts is None else now_ts
    current_epoch = int(now // interval_seconds)
    grace = compute_grace_seconds(interval_seconds)

    if epoch > current_epoch:
        return False, "INVALID_EPOCH"
    if epoch == current_epoch:
        return True, "OK"
    if epoch == current_epoch - 1:
        elapsed_since_rotation = now - (current_epoch * interval_seconds)
        if elapsed_since_rotation <= grace:
            return True, "OK"
    return False, "EXPIRED_QR"
