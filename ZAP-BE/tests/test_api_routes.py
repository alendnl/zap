import mongomock
import pytest
from fastapi.testclient import TestClient

from app.db.mongodb import set_test_database
from app.main import app
from tests.conftest import auth_headers, create_user_and_token
from tests.test_route_auth import iter_api_routes


@pytest.fixture
def mock_db():
    db = mongomock.MongoClient()["test_api_routes"]
    set_test_database(db)
    yield db
    set_test_database(None)


client = TestClient(app)


def test_removed_endpoints_return_404_or_405(mock_db):
    _, admin_tok = create_user_and_token(mock_db, email="routes-admin@example.com", is_admin=True)
    hdrs = auth_headers(admin_tok)

    # Load test endpoints are completely removed.
    assert client.get("/api/v1/admin/load-test/configs", headers=hdrs).status_code == 404
    assert client.get("/api/v1/admin/load-test/runs", headers=hdrs).status_code == 404

    # Seed endpoints are completely removed (POST to /{id} is 405, /mcq/seed is 404/405).
    assert client.post("/api/v1/contests/seed-sample", headers=hdrs).status_code in (404, 405)
    assert client.post("/api/v1/mcq/seed", headers=hdrs).status_code in (404, 405)


def test_empty_database_does_not_auto_seed(mock_db):
    _, tok = create_user_and_token(mock_db, email="empty-student@example.com")
    hdrs = auth_headers(tok)

    assert client.get("/api/v1/mcq/questions", headers=hdrs).json() == []
    assert client.get("/api/v1/contests", headers=hdrs).json() == []
    assert mock_db.mcq_questions.count_documents({}) == 0
    assert mock_db.contests.count_documents({}) == 0


def test_legacy_unknown_params_headers_and_body_fields_are_ignored(mock_db):
    user, tok = create_user_and_token(mock_db, email="legacy-client@example.com", is_admin=True)
    hdrs = {**auth_headers(tok), "X-Admin-Email": "someone-else@example.com"}

    # Extra query params and X-Admin-Email header must be ignored, not 422.
    assert client.get("/api/v1/admin/overview?email=other@example.com", headers=hdrs).status_code == 200
    assert client.get("/api/v1/auth/profile?student_id=other-id", headers=hdrs).json()["id"] == user["id"]
    assert client.get("/api/v1/contests?student_id=other&student_email=o@x.com&student_college=X", headers=hdrs).status_code == 200

    # Extra body fields on sign-up/login/other models are ignored by Pydantic, not refused.
    res = client.post(
        "/api/v1/auth/login",
        json={"email": user["email"], "password": "StrongPass123", "legacyExtraField": "ignored"},
    )
    assert res.status_code == 200


def test_no_duplicate_method_and_path_routes():
    seen = set()
    duplicates = []
    for full_path, route in iter_api_routes(app.routes):
        for method in route.methods:
            if method in ("HEAD", "OPTIONS"):
                continue
            key = (method, full_path)
            if key in seen:
                duplicates.append(key)
            seen.add(key)
    assert len(seen) >= 50, f"Expected all routes, only saw {len(seen)}"
    assert not duplicates, f"Duplicate routes registered: {duplicates}"
