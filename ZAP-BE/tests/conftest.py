import os
import uuid
from datetime import datetime, timezone

# Tests never reach a real database. "localhost" means a database in memory, and this must be
# set before the app is imported: .env in the repository root has the address of the live one.
os.environ["MONGODB_URI"] = "mongodb://localhost:27017"

import pytest
from app.config import Settings

Settings.model_config["env_file"] = None

from app.admin.overview import clear_admin_caches
from app.admin.service import clear_admin_check_cache
from app.auth.access import clear_session_cache
from app.auth.rate_limiter import (
    login_rate_limiter,
    reset_code_rate_limiter,
    reset_confirm_rate_limiter,
)
from app.auth.service import AuthService, hash_password
from app.compiler.rate_limiter import compiler_rate_limiter
from app.contests.papers import clear_contest_paper_cache
from app.mail import reset_daily_mail_counter
from app.mcq.service import clear_mcq_counts_cache
from app.questions.service import clear_question_cache
from app.submissions.rate_limiter import get_submission_rate_limiter


@pytest.fixture(autouse=True)
def reset_rate_limiter():
    get_submission_rate_limiter().reset()
    compiler_rate_limiter.reset()
    login_rate_limiter.reset()
    reset_code_rate_limiter.reset()
    reset_confirm_rate_limiter.reset()
    clear_session_cache()
    clear_question_cache()
    clear_contest_paper_cache()
    clear_admin_caches()
    clear_admin_check_cache()
    clear_mcq_counts_cache()
    reset_daily_mail_counter()
    yield
    get_submission_rate_limiter().reset()
    compiler_rate_limiter.reset()
    login_rate_limiter.reset()
    reset_code_rate_limiter.reset()
    reset_confirm_rate_limiter.reset()
    clear_session_cache()
    clear_question_cache()
    clear_contest_paper_cache()
    clear_admin_caches()
    clear_admin_check_cache()
    clear_mcq_counts_cache()
    reset_daily_mail_counter()


def create_user_and_token(
    db,
    *,
    email: str,
    name: str = "Test Student",
    student_id: str | None = None,
    college_name: str = "Test University",
    password: str = "StrongPass123",
    is_admin: bool = False,
    user_id: str | None = None,
) -> tuple[dict, str]:
    """Shared test helper: inserts a real user + session into `db` and returns (user_doc, token)."""
    uid = user_id or str(uuid.uuid4())
    email_clean = email.strip().lower()
    sid = student_id or f"SID-{uid[:8]}"
    user_doc = {
        "_id": uid,
        "id": uid,
        "name": name,
        "studentId": sid,
        "collegeName": college_name,
        "passingYear": 2027,
        "email": email_clean,
        "passwordHash": hash_password(password),
        "faceEnrolled": False,
        "faceSignature": None,
        "faceEnrolledAt": None,
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    db.users.insert_one(user_doc)
    if is_admin:
        db.admin.insert_one({"email": email_clean})
    token = AuthService(db).create_session(uid)
    return user_doc, token


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def auth_client(
    app,
    db,
    *,
    email: str = "tester@example.com",
    name: str = "Test User",
    student_id: str | None = None,
    college_name: str = "Test University",
    is_admin: bool = False,
    user_id: str | None = None,
):
    """Returns a (TestClient, user_doc, token) whose requests carry a real session Bearer header."""
    from fastapi.testclient import TestClient

    user_doc, token = create_user_and_token(
        db,
        email=email,
        name=name,
        student_id=student_id,
        college_name=college_name,
        is_admin=is_admin,
        user_id=user_id,
    )
    return TestClient(app, headers=auth_headers(token)), user_doc, token
