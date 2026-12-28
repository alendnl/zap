"""Single outgoing mail seam for ZAP.

Supports three modes via MAIL_MODE:
- "off"  (default): refuses sending; callers return 503.
- "file": writes .html and .txt files into MAIL_DIR (refused on Google Cloud).
- "smtp": sends via smtplib with STARTTLS, 6 s timeout, and up to 2 tries.

Never logs recipient addresses, subjects containing secrets, codes, or passwords.
"""
from __future__ import annotations

import logging
import os
import smtplib
import uuid
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
from threading import Lock

from app.config import get_settings

logger = logging.getLogger(__name__)

SMTP_TIMEOUT_SECONDS = 6
SMTP_MAX_ATTEMPTS = 2
DAILY_MAIL_LIMIT = 400

_counter_lock = Lock()
_counter_day = ""
_counter_sent = 0


def reset_daily_mail_counter() -> None:
    """Reset the in-memory daily counter (used by tests)."""
    global _counter_day, _counter_sent
    with _counter_lock:
        _counter_day = ""
        _counter_sent = 0


def _reserve_daily_slot() -> bool:
    global _counter_day, _counter_sent
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with _counter_lock:
        if _counter_day != today:
            _counter_day = today
            _counter_sent = 0
        if _counter_sent >= DAILY_MAIL_LIMIT:
            return False
        _counter_sent += 1
        return True


def _is_cloud_run() -> bool:
    return bool(os.getenv("K_SERVICE") or os.getenv("CLOUD_RUN_JOB"))


def _write_mail_files(mail_dir: str, subject: str, text: str, html: str) -> None:
    out_dir = Path(mail_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    token = uuid.uuid4().hex[:8]
    stem = f"{stamp}-{token}"
    (out_dir / f"{stem}.txt").write_text(f"Subject: {subject}\n\n{text}", encoding="utf-8")
    (out_dir / f"{stem}.html").write_text(html, encoding="utf-8")


def _send_via_smtp(
    *,
    host: str,
    port: int,
    address: str,
    from_name: str,
    password: str,
    to: str,
    subject: str,
    text: str,
    html: str,
    max_attempts: int = SMTP_MAX_ATTEMPTS,
) -> None:
    msg = EmailMessage()
    msg["From"] = f"{from_name} <{address}>" if from_name else address
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")

    attempts = max(1, max_attempts)
    last_exc: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            with smtplib.SMTP(host, port, timeout=SMTP_TIMEOUT_SECONDS) as client:
                client.ehlo()
                client.starttls()
                client.ehlo()
                client.login(address, password)
                client.send_message(msg)
            return
        except Exception as exc:
            last_exc = exc
            logger.warning("SMTP send attempt %d/%d failed (%s)", attempt, attempts, type(exc).__name__)
    assert last_exc is not None
    raise last_exc


def send_mail(to: str, subject: str, text: str, html: str, *, max_attempts: int = SMTP_MAX_ATTEMPTS) -> bool:
    """Send one email using the configured MAIL_MODE. Returns True on success."""
    settings = get_settings()
    mode = (settings.MAIL_MODE or "off").strip().lower()

    if mode == "off":
        logger.info("Mail send skipped: MAIL_MODE is off")
        return False

    if mode == "file":
        if _is_cloud_run():
            logger.error("Refusing MAIL_MODE=file on Google Cloud")
            return False
        if not _reserve_daily_slot():
            logger.error("Daily mail limit reached (%d); skipping send", DAILY_MAIL_LIMIT)
            return False
        try:
            _write_mail_files(settings.MAIL_DIR or "tmp_mail", subject, text, html)
            return True
        except Exception as exc:
            logger.error("Failed to write mail file (%s)", type(exc).__name__)
            return False

    if mode == "smtp":
        if not settings.MAIL_ADDRESS or not settings.MAIL_PASSWORD:
            logger.error("SMTP mail settings are incomplete; skipping send")
            return False
        if not _reserve_daily_slot():
            logger.error("Daily mail limit reached (%d); skipping send", DAILY_MAIL_LIMIT)
            return False
        try:
            _send_via_smtp(
                host=settings.MAIL_HOST,
                port=int(settings.MAIL_PORT),
                address=settings.MAIL_ADDRESS,
                from_name=settings.MAIL_FROM_NAME,
                password=settings.MAIL_PASSWORD,
                to=to,
                subject=subject,
                text=text,
                html=html,
                max_attempts=max_attempts,
            )
            return True
        except Exception as exc:
            logger.error("SMTP mail delivery failed (%s)", type(exc).__name__)
            return False

    logger.error("Unsupported MAIL_MODE configured")
    return False
