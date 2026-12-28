"""Tests for Task 9: 6-digit email password reset, mail helper, anti-enumeration, and races."""
from __future__ import annotations

import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

import mongomock
import pytest
from fastapi.testclient import TestClient

from app import mail
from app.auth import password_reset
from app.auth.service import hash_password
from app.config import get_settings
from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app
from tests.conftest import auth_headers, create_user_and_token


def _extract_code_from_dir(mail_dir: Path) -> str:
    txt_files = sorted(mail_dir.glob("*.txt"), key=lambda p: p.stat().st_mtime_ns)
    assert txt_files, f"No mail written in {mail_dir}"
    content = txt_files[-1].read_text(encoding="utf-8")
    match = re.search(r"\b(\d{6})\b", content)
    assert match, f"No 6-digit code found in mail:\n{content}"
    return match.group(1)


@pytest.fixture
def reset_env(tmp_path, monkeypatch):
    mail_dir = tmp_path / "mails"
    monkeypatch.setenv("MAIL_MODE", "file")
    monkeypatch.setenv("MAIL_DIR", str(mail_dir))
    monkeypatch.setenv("MAIL_ADDRESS", "noreply@example.com")
    monkeypatch.setenv("MAIL_PASSWORD", "fake-app-password")
    get_settings.cache_clear()
    mail.reset_daily_mail_counter()

    db = mongomock.MongoClient()["test_pw_reset"]
    ensure_indexes(db)
    set_test_database(db, "production")
    client = TestClient(app)

    # Speed up anti-enumeration delay in unit tests only.
    monkeypatch.setattr(password_reset, "_UNKNOWN_EMAIL_DELAY_RANGE", (0.01, 0.02))

    try:
        yield db, client, mail_dir
    finally:
        set_test_database(None, "production")
        clear_database_cache()
        get_settings.cache_clear()
        mail.reset_daily_mail_counter()


def test_password_reset_ttl_index_created(reset_env):
    db, _, _ = reset_env
    indexes = db.password_resets.index_information()
    assert any(
        idx.get("key") == [("expiresAt", 1)] and idx.get("expireAfterSeconds") == 0
        for idx in indexes.values()
    )


def test_mail_off_returns_503(reset_env, monkeypatch):
    _, client, _ = reset_env
    monkeypatch.setenv("MAIL_MODE", "off")
    get_settings.cache_clear()

    res = client.post("/api/v1/auth/password/code", json={"email": "anyone@example.com"})
    assert res.status_code == 503
    assert res.json()["detail"] == "Password reset is not available right now. Please ask your teacher."


def test_known_and_unknown_email_behave_identically(reset_env):
    db, client, mail_dir = reset_env
    create_user_and_token(db, email="known@example.com", name="Known User")

    r_known = client.post("/api/v1/auth/password/code", json={"email": "known@example.com"})
    r_unknown = client.post("/api/v1/auth/password/code", json={"email": "unknown@example.com"})
    assert r_known.status_code == r_unknown.status_code == 200
    assert r_known.json() == r_unknown.json() == {"validSeconds": 300, "resendSeconds": 60}

    # Only known email actually sends a mail file.
    assert len(list(mail_dir.glob("*.txt"))) == 1

    # Both enforce the 60-second cooldown identically.
    cd_known = client.post("/api/v1/auth/password/code", json={"email": "known@example.com"})
    cd_unknown = client.post("/api/v1/auth/password/code", json={"email": "unknown@example.com"})
    assert cd_known.status_code == cd_unknown.status_code == 429
    assert "Retry-After" in cd_known.headers and "Retry-After" in cd_unknown.headers

    # Wrong code produces the same response shape and triesLeft.
    w_known = client.post("/api/v1/auth/password/reset", json={"email": "known@example.com", "code": "999999", "newPassword": "NewPassword123"})
    w_unknown = client.post("/api/v1/auth/password/reset", json={"email": "unknown@example.com", "code": "999999", "newPassword": "NewPassword123"})
    assert w_known.status_code == w_unknown.status_code == 400
    assert w_known.json() == w_unknown.json() == {"detail": "Wrong code. 2 tries left.", "triesLeft": 2}


def test_full_reset_flow_leading_zero_spaces_case_and_session_wipe(reset_env, monkeypatch, caplog):
    db, client, mail_dir = reset_env
    _, old_token = create_user_and_token(
        db,
        email="alice@example.com",
        name="<b>Alice</b> Smith",
        password="OldPassword123",
    )
    # Warm the 60-second in-memory session cache.
    me_before = client.get("/api/v1/auth/me", headers=auth_headers(old_token))
    assert me_before.status_code == 200

    # Force a code with a leading zero.
    monkeypatch.setattr(password_reset.secrets, "randbelow", lambda _: 42)
    caplog.set_level(logging.DEBUG)

    req_res = client.post("/api/v1/auth/password/code", json={"email": "  ALICE@Example.COM  "})
    assert req_res.status_code == 200

    # Template escapes HTML and has no external links/images/scripts.
    html_files = sorted(mail_dir.glob("*.html"))
    assert html_files
    html_body = html_files[-1].read_text(encoding="utf-8")
    assert "&lt;b&gt;Alice&lt;/b&gt;" in html_body
    assert "<b>Alice</b>" not in html_body
    assert "<script" not in html_body.lower()
    assert "<img" not in html_body.lower()
    assert "http://" not in html_body.lower() and "https://" not in html_body.lower()
    assert "000042" in html_body

    # Too short password returns 422 and does NOT consume a try.
    short_res = client.post("/api/v1/auth/password/reset", json={
        "email": "alice@example.com",
        "code": "111111",
        "newPassword": "short",
    })
    assert short_res.status_code == 422
    assert db.password_resets.find_one({"_id": "alice@example.com"})["tries"] == 0

    # Reset with spaces inside the leading-zero code and uppercase email.
    ok_res = client.post("/api/v1/auth/password/reset", json={
        "email": " ALICE@example.com ",
        "code": "000 042",
        "newPassword": "NewPassword999",
    })
    assert ok_res.status_code == 204

    # Using the same code a second time fails.
    reuse_res = client.post("/api/v1/auth/password/reset", json={
        "email": "alice@example.com",
        "code": "000042",
        "newPassword": "AnotherPassword123",
    })
    assert reuse_res.status_code == 400
    assert reuse_res.json()["triesLeft"] == 0

    # Old password fails, new password works, old session token is immediately 401.
    assert client.post("/api/v1/auth/login", json={"email": "alice@example.com", "password": "OldPassword123"}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": "alice@example.com", "password": "NewPassword999"}).status_code == 200
    assert client.get("/api/v1/auth/me", headers=auth_headers(old_token)).status_code == 401

    # Confirmation email was written.
    assert len(list(mail_dir.glob("*.txt"))) == 2

    # Logs must never contain the code, email, or passwords.
    combined_logs = "\n".join(rec.getMessage() for rec in caplog.records)
    for secret_val in ("000042", "alice@example.com", "OldPassword123", "NewPassword999"):
        assert secret_val.lower() not in combined_logs.lower()


def test_wrong_three_times_right_on_third_expired_and_replaced_code(reset_env):
    db, client, mail_dir = reset_env
    create_user_and_token(db, email="bob@example.com", name="Bob", password="OldPassword123")

    # 1) Wrong 3 times kills the code even if the right code is sent on try 4.
    assert client.post("/api/v1/auth/password/code", json={"email": "bob@example.com"}).status_code == 200
    code1 = _extract_code_from_dir(mail_dir)
    wrong = "999999" if code1 != "999999" else "888888"

    r1 = client.post("/api/v1/auth/password/reset", json={"email": "bob@example.com", "code": wrong, "newPassword": "NewPassword123"})
    assert r1.status_code == 400 and r1.json() == {"detail": "Wrong code. 2 tries left.", "triesLeft": 2}
    r2 = client.post("/api/v1/auth/password/reset", json={"email": "bob@example.com", "code": wrong, "newPassword": "NewPassword123"})
    assert r2.status_code == 400 and r2.json() == {"detail": "Wrong code. 1 try left.", "triesLeft": 1}
    r3 = client.post("/api/v1/auth/password/reset", json={"email": "bob@example.com", "code": wrong, "newPassword": "NewPassword123"})
    assert r3.status_code == 400 and r3.json()["triesLeft"] == 0
    assert "does not work any more" in r3.json()["detail"]

    r4 = client.post("/api/v1/auth/password/reset", json={"email": "bob@example.com", "code": code1, "newPassword": "NewPassword123"})
    assert r4.status_code == 400 and r4.json()["triesLeft"] == 0

    # 2) Age record > 60s so a new code replaces the old one and resets tries.
    past_created = datetime.now(timezone.utc) - timedelta(seconds=61)
    db.password_resets.update_one({"_id": "bob@example.com"}, {"$set": {"createdAt": past_created}})
    assert client.post("/api/v1/auth/password/code", json={"email": "bob@example.com"}).status_code == 200
    code2 = _extract_code_from_dir(mail_dir)
    wrong2 = "777777" if code2 != "777777" else "666666"

    # Old code fails; right code on 3rd try succeeds.
    assert client.post("/api/v1/auth/password/reset", json={"email": "bob@example.com", "code": code1, "newPassword": "NewPassword123"}).json()["triesLeft"] == 2
    assert client.post("/api/v1/auth/password/reset", json={"email": "bob@example.com", "code": wrong2, "newPassword": "NewPassword123"}).json()["triesLeft"] == 1
    assert client.post("/api/v1/auth/password/reset", json={"email": "bob@example.com", "code": code2, "newPassword": "NewPassword456"}).status_code == 204

    # 3) Expired (> 5 min) code fails.
    assert client.post("/api/v1/auth/password/code", json={"email": "bob@example.com"}).status_code == 200
    code3 = _extract_code_from_dir(mail_dir)
    db.password_resets.update_one(
        {"_id": "bob@example.com"},
        {"$set": {"expiresAt": datetime.now(timezone.utc) - timedelta(seconds=1)}},
    )
    exp_res = client.post("/api/v1/auth/password/reset", json={"email": "bob@example.com", "code": code3, "newPassword": "NewPassword789"})
    assert exp_res.status_code == 400 and exp_res.json()["triesLeft"] == 0


def test_mail_modes_file_cloud_guard_smtp_retries_send_failure_and_daily_cap(reset_env, monkeypatch):
    db, client, _ = reset_env
    create_user_and_token(db, email="carol@example.com", name="Carol")

    # file mode refused on Cloud Run.
    monkeypatch.setenv("K_SERVICE", "zap-api")
    assert mail.send_mail("carol@example.com", "Subj", "txt", "<p>html</p>") is False
    monkeypatch.delenv("K_SERVICE")

    # Daily 400 cap.
    mail.reset_daily_mail_counter()
    for _ in range(400):
        assert mail.send_mail("carol@example.com", "Subj", "txt", "<p>html</p>") is True
    assert mail.send_mail("carol@example.com", "Subj", "txt", "<p>html</p>") is False
    mail.reset_daily_mail_counter()

    # smtp mode uses STARTTLS, timeout=10, and retries twice on transient failure.
    monkeypatch.setenv("MAIL_MODE", "smtp")
    get_settings.cache_clear()
    fake_smtp = MagicMock()
    smtp_ctx = MagicMock()
    smtp_ctx.__enter__.return_value = fake_smtp
    smtp_ctx.__exit__.return_value = False
    with patch("app.mail.smtplib.SMTP", return_value=smtp_ctx) as mock_smtp:
        assert mail.send_mail("carol@example.com", "Subj", "txt", "<p>html</p>") is True
        mock_smtp.assert_called_once_with("smtp.gmail.com", 587, timeout=10)
        fake_smtp.starttls.assert_called_once()
        fake_smtp.login.assert_called_once()
        fake_smtp.send_message.assert_called_once()

    # Failing send deletes reset doc so student can retry immediately, and still returns 200.
    with patch("app.mail.smtplib.SMTP", side_effect=OSError("smtp down")) as fail_smtp:
        res = client.post("/api/v1/auth/password/code", json={"email": "carol@example.com"})
        assert res.status_code == 200
        assert fail_smtp.call_count == 2
        assert db.password_resets.find_one({"_id": "carol@example.com"}) is None


def test_real_mongo_password_reset_races(tmp_path, monkeypatch):
    uri = os.environ.get("ZAP_TEST_MONGODB_URI")
    if not uri:
        pytest.skip("ZAP_TEST_MONGODB_URI is not set")

    from pymongo import MongoClient

    mc = MongoClient(uri, serverSelectionTimeoutMS=5000)
    db_name = f"zap_race_reset_{os.getpid()}"
    db = mc[db_name]
    mc.drop_database(db_name)
    ensure_indexes(db)
    set_test_database(db, "production")

    mail_dir = tmp_path / "race_mails"
    monkeypatch.setenv("MAIL_MODE", "file")
    monkeypatch.setenv("MAIL_DIR", str(mail_dir))
    get_settings.cache_clear()
    mail.reset_daily_mail_counter()

    try:
        create_user_and_token(db, email="race@example.com", name="Race User", password="OldPassword123")
        # 1) Two concurrent requests for a code -> exactly one 200 and one 429.
        def req_code(_):
            return TestClient(app).post("/api/v1/auth/password/code", json={"email": "race@example.com"}).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = sorted(pool.map(req_code, range(2)))
        assert statuses == [200, 429]

        # 2) 20 concurrent wrong guesses -> tries ends strictly at 3.
        code = _extract_code_from_dir(mail_dir)
        wrong = "999999" if code != "999999" else "888888"

        def guess(_):
            return TestClient(app).post("/api/v1/auth/password/reset", json={"email": "race@example.com", "code": wrong, "newPassword": "NewPassword123"}).status_code

        with ThreadPoolExecutor(max_workers=20) as pool:
            guess_statuses = list(pool.map(guess, range(20)))
        assert all(s == 400 for s in guess_statuses)
        assert db.password_resets.find_one({"_id": "race@example.com"})["tries"] == 3

        # 3) Two concurrent right-code resets -> exactly one 204 and one 400.
        db.password_resets.update_one(
            {"_id": "race@example.com"},
            {"$set": {"codeHash": hash_password("123456"), "tries": 0, "expiresAt": datetime.now(timezone.utc) + timedelta(minutes=5)}},
        )

        def submit_right(_):
            return TestClient(app).post("/api/v1/auth/password/reset", json={"email": "race@example.com", "code": "123456", "newPassword": "FinalPassword123"}).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            right_statuses = sorted(pool.map(submit_right, range(2)))
        assert right_statuses == [204, 400]
    finally:
        set_test_database(None, "production")
        clear_database_cache()
        mc.drop_database(db_name)
        mc.close()
        get_settings.cache_clear()
        mail.reset_daily_mail_counter()
