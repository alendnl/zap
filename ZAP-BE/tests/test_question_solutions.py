"""Reference solutions are for admins. No student response carries them."""
import mongomock
import pytest
from fastapi.testclient import TestClient
from app.db.mongodb import set_test_database
from app.main import app
from tests.conftest import auth_headers, create_user_and_token

client = TestClient(app)
SOLUTION = {"language": "python", "code": "secret-code", "kind": "BRUTE_FORCE", "explanation": "secret-why"}


@pytest.fixture
def people():
    db = mongomock.MongoClient()["solutions"]
    set_test_database(db, "production")
    _, student = create_user_and_token(db, email="student@example.com")
    _, admin = create_user_and_token(db, email="boss@example.com", is_admin=True)
    created = client.post("/api/v1/questions", headers=auth_headers(admin), json={
        "slug": "with-solutions", "title": "T", "statement": "S", "solutions": [SOLUTION],
        "testCases": [{"input": "[]", "expectedOutput": "1"}],
    })
    assert created.status_code == 201, created.text
    yield auth_headers(student), auth_headers(admin), created.json()["id"]
    set_test_database(None, "production")


def test_students_get_no_solutions(people):
    student, _, question_id = people
    for path in (f"/api/v1/questions/{question_id}", f"/api/v1/questions/{question_id}?include_hidden=true",
                 f"/api/v1/questions/{question_id}?slim_tests=true", "/api/v1/questions?summary=false",
                 "/api/v1/questions?summary=false&page=1&limit=10", "/api/v1/questions"):
        answer = client.get(path, headers=student)
        assert answer.status_code == 200 and "secret" not in answer.text, path
    assert client.get(f"/api/v1/questions/{question_id}/solutions", headers=student).status_code == 403
    assert client.get(f"/api/v1/questions/{question_id}/solutions").status_code == 401


def test_admin_reads_solutions(people):
    _, admin, question_id = people
    answer = client.get(f"/api/v1/questions/{question_id}/solutions", headers=admin)
    assert answer.status_code == 200
    assert answer.json() == [{**SOLUTION, "visibility": "FACULTY_ONLY"}]
    assert client.get("/api/v1/questions/nothing/solutions", headers=admin).status_code == 404
