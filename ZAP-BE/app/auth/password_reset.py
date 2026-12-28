"""Password reset via 6-digit email code (atomic tries, anti-enumeration, session wipe)."""
from __future__ import annotations

import html
import logging
import math
import random
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.auth.access import _as_utc, evict_user_sessions
from app.auth.models import PasswordCodeResponse
from app.auth.service import _MEMORY_SESSIONS, hash_password, verify_password
from app.config import get_settings
from app.mail import send_mail

logger = logging.getLogger(__name__)

CODE_VALID_SECONDS = 300
RESEND_WAIT_SECONDS = 60
MAX_CODE_TRIES = 3
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 100

MAIL_OFF_MESSAGE = "Password reset is not available right now. Please ask your teacher."
CODE_DEAD_MESSAGE = "This code does not work any more. Please ask for a new one."

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_TEMPLATES_DIR = Path(__file__).resolve().parent.parent / "mail_templates"
_UNKNOWN_EMAIL_DELAY_RANGE = (0.18, 0.32)


class MailDisabledError(RuntimeError):
    """Raised when MAIL_MODE is off."""


class ResendWaitError(RuntimeError):
    """Raised when a student asks for a new code before the 60 s cooldown ends."""

    def __init__(self, wait_seconds: int):
        super().__init__(f"Please wait {wait_seconds} seconds.")
        self.wait_seconds = wait_seconds


class ResetValidationError(ValueError):
    """Raised for invalid email, code format, or password length (costs no try)."""


class ResetCodeError(RuntimeError):
    """Raised for wrong, expired, exhausted, or already-used reset codes."""

    def __init__(self, message: str, tries_left: int = 0):
        super().__init__(message)
        self.tries_left = tries_left


def _normalize_email(raw_email: str) -> str:
    email = (raw_email or "").strip().lower()
    if not _EMAIL_RE.match(email):
        raise ResetValidationError("Please enter a valid email address.")
    return email


def _normalize_code(raw_code: str) -> str:
    code = "".join((raw_code or "").split())
    if len(code) != 6 or not code.isascii() or not code.isdigit():
        raise ResetValidationError("Please enter the 6-digit code.")
    return code


def _first_name(full_name: str) -> str:
    cleaned = (full_name or "").strip()
    if not cleaned:
        return "there"
    return cleaned.split()[0]


def _render_template(stem: str, *, first_name: str, code: str = "") -> tuple[str, str]:
    txt_tpl = (_TEMPLATES_DIR / f"{stem}.txt").read_text(encoding="utf-8")
    html_tpl = (_TEMPLATES_DIR / f"{stem}.html").read_text(encoding="utf-8")
    text = txt_tpl.format(first_name=first_name, code=code)
    body_html = html_tpl.format(first_name=html.escape(first_name), code=html.escape(code))
    return text, body_html


def _compute_wait_seconds(resets_coll: Any, email: str, now: datetime) -> int:
    doc = resets_coll.find_one({"_id": email}, {"_id": 0, "createdAt": 1})
    created_at = _as_utc(doc.get("createdAt")) if doc else None
    if created_at is None:
        return RESEND_WAIT_SECONDS
    elapsed = (now - created_at).total_seconds()
    return max(1, min(RESEND_WAIT_SECONDS, math.ceil(RESEND_WAIT_SECONDS - elapsed)))


def request_reset_code(db: Any, raw_email: str) -> PasswordCodeResponse:
    settings = get_settings()
    if (settings.MAIL_MODE or "off").strip().lower() == "off":
        raise MailDisabledError(MAIL_OFF_MESSAGE)

    email = _normalize_email(raw_email)
    if db is None or not hasattr(db, "password_resets") or not hasattr(db, "users"):
        raise RuntimeError("Password reset storage is unavailable right now.")

    code = f"{secrets.randbelow(1_000_000):06d}"
    code_hash = hash_password(code)
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(seconds=RESEND_WAIT_SECONDS)
    expires_at = now + timedelta(seconds=CODE_VALID_SECONDS)

    resets_coll = db.password_resets
    # One conditional replace for expired cooldowns; insert for new rows (unique _id handles races).
    upd = resets_coll.update_one(
        {"_id": email, "createdAt": {"$lte": cutoff}},
        {
            "$set": {
                "codeHash": code_hash,
                "tries": 0,
                "createdAt": now,
                "expiresAt": expires_at,
            }
        },
    )
    if upd.matched_count == 0:
        try:
            resets_coll.insert_one({
                "_id": email,
                "codeHash": code_hash,
                "tries": 0,
                "createdAt": now,
                "expiresAt": expires_at,
            })
        except DuplicateKeyError:
            wait_seconds = _compute_wait_seconds(resets_coll, email, now)
            raise ResendWaitError(wait_seconds)

    user_doc: Optional[dict] = db.users.find_one({"email": email}, {"_id": 1, "name": 1})
    if user_doc is not None:
        first = _first_name(str(user_doc.get("name") or ""))
        text, body_html = _render_template("reset_code", first_name=first, code=code)
        # Send synchronously before replying so Cloud Run does not throttle CPU mid-send.
        sent = send_mail(email, "Your ZAP password reset code", text, body_html)
        if not sent:
            resets_coll.delete_one({"_id": email, "codeHash": code_hash})
            logger.error("Password reset mail failed to send; cleared reset record")
    else:
        # Match approximate mail send timing so unknown emails look identical.
        lo, hi = _UNKNOWN_EMAIL_DELAY_RANGE
        time.sleep(random.uniform(lo, hi))

    return PasswordCodeResponse(validSeconds=CODE_VALID_SECONDS, resendSeconds=RESEND_WAIT_SECONDS)


def _wipe_user_sessions(db: Any, user_id: str) -> None:
    if hasattr(db, "sessions"):
        db.sessions.delete_many({"userId": user_id})
    stale_keys = [k for k, v in _MEMORY_SESSIONS.items() if str(v.get("userId") or "") == user_id]
    for key in stale_keys:
        _MEMORY_SESSIONS.pop(key, None)
    evict_user_sessions(user_id)


def reset_password_with_code(db: Any, raw_email: str, raw_code: str, new_password: str) -> None:
    # Step 1: validate inputs before touching tries.
    email = _normalize_email(raw_email)
    code = _normalize_code(raw_code)
    if len(new_password) < MIN_PASSWORD_LENGTH or len(new_password) > MAX_PASSWORD_LENGTH:
        raise ResetValidationError(
            f"Password must be between {MIN_PASSWORD_LENGTH} and {MAX_PASSWORD_LENGTH} characters."
        )

    if db is None or not hasattr(db, "password_resets") or not hasattr(db, "users"):
        raise RuntimeError("Password reset storage is unavailable right now.")

    now = datetime.now(timezone.utc)
    resets_coll = db.password_resets

    # Step 2: atomically increment tries BEFORE comparing hash so concurrent guesses get <= 3 tries.
    doc = resets_coll.find_one_and_update(
        {
            "_id": email,
            "tries": {"$lt": MAX_CODE_TRIES},
            "expiresAt": {"$gt": now},
        },
        {"$inc": {"tries": 1}},
        projection={"_id": 1, "codeHash": 1, "tries": 1, "expiresAt": 1},
        return_document=ReturnDocument.AFTER,
    )
    if not doc:
        raise ResetCodeError(CODE_DEAD_MESSAGE, tries_left=0)

    expires_at = _as_utc(doc.get("expiresAt"))
    if expires_at is None or now >= expires_at:
        raise ResetCodeError(CODE_DEAD_MESSAGE, tries_left=0)

    # Step 3: compare hash.
    if not verify_password(code, str(doc.get("codeHash") or "")):
        tries_left = max(0, MAX_CODE_TRIES - int(doc.get("tries") or 0))
        if tries_left == 0:
            raise ResetCodeError(CODE_DEAD_MESSAGE, tries_left=0)
        word = "try" if tries_left == 1 else "tries"
        raise ResetCodeError(f"Wrong code. {tries_left} {word} left.", tries_left=tries_left)

    # Step 4: consume code once by matching codeHash.
    del_res = resets_coll.delete_one({"_id": email, "codeHash": doc["codeHash"]})
    if del_res.deleted_count == 0:
        raise ResetCodeError(CODE_DEAD_MESSAGE, tries_left=0)

    # Step 5: save new password hash and revoke all existing sessions.
    user_doc: Optional[dict] = db.users.find_one({"email": email}, {"_id": 1, "id": 1, "name": 1})
    if user_doc is None:
        raise ResetCodeError(CODE_DEAD_MESSAGE, tries_left=0)

    user_id = str(user_doc.get("id") or user_doc.get("_id") or "")
    try:
        db.users.update_one(
            {"_id": user_doc["_id"]},
            {"$set": {"passwordHash": hash_password(new_password)}},
        )
        _wipe_user_sessions(db, user_id)
    except Exception as exc:
        logger.error("Failed to save new password during reset (%s)", type(exc).__name__)
        raise RuntimeError("Could not update your password right now. Please ask for a new code.")

    # Step 6: best-effort confirmation email.
    try:
        first = _first_name(str(user_doc.get("name") or ""))
        text, body_html = _render_template("password_changed", first_name=first)
        if not send_mail(email, "Your ZAP password was changed", text, body_html, max_attempts=1):
            logger.warning("Password changed confirmation mail was not sent")
    except Exception as exc:
        logger.warning("Password changed confirmation mail failed (%s)", type(exc).__name__)
