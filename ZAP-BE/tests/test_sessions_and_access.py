import hashlib
import secrets
from datetime import datetime, timedelta, timezone

import mongomock
import pytest
from fastapi.testclient import TestClient
from pymongo.errors import DuplicateKeyError

from app.auth.access import clear_session_cache
from app.auth.service import AuthService, hash_token
from app.db.mongodb import ensure_indexes, set_test_database
from app.main import app
from tests.conftest import auth_headers, create_user_and_token


@pytest.fixture
def mock_db():
    client = mongomock.MongoClient()
    db = client["test_zap_sessions"]
    ensure_indexes(db)
    set_test_database(db)
    yield db
    set_test_database(None)
    clear_session_cache()


client = TestClient(app)


def _legacy_hash(password: str) -> str:
    salt = secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 100000).hex()
    return f"{salt}:{key}"


def test_session_lifecycle_and_cache(mock_db):
    user, token = create_user_and_token(mock_db, email="alice@example.com", name="Alice")

    # Session is stored hashed, never raw.
    raw_in_db = mock_db.sessions.find_one({"_id": token})
    assert raw_in_db is None
    hashed_doc = mock_db.sessions.find_one({"_id": hash_token(token)})
    assert hashed_doc is not None
    assert hashed_doc["userId"] == user["id"]
    assert isinstance(hashed_doc["createdAt"], datetime)
    assert isinstance(hashed_doc["expiresAt"], datetime)

    # /auth/me works and returns no passwordHash.
    res = client.get("/api/v1/auth/me", headers=auth_headers(token))
    assert res.status_code == 200
    body = res.json()
    assert body["student"]["email"] == "alice@example.com"
    assert body["isAdmin"] is False
    assert "passwordHash" not in str(body)

    # Second use serves from cache without reading the sessions collection.
    orig_find_one = mock_db.sessions.find_one

    def fail_if_called(*args, **kwargs):
        raise AssertionError("Expected session lookup to hit memory cache")

    mock_db.sessions.find_one = fail_if_called  # type: ignore[method-assign]
    try:
        res2 = client.get("/api/v1/auth/profile", headers=auth_headers(token))
        assert res2.status_code == 200
        assert res2.json()["id"] == user["id"]
    finally:
        mock_db.sessions.find_one = orig_find_one  # type: ignore[method-assign]

    # Logout deletes session and evicts cache immediately.
    out = client.post("/api/v1/auth/logout", headers=auth_headers(token))
    assert out.status_code == 204
    assert mock_db.sessions.find_one({"_id": hash_token(token)}) is None
    after = client.get("/api/v1/auth/me", headers=auth_headers(token))
    assert after.status_code == 401
    assert after.json()["detail"] == "Please sign in again."


def test_expired_unknown_and_broken_headers_rejected(mock_db):
    user, token = create_user_and_token(mock_db, email="bob@example.com")
    # Force expiry in DB and clear cache.
    mock_db.sessions.update_one(
        {"_id": hash_token(token)},
        {"$set": {"expiresAt": datetime.now(timezone.utc) - timedelta(seconds=1)}},
    )
    clear_session_cache()

    for bad_headers in [
        {},
        {"Authorization": "Basic abc"},
        {"Authorization": "Bearer"},
        {"Authorization": "Bearer   "},
        {"Authorization": "Bearer unknown-token-value"},
        auth_headers(token),
    ]:
        res = client.get("/api/v1/auth/me", headers=bad_headers)
        assert res.status_code == 401
        assert res.json()["detail"] == "Please sign in again."


def test_sessions_indexes_created(mock_db):
    info = mock_db.sessions.index_information()
    assert any(
        idx.get("key") == [("expiresAt", 1)] and idx.get("expireAfterSeconds") == 0
        for idx in info.values()
    )
    assert any(idx.get("key") == [("userId", 1)] for idx in info.values())


def test_legacy_short_password_login_and_signup_min_length(mock_db):
    # Sign-up enforces >= 8 characters.
    short = client.post(
        "/api/v1/auth/signup",
        json={
            "name": "Short Pw",
            "studentId": "S-SHORT",
            "collegeName": "Test U",
            "email": "short@example.com",
            "password": "1234567",
        },
    )
    assert short.status_code == 422

    # Legacy user with 4-char password hash can still sign in.
    mock_db.users.insert_one({
        "_id": "legacy-1",
        "id": "legacy-1",
        "name": "Legacy Student",
        "studentId": "LEG-1",
        "collegeName": "Test U",
        "email": "legacy@example.com",
        "passwordHash": _legacy_hash("1234"),
        "createdAt": datetime.now(timezone.utc).isoformat(),
    })
    res = client.post("/api/v1/auth/login", json={"email": "legacy@example.com", "password": "1234"})
    assert res.status_code == 200
    assert "token" in res.json()
    assert "passwordHash" not in str(res.json())


def test_concurrent_duplicate_signup_returns_409(mock_db):
    from app.auth.models import StudentSignUpRequest

    orig_insert = mock_db.users.insert_one

    def raise_dup(doc, *args, **kwargs):
        raise DuplicateKeyError("duplicate email")

    mock_db.users.insert_one = raise_dup  # type: ignore[method-assign]
    try:
        with pytest.raises(ValueError, match="already exists"):
            AuthService(mock_db).sign_up(
                StudentSignUpRequest(
                    name="Race User",
                    studentId="RACE-1",
                    collegeName="Test U",
                    email="race@example.com",
                    password="ValidPassword123",
                )
            )
    finally:
        mock_db.users.insert_one = orig_insert  # type: ignore[method-assign]


def test_ambiguous_student_id_returns_409(mock_db):
    create_user_and_token(mock_db, email="one@example.com", student_id="DUP-100", password="Password123")
    create_user_and_token(mock_db, email="two@example.com", student_id="DUP-100", password="Password123")

    res = client.post("/api/v1/auth/login", json={"email": "DUP-100", "password": "Password123"})
    assert res.status_code == 409
    assert res.json()["detail"] == "Please sign in with your email."

    # Email still works unambiguously.
    ok = client.post("/api/v1/auth/login", json={"email": "one@example.com", "password": "Password123"})
    assert ok.status_code == 200


def test_login_rate_limits_per_identifier(mock_db):
    create_user_and_token(mock_db, email="rl@example.com", password="CorrectPassword123")
    for _ in range(10):
        res = client.post("/api/v1/auth/login", json={"email": "rl@example.com", "password": "wrong"})
        assert res.status_code == 401
    blocked = client.post("/api/v1/auth/login", json={"email": "rl@example.com", "password": "wrong"})
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers


def test_student_cannot_spoof_other_user_or_access_hidden_and_drafts(mock_db):
    alice, alice_tok = create_user_and_token(mock_db, email="alice@example.com", name="Alice", student_id="A1")
    bob, bob_tok = create_user_and_token(mock_db, email="bob@example.com", name="Bob", student_id="B1")
    admin, admin_tok = create_user_and_token(mock_db, email="admin@example.com", name="Admin", is_admin=True)

    # Admin check ignores X-Admin-Email and email query param.
    chk = client.get(
        "/api/v1/admin/check-access?email=admin@example.com",
        headers={**auth_headers(alice_tok), "X-Admin-Email": "admin@example.com"},
    )
    assert chk.status_code == 200
    assert chk.json() == {"isAdmin": False, "email": "alice@example.com"}

    # Admin routes reject student even with spoofed X-Admin-Email.
    ov = client.get(
        "/api/v1/admin/overview?email=admin@example.com",
        headers={**auth_headers(alice_tok), "X-Admin-Email": "admin@example.com"},
    )
    assert ov.status_code == 403

    # Admin succeeds with real admin token.
    assert client.get("/api/v1/admin/overview", headers=auth_headers(admin_tok)).status_code == 200

    # Profile ignores student_id query param for student.
    prof = client.get(f"/api/v1/auth/profile?student_id={bob['id']}", headers=auth_headers(alice_tok))
    assert prof.status_code == 200
    assert prof.json()["email"] == "alice@example.com"

    # Student cannot read Bob's activity (404).
    assert (
        client.get(f"/api/v1/users/{bob['id']}/activity", headers=auth_headers(alice_tok)).status_code == 404
    )
    assert (
        client.get(f"/api/v1/users/{alice['id']}/activity", headers=auth_headers(alice_tok)).status_code == 200
    )

    # Seed a published question with a hidden test, and a draft question.
    mock_db.questions.insert_many([
        {
            "_id": "q-pub",
            "id": "q-pub",
            "slug": "pub-q",
            "title": "Public Q",
            "difficulty": "EASY",
            "status": "PUBLISHED",
            "statement": "Solve it",
            "ioSchema": {"params": [], "returnType": "int"},
            "starterCode": {},
            "testCases": [
                {"id": "t1", "input": "1", "expectedOutput": "1", "visibility": "PUBLIC"},
                {"id": "t2", "input": "secret", "expectedOutput": "secret", "visibility": "HIDDEN"},
            ],
            "hiddenTestCasesCount": 1,
        },
        {
            "_id": "q-draft",
            "id": "q-draft",
            "slug": "draft-q",
            "title": "Draft Q",
            "difficulty": "EASY",
            "status": "DRAFT",
            "statement": "Secret draft",
            "ioSchema": {"params": [], "returnType": "int"},
            "starterCode": {},
            "testCases": [],
        },
    ])

    # Student with include_hidden=true never gets hidden tests.
    q_res = client.get("/api/v1/questions/q-pub?include_hidden=true", headers=auth_headers(alice_tok))
    assert q_res.status_code == 200
    assert all(tc["visibility"] == "PUBLIC" for tc in q_res.json().get("testCases", []))

    # Admin with include_hidden=true does get hidden tests.
    q_admin = client.get("/api/v1/questions/q-pub?include_hidden=true", headers=auth_headers(admin_tok))
    assert q_admin.status_code == 200
    assert any(tc["visibility"] == "HIDDEN" for tc in q_admin.json().get("testCases", []))

    # Student gets 404 on draft question and empty list when asking for DRAFT status.
    assert client.get("/api/v1/questions/q-draft", headers=auth_headers(alice_tok)).status_code == 404
    assert client.get("/api/v1/questions?status=DRAFT", headers=auth_headers(alice_tok)).json() == []

    # Bob's submission is 404 to Alice.
    mock_db.submissions.insert_one({
        "_id": "sub-bob",
        "id": "sub-bob",
        "userId": bob["id"],
        "questionId": "q-pub",
        "language": "python",
        "mode": "SUBMIT",
        "sourceCode": "print(1)",
        "status": "COMPLETED",
        "verdict": "ACCEPTED",
        "createdAt": datetime.now(timezone.utc).isoformat(),
    })
    assert client.get("/api/v1/submissions/sub-bob", headers=auth_headers(alice_tok)).status_code == 404
    assert client.post("/api/v1/submissions/sub-bob/cancel", headers=auth_headers(alice_tok)).status_code == 404
    assert client.get("/api/v1/submissions/sub-bob", headers=auth_headers(bob_tok)).status_code == 200


def test_complete_contest_flow_with_two_different_logins(mock_db):
    _, admin_tok = create_user_and_token(mock_db, email="c-admin@example.com", name="Contest Admin", is_admin=True)
    alice, alice_tok = create_user_and_token(mock_db, email="c-alice@example.com", name="Alice", student_id="CA-1")
    bob, bob_tok = create_user_and_token(mock_db, email="c-bob@example.com", name="Bob", student_id="CB-1")

    mock_db.mcq_questions.insert_one({
        "_id": "m-1",
        "id": "m-1",
        "slug": "mcq-one",
        "title": "MCQ One",
        "category": "DSA",
        "difficulty": "EASY",
        "statement": "1+1?",
        "status": "PUBLISHED",
        "options": [
            {"id": "opt-a", "text": "2", "isCorrect": True},
            {"id": "opt-b", "text": "3", "isCorrect": False},
        ],
    })

    created = client.post(
        "/api/v1/contests",
        headers=auth_headers(admin_tok),
        json={
            "title": "Two Login Contest",
            "slug": "two-login-contest",
            "description": "End-to-end auth test",
            "durationMinutes": 30,
            "hasMcq": True,
            "hasCoding": False,
            "mcqConfig": {"enabled": True, "mode": "MANUAL", "questionIds": ["m-1"], "totalQuestions": 1, "pointsPerQuestion": 10},
            "status": "PUBLISHED",
            "totalPoints": 10,
        },
    )
    assert created.status_code == 201
    contest_id = created.json()["id"]

    # Alice starts, answers correctly, and submits — even if she tries to spoof Bob's ID.
    alice_start = client.post(
        f"/api/v1/contests/{contest_id}/start?student_id={bob['id']}&student_email={bob['email']}",
        headers=auth_headers(alice_tok),
    )
    assert alice_start.status_code == 200
    alice_session_id = alice_start.json()["sessionId"]
    alice_sub = client.post(
        f"/api/v1/contests/{contest_id}/submit",
        headers=auth_headers(alice_tok),
        json={"studentId": bob["id"], "studentEmail": bob["email"], "mcqAnswers": {"m-1": "opt-a"}},
    )
    assert alice_sub.status_code == 200
    assert alice_sub.json()["studentId"] == alice["id"]
    assert alice_sub.json()["mcqScore"] == 100.0

    # Bob starts, answers incorrectly, and submits.
    bob_start = client.post(f"/api/v1/contests/{contest_id}/start", headers=auth_headers(bob_tok))
    assert bob_start.status_code == 200
    bob_sub = client.post(
        f"/api/v1/contests/{contest_id}/submit",
        headers=auth_headers(bob_tok),
        json={"studentId": bob["id"], "mcqAnswers": {"m-1": "opt-b"}},
    )
    assert bob_sub.status_code == 200
    assert bob_sub.json()["studentId"] == bob["id"]
    assert bob_sub.json()["mcqScore"] == 0.0

    # Bob cannot view Alice's contest result (404), Alice can (200).
    assert (
        client.get(f"/api/v1/contests/{contest_id}/results/{alice_session_id}", headers=auth_headers(bob_tok)).status_code
        == 404
    )
    assert (
        client.get(f"/api/v1/contests/{contest_id}/results/{alice_session_id}", headers=auth_headers(alice_tok)).status_code
        == 200
    )

    # Admin sees both submissions in analytics.
    analytics = client.get(f"/api/v1/contests/{contest_id}/submissions", headers=auth_headers(admin_tok))
    assert analytics.status_code == 200
    assert analytics.json()["totalSubmissions"] == 2


def test_deleted_user_with_active_session_returns_401(mock_db):
    user, token = create_user_and_token(mock_db, email="ghost@example.com", name="Ghost User")
    deleted = mock_db.users.delete_one({"id": user["id"]})
    assert deleted.deleted_count == 1

    res = client.get("/api/v1/auth/me", headers=auth_headers(token))
    assert res.status_code == 401
    assert res.json()["detail"] == "Please sign in again."

