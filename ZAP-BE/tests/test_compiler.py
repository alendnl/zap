from types import SimpleNamespace
from unittest.mock import patch
import mongomock
import pytest
from fastapi.testclient import TestClient
import httpx
from app.main import app as api_app
from app.config import get_settings
from app.db.mongodb import set_test_database
from executor.tasks.handler import create_app
from tests.conftest import auth_headers, create_user_and_token

api_client = TestClient(api_app)
executor_client = TestClient(create_app())


@pytest.fixture
def student_headers():
    db = mongomock.MongoClient()["test_compiler_auth"]
    set_test_database(db)
    _, token = create_user_and_token(db, email="compiler@example.com")
    yield auth_headers(token)
    set_test_database(None)


def test_local_compiler_run_python(student_headers):
    res = api_client.post(
        "/api/v1/compiler/run",
        json={"language": "python", "sourceCode": "print('hello zap')", "stdin": ""},
        headers=student_headers,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "SUCCESS"
    assert data["stdout"].strip() == "hello zap"
    assert data["exitCode"] == 0


def test_local_compiler_unsupported_language(student_headers):
    res = api_client.post(
        "/api/v1/compiler/run",
        json={"language": "brainfuck", "sourceCode": "+++"},
        headers=student_headers,
    )
    assert res.status_code == 400


def test_api_compiler_forwards_to_executor_when_gcp_configured(monkeypatch, student_headers):
    monkeypatch.setenv("GCP_PROJECT_ID", "zap-platform-prod")
    monkeypatch.setenv("EXECUTOR_TASK_URL", "https://zap-executor.example.com/internal/tasks/execute")
    monkeypatch.setenv("TASKS_OIDC_AUDIENCE", "https://zap-executor.example.com")
    get_settings.cache_clear()

    captured = {}

    def fake_fetch_token(audience):
        captured["audience"] = audience
        return "mock-oidc-token"

    def fake_httpx_post(url, json, headers, timeout):
        captured["url"] = url
        captured["json"] = json
        captured["headers"] = headers
        return httpx.Response(
            200,
            json={
                "status": "SUCCESS",
                "stdout": "42\n",
                "stderr": "",
                "exitCode": 0,
                "executionTimeMs": 12,
                "timedOut": False,
            },
        )

    try:
        with patch("app.compiler.router._fetch_executor_oidc_token", side_effect=fake_fetch_token), \
             patch("app.compiler.router.httpx.post", side_effect=fake_httpx_post):
            res = api_client.post(
                "/api/v1/compiler/run",
                json={"language": "c", "sourceCode": "int main(){return 0;}", "stdin": ""},
                headers=student_headers,
            )
        assert res.status_code == 200
        assert res.json()["stdout"] == "42\n"
        assert captured["url"] == "https://zap-executor.example.com/internal/compiler/run"
        assert captured["audience"] == "https://zap-executor.example.com"
        assert captured["headers"]["Authorization"] == "Bearer mock-oidc-token"
    finally:
        get_settings.cache_clear()


def test_internal_executor_compiler_runs_python(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT_ID", "")
    get_settings.cache_clear()
    res = executor_client.post(
        "/internal/compiler/run",
        json={"language": "python", "sourceCode": "print(1 + 2)", "stdin": ""},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "SUCCESS"
    assert data["stdout"].strip() == "3"


def test_internal_executor_compiler_requires_oidc_when_gcp_configured(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT_ID", "zap-platform-prod")
    monkeypatch.setenv("TASKS_OIDC_AUDIENCE", "https://zap-executor.example.com")
    monkeypatch.setenv("API_SERVICE_ACCOUNT", "zap-api@zap-platform-prod.iam.gserviceaccount.com")
    get_settings.cache_clear()

    try:
        # Missing token -> 401
        res_missing = executor_client.post(
            "/internal/compiler/run",
            json={"language": "python", "sourceCode": "print(1)"},
        )
        assert res_missing.status_code == 401

        # Wrong caller identity -> 401
        with patch(
            "executor.tasks.handler._verify_google_id_token",
            return_value={"email": "stranger@example.com", "email_verified": True},
        ):
            res_wrong = executor_client.post(
                "/internal/compiler/run",
                json={"language": "python", "sourceCode": "print(1)"},
                headers={"Authorization": "Bearer fake-token"},
            )
            assert res_wrong.status_code == 401

        # Authorized API service account -> 200
        with patch(
            "executor.tasks.handler._verify_google_id_token",
            return_value={"email": "zap-api@zap-platform-prod.iam.gserviceaccount.com", "email_verified": True},
        ):
            res_ok = executor_client.post(
                "/internal/compiler/run",
                json={"language": "python", "sourceCode": "print(99)"},
                headers={"Authorization": "Bearer valid-token"},
            )
            assert res_ok.status_code == 200
            assert res_ok.json()["stdout"].strip() == "99"
    finally:
        get_settings.cache_clear()
