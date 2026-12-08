from __future__ import annotations

import hashlib
import hmac
import math
import secrets
import time
from datetime import datetime, timezone
from typing import Optional, Tuple


TOKEN_PREFIX = "ZAPQR1"
CHALLENGE_PREFIX = "ZAPCH1"
DEFAULT_FACE_DISTANCE_THRESHOLD = 0.42
DEFAULT_FACE_COSINE_THRESHOLD = 0.90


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


def _email_digest(email: str) -> str:
    return hashlib.sha256(email.strip().lower().encode("utf-8")).hexdigest()[:12]


def sign_challenge_token(
    challenge_id: str,
    session_id: str,
    email: str,
    qr_epoch: int,
    secret: str,
) -> str:
    """Create a Step-1-verified challenge token for Step-2 Face Recognition."""
    ed = _email_digest(email)
    message = f"{challenge_id}:{session_id}:{ed}:{qr_epoch}".encode("utf-8")
    sig = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()[:24]
    return f"{CHALLENGE_PREFIX}:{challenge_id}:{session_id}:{ed}:{qr_epoch}:{sig}"


def parse_and_verify_challenge_token(
    token: str,
    expected_email: str,
    secret: str,
) -> Optional[Tuple[str, str, int]]:
    """Verify Step-1 challenge token signature & email binding. Returns (challenge_id, session_id, qr_epoch)."""
    parts = token.strip().split(":")
    if len(parts) != 6 or parts[0] != CHALLENGE_PREFIX:
        return None
    _, challenge_id, session_id, ed, epoch_str, sig = parts
    if not challenge_id or not session_id or not sig:
        return None
    try:
        qr_epoch = int(epoch_str)
    except ValueError:
        return None
    if not hmac.compare_digest(ed, _email_digest(expected_email)):
        return None
    expected_token = sign_challenge_token(challenge_id, session_id, expected_email, qr_epoch, secret)
    expected_sig = expected_token.rsplit(":", 1)[-1]
    if not hmac.compare_digest(sig, expected_sig):
        return None
    return challenge_id, session_id, qr_epoch


def compare_face_signatures(
    stored: list[float],
    live: list[float],
    threshold: float = DEFAULT_FACE_DISTANCE_THRESHOLD,
    cosine_threshold: float = DEFAULT_FACE_COSINE_THRESHOLD,
) -> Tuple[bool, float, float]:
    """
    Compare two 128-D face descriptors using both Euclidean distance and cosine similarity.
    Returns (is_match, distance, confidence_percent).
    """
    if not stored or not live or len(stored) != len(live):
        return False, 999.0, 0.0
    if not all(isinstance(v, (int, float)) and math.isfinite(float(v)) for v in live):
        return False, 999.0, 0.0
    stored_norm = math.sqrt(sum(float(v) * float(v) for v in stored))
    live_norm = math.sqrt(sum(float(v) * float(v) for v in live))
    if stored_norm < 0.1 or live_norm < 0.1:
        return False, 999.0, 0.0

    dist = math.sqrt(sum((float(a) - float(b)) ** 2 for a, b in zip(stored, live)))
    dot = sum(float(a) * float(b) for a, b in zip(stored, live))
    cosine_sim = dot / (stored_norm * live_norm)
    confidence = round(max(0.0, min(100.0, (1.0 - (dist / 1.0)) * 100.0)), 1)
    is_match = dist <= threshold and cosine_sim >= cosine_threshold
    return is_match, round(dist, 4), confidence
