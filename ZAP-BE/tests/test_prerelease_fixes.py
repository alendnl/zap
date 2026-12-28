"""Regression tests for pre-release audit fixes (Issue #23)."""
from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import patch

import mongomock
import pytest
from fastapi.testclient import TestClient

from app import mail
from app.auth.rate_limiter import (
    MAX_PER_IDENTIFIER,
    RESET_CODE_MAX_PER_ADDRESS,
    RESET_CONFIRM_MAX_PER_ADDRESS,
)
from app.auth.service import hash_password
from app.config import get_settings
from app.contests.models import CodingDelta, ContestSessionSyncRequest
from app.contests.service import ContestService
from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app
from app.submissions.service import SubmissionService
from tests.conftest import auth_headers, create_user_and_token


@pytest.fixture
def env_dbs():
    client = mongomock.MongoClient()
    prod_db = client["zap_platform_prod"]
    qa_db = client["zap_platform_lower"]
    ensure_indexes(prod_db)
    ensure_indexes(qa_db)
    set_test_database(prod_db, "production")
    set_test_database(qa_db, "qa")
    yield prod_db, qa_db, TestClient(app)
    clear_database_cache()


def test_admin_prefix_signup_and_qa_admin_cannot_access_prod_admin(env_dbs):
    prod_db, qa_db, client = env_dbs

    # Anyone signing up with admin@... must NOT gain admin privileges.
    res = client.post(
        "/api/v1/auth/signup",
        json={
            "name": "Sneaky Student",
            "studentId": "S-999",
            "collegeName": "Test College",
            "passingYear": 2027,
            "email": "admin@evil.example",
            "password": "StrongPassword123",
        },
    )
    assert res.status_code == 201
    token = res.json()["token"]
    assert client.get("/api/v1/admin/overview", headers=auth_headers(token)).status_code == 403
    me = client.get("/api/v1/auth/me", headers=auth_headers(token))
    assert me.status_code == 200
    assert me.json()["isAdmin"] is False

    # A QA-only admin must NOT gain admin access in production.
    _, qa_admin_tok = create_user_and_token(qa_db, email="qa-only@codezap.in", is_admin=True)
    create_user_and_token(prod_db, email="qa-only@codezap.in", is_admin=False)
    prod_user_doc, prod_tok = prod_db.users.find_one({"email": "qa-only@codezap.in"}), None
    from app.auth.service import AuthService

    prod_tok = AuthService(prod_db).create_session(prod_user_doc["id"])
    assert (
        client.get("/api/v1/admin/overview", headers=auth_headers(prod_tok)).status_code == 403
    )
    assert (
        client.get(
            "/api/v1/admin/overview",
            headers={**auth_headers(qa_admin_tok), "X-ZAP-ENV": "qa"},
        ).status_code
        == 200
    )


def test_classroom_nat_successful_logins_do_not_trigger_429(env_dbs):
    prod_db, _, client = env_dbs
    pw = "ValidPass123"
    create_user_and_token(prod_db, email="student1@college.edu", password=pw)

    # 65 successful logins from one shared NAT IP should all succeed.
    nat_headers = {"X-Forwarded-For": "203.0.113.10"}
    for _ in range(65):
        r = client.post(
            "/api/v1/auth/login",
            json={"email": "student1@college.edu", "password": pw},
            headers=nat_headers,
        )
        assert r.status_code == 200

    # Wrong passwords still lock out the identifier after MAX_PER_IDENTIFIER failures.
    for _ in range(MAX_PER_IDENTIFIER):
        r = client.post(
            "/api/v1/auth/login",
            json={"email": "student1@college.edu", "password": "WrongPassword"},
            headers=nat_headers,
        )
        assert r.status_code == 401
    blocked = client.post(
        "/api/v1/auth/login",
        json={"email": "student1@college.edu", "password": "WrongPassword"},
        headers=nat_headers,
    )
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers


def test_successful_login_clears_prior_identifier_failures(env_dbs):
    prod_db, _, client = env_dbs
    pw = "ValidPass123"
    create_user_and_token(prod_db, email="retry@college.edu", password=pw)
    headers = {"X-Forwarded-For": "203.0.113.20"}

    for _ in range(MAX_PER_IDENTIFIER - 1):
        assert (
            client.post(
                "/api/v1/auth/login",
                json={"email": "retry@college.edu", "password": "bad"},
                headers=headers,
            ).status_code
            == 401
        )
    # One success resets the identifier bucket.
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "retry@college.edu", "password": pw},
            headers=headers,
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "retry@college.edu", "password": "bad"},
            headers=headers,
        ).status_code
        == 401
    )


def test_cors_exposes_retry_after(env_dbs):
    _, _, client = env_dbs
    res = client.options(
        "/api/v1/auth/login",
        headers={
            "Origin": "https://codezap.in",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,authorization",
        },
    )
    assert res.status_code == 200
    res_get = client.get("/health", headers={"Origin": "https://codezap.in"})
    exposed = res_get.headers.get("access-control-expose-headers", "")
    assert "Retry-After" in exposed


def test_password_reset_endpoints_enforce_ip_rate_limits(env_dbs):
    _, _, client = env_dbs
    headers = {"X-Forwarded-For": "198.51.100.7"}

    for i in range(RESET_CODE_MAX_PER_ADDRESS):
        r = client.post(
            "/api/v1/auth/password/code",
            json={"email": f"u{i}@example.com"},
            headers=headers,
        )
        # Mail mode is off by default (503), still counted against IP limit.
        assert r.status_code == 503
    limited = client.post(
        "/api/v1/auth/password/code",
        json={"email": "extra@example.com"},
        headers=headers,
    )
    assert limited.status_code == 429
    assert "Retry-After" in limited.headers

    for i in range(RESET_CONFIRM_MAX_PER_ADDRESS):
        r = client.post(
            "/api/v1/auth/password/reset",
            json={"email": f"u{i}@example.com", "code": "123456", "newPassword": "NewPassword123"},
            headers=headers,
        )
        assert r.status_code == 400
    limited_reset = client.post(
        "/api/v1/auth/password/reset",
        json={"email": "extra@example.com", "code": "123456", "newPassword": "NewPassword123"},
        headers=headers,
    )
    assert limited_reset.status_code == 429
    assert "Retry-After" in limited_reset.headers


def test_legacy_user_without_id_field_can_login_and_call_me(env_dbs):
    prod_db, _, client = env_dbs
    prod_db.users.insert_one({
        "_id": "legacy-uid-1",
        "name": "Legacy Student",
        "studentId": "LEG-1",
        "collegeName": "Legacy College",
        "passingYear": 2026,
        "email": "legacy@example.com",
        "passwordHash": hash_password("LegacyPass123"),
        "createdAt": datetime.now(timezone.utc).isoformat(),
    })

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "legacy@example.com", "password": "LegacyPass123"},
    )
    assert login.status_code == 200
    tok = login.json()["token"]
    assert login.json()["student"]["id"] == "legacy-uid-1"

    me = client.get("/api/v1/auth/me", headers=auth_headers(tok))
    assert me.status_code == 200
    assert me.json()["student"]["id"] == "legacy-uid-1"


def test_duplicate_student_id_cannot_read_other_users_submission(env_dbs):
    prod_db, _, client = env_dbs
    user_a, _ = create_user_and_token(
        prod_db, email="a@college.edu", student_id="DUP-001", user_id="uid-a"
    )
    _, tok_b = create_user_and_token(
        prod_db, email="b@college.edu", student_id="DUP-001", user_id="uid-b"
    )
    prod_db.submissions.insert_one({
        "_id": "sub-dup-a",
        "id": "sub-dup-a",
        "userId": "DUP-001",
        "userEmail": "other@college.edu",
        "questionId": "two-sum",
        "language": "python",
        "mode": "SUBMIT",
        "sourceCode": "secret",
        "status": "COMPLETED",
        "verdict": "ACCEPTED",
        "createdAt": datetime.now(timezone.utc).isoformat(),
    })
    assert client.get("/api/v1/submissions/sub-dup-a", headers=auth_headers(tok_b)).status_code == 404
    assert user_a["studentId"] == "DUP-001"


def test_get_contest_checks_eligibility_and_hides_target_emails(env_dbs):
    prod_db, _, client = env_dbs
    _, admin_tok = create_user_and_token(prod_db, email="boss@codezap.in", is_admin=True)
    _, allowed_tok = create_user_and_token(
        prod_db, email="ok@alpha.edu", college_name="Alpha College"
    )
    _, wrong_college_tok = create_user_and_token(
        prod_db, email="ok@beta.edu", college_name="Beta College"
    )
    _, wrong_email_tok = create_user_and_token(
        prod_db, email="nope@alpha.edu", college_name="Alpha College"
    )

    prod_db.contests.insert_one({
        "_id": "c-priv",
        "id": "c-priv",
        "slug": "private-contest",
        "title": "Private",
        "description": "Private contest for tests",
        "status": "PUBLISHED",
        "durationMinutes": 60,
        "targetCollege": "Alpha College",
        "targetEmails": ["ok@alpha.edu", "peer@alpha.edu"],
        "mcqQuestionIds": [],
        "codingQuestionIds": [],
        "createdAt": datetime.now(timezone.utc).isoformat(),
    })

    # Ineligible students get 404.
    assert client.get("/api/v1/contests/private-contest", headers=auth_headers(wrong_college_tok)).status_code == 404
    assert client.get("/api/v1/contests/private-contest", headers=auth_headers(wrong_email_tok)).status_code == 404

    # Eligible student gets 200 without targetEmails leaked.
    detail = client.get("/api/v1/contests/private-contest", headers=auth_headers(allowed_tok))
    assert detail.status_code == 200
    assert detail.json()["targetEmails"] == []

    listed = client.get("/api/v1/contests", headers=auth_headers(allowed_tok))
    assert listed.status_code == 200
    assert listed.json()[0]["targetEmails"] == []

    # Admin still sees targetEmails.
    admin_detail = client.get("/api/v1/contests/private-contest", headers=auth_headers(admin_tok))
    assert admin_detail.status_code == 200
    assert len(admin_detail.json()["targetEmails"]) == 2


def test_submissions_lookup_uses_primary_id_without_or(env_dbs):
    prod_db, _, _ = env_dbs
    prod_db.submissions.insert_one({
        "_id": "sub-direct-1",
        "id": "sub-direct-1",
        "userId": "u1",
        "questionId": "q1",
        "language": "python",
        "mode": "SUBMIT",
        "sourceCode": "print(1)",
        "status": "QUEUED",
        "createdAt": datetime.now(timezone.utc).isoformat(),
    })
    seen_filters = []
    real_find_one = prod_db.submissions.find_one

    def spy_find_one(filt, *args, **kwargs):
        seen_filters.append(filt)
        return real_find_one(filt, *args, **kwargs)

    prod_db.submissions.find_one = spy_find_one
    sub = SubmissionService(prod_db).get_submission("sub-direct-1", include_hidden=True)
    assert sub is not None
    assert seen_filters[0] == {"_id": "sub-direct-1"}
    assert "$or" not in seen_filters[0]


def test_sync_coding_deltas_never_downgrade_accepted_status(env_dbs):
    prod_db, _, _ = env_dbs
    prod_db.contests.insert_one({
        "_id": "c-rank",
        "id": "c-rank",
        "slug": "rank-contest",
        "title": "Rank",
        "description": "Rank contest for tests",
        "status": "PUBLISHED",
        "durationMinutes": 60,
        "mcqQuestionIds": [],
        "codingQuestionIds": ["q1"],
        "createdAt": datetime.now(timezone.utc).isoformat(),
    })
    prod_db.contest_submissions.insert_one({
        "_id": "cs-rank",
        "id": "cs-rank",
        "contestId": "c-rank",
        "studentId": "u1",
        "studentEmail": "u1@example.com",
        "studentName": "U1",
        "status": "IN_PROGRESS",
        "startedAt": datetime.now(timezone.utc).isoformat(),
        "codingState": {
            "q1": {"code": {"python": "ok"}, "lastLanguage": "python", "status": "ACCEPTED"}
        },
        "mcqAnswers": {},
        "reviewedQuestionIds": [],
        "proctoring": {"tabSwitchCount": 0, "copyPasteAttempts": 0, "fullscreenExitCount": 0, "violationsLog": []},
        "timeSpentSeconds": 10,
    })

    svc = ContestService(prod_db)
    svc.sync_contest_session(
        "c-rank",
        ContestSessionSyncRequest(
            studentId="u1",
            studentEmail="u1@example.com",
            isDelta=True,
            codingDeltas=[
                CodingDelta(questionId="q1", language="java", code="draft", status="ATTEMPTED")
            ],
        ),
    )
    doc = prod_db.contest_submissions.find_one({"_id": "cs-rank"})
    assert doc["codingState"]["q1"]["status"] == "ACCEPTED"
    assert doc["codingState"]["q1"]["code"]["java"] == "draft"


def test_mail_smtp_timeout_and_max_attempts():
    assert mail.SMTP_TIMEOUT_SECONDS == 6
    settings = get_settings()
    with (
        patch.object(settings, "MAIL_MODE", "smtp"),
        patch.object(settings, "MAIL_ADDRESS", "sender@example.com"),
        patch.object(settings, "MAIL_PASSWORD", "secret"),
        patch.object(settings, "MAIL_HOST", "smtp.example.com"),
        patch.object(settings, "MAIL_PORT", 587),
        patch("app.mail.smtplib.SMTP", side_effect=OSError("timeout")) as mock_smtp,
    ):
        assert mail.send_mail("to@example.com", "subj", "txt", "<p>hi</p>", max_attempts=1) is False
        assert mock_smtp.call_count == 1
