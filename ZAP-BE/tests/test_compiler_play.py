"""The plain compiler on the new judge: the switches, the errors and the rate limit."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch

import mongomock
import pytest
from fastapi.testclient import TestClient
from app.compiler import rate_limiter, router
from app.config import get_settings
from app.db.mongodb import get_database, set_test_database
from app.main import app
from tests.conftest import auth_headers, create_user_and_token

client = TestClient(app)


@pytest.fixture(autouse=True)
def setup_auth_db():
    db = mongomock.MongoClient()["compiler_play"]
    set_test_database(db, "production")
    set_test_database(db, "qa")
    _, token = create_user_and_token(db, email="play@example.com")
    client.headers.update(auth_headers(token))
    yield
    client.headers.pop("Authorization", None)
    set_test_database(None, "production")
    set_test_database(None, "qa")
RESULT = {"status": "SUCCESS", "stdout": "new\n", "stderr": "", "exitCode": 0, "executionTimeMs": 7, "timedOut": False}


class Play:
    """Stands in for zap-judge-play."""

    def __init__(self):
        self.code, self.body, self.wait, self.calls = 200, json.dumps(RESULT), 0, []
        play = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                play.calls.append((self.path, self.headers.get("Authorization"), body))
                time.sleep(play.wait)
                try:
                    self.send_response(play.code)
                    self.end_headers()
                    self.wfile.write(play.body.encode())
                except OSError:
                    pass  # the caller did not wait

            def log_message(self, *args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()


@pytest.fixture
def settings(monkeypatch):
    def change(**values):
        for name, value in values.items():
            monkeypatch.setenv(name, str(value))
        get_settings.cache_clear()

    change(GCP_PROJECT_ID="", JUDGE_V2_ENABLED="false", JUDGE_V2_QA_ENABLED="false", JUDGE_PLAY_URL="",
           DEFAULT_ENVIRONMENT="production", COMPILER_RATE_LIMIT_PER_MINUTE=300)
    yield change
    monkeypatch.undo()
    get_settings.cache_clear()


@pytest.fixture
def play(settings):
    fake = Play()
    settings(JUDGE_PLAY_URL=fake.url)
    yield fake
    fake.server.shutdown()
    fake.server.server_close()


def run(env=None, address=None, **fields):
    headers = {}
    if env:
        headers["X-ZAP-ENV"] = env
    if address:
        headers["X-Forwarded-For"] = address
    return client.post("/api/v1/compiler/run", headers=headers,
                       json={"language": "python", "sourceCode": "print('old')", **fields})


@pytest.mark.parametrize("production, qa, env, new", [
    ("false", "false", None, False),
    ("false", "false", "qa", False),
    ("true", "false", None, True),
    ("true", "false", "production", True),
    ("true", "false", "something", True),  # any other name means production, as for the database
    ("true", "false", "qa", False),
    ("false", "true", "qa", True),
    ("false", "true", "production", False),
])
def test_switch_for_each_environment(settings, play, production, qa, env, new):
    settings(JUDGE_V2_ENABLED=production, JUDGE_V2_QA_ENABLED=qa)
    res = run(env)
    assert res.status_code == 200
    assert res.json()["stdout"] == ("new\n" if new else "old\n")
    assert len(play.calls) == new


def test_switch_is_off_by_default(monkeypatch):
    for name in ("JUDGE_V2_ENABLED", "JUDGE_V2_QA_ENABLED"):
        monkeypatch.delenv(name, raising=False)
    settings = type(get_settings())(_env_file=None)
    assert not settings.judge_v2_enabled("production") and not settings.judge_v2_enabled("qa")


def test_new_judge_gets_only_what_the_caller_sent(settings, play):
    settings(JUDGE_V2_ENABLED="true", JUDGE_PLAY_URL=play.url + "/")
    res = run(stdin="1", timeoutMs=5000)
    assert res.json() == RESULT
    path, authorization, body = play.calls[0]
    assert path == "/internal/compiler/run" and authorization is None
    assert body == {"language": "python", "sourceCode": "print('old')", "stdin": "1", "timeoutMs": 5000}


def test_new_judge_gets_a_token_for_its_address_on_google_cloud(settings, play):
    settings(JUDGE_V2_ENABLED="true", GCP_PROJECT_ID="p", TASKS_OIDC_AUDIENCE="https://zap-executor.example.com")
    with patch("app.compiler.router._fetch_executor_oidc_token", side_effect=lambda audience: f"for-{audience}"):
        assert run().status_code == 200
    assert play.calls[0][1] == f"Bearer for-{play.url}"


def test_missing_address_never_uses_the_old_executor(settings):
    settings(JUDGE_V2_ENABLED="true")
    with patch("app.compiler.router.execute_compiler_run") as local, patch("app.compiler.router._forward_to_executor") as old:
        res = run()
    assert res.status_code == 500 and "JUDGE_PLAY_URL" in res.json()["detail"]
    assert not local.called and not old.called


@pytest.mark.parametrize("code, body, want, text", [
    (400, '{"detail": "Your code is too long. The limit is 256 KB."}', 400, "Your code is too long. The limit is 256 KB."),
    (429, "Rate exceeded.", 503, "busy"),
    (401, '{"status": "refused"}', 502, "not available"),
    (403, "<html>", 502, "not available"),
    (500, '{"detail": "Internal judge error."}', 502, "not available"),
    (503, '{"detail": "The run was stopped."}', 502, "not available"),
    (200, "<html>", 502, "not available"),
    (200, "{}", 502, "not available"),
    (400, "<html>", 502, "not available"),
])
def test_errors_of_the_new_judge(settings, play, code, body, want, text):
    settings(JUDGE_V2_ENABLED="true")
    play.code, play.body = code, body
    res = run()
    assert res.status_code == want and text in res.json()["detail"]
    assert len(play.calls) == 1


def test_timeout_and_no_connection(settings, play, monkeypatch):
    settings(JUDGE_V2_ENABLED="true")
    monkeypatch.setattr(router, "PLAY_TIMEOUT_SECONDS", 0.2)
    play.wait = 0.6
    res = run()
    assert res.status_code == 504 and "too long" in res.json()["detail"]
    settings(JUDGE_PLAY_URL="http://127.0.0.1:1")
    assert run().status_code == 502


def test_no_token(settings, play):
    settings(JUDGE_V2_ENABLED="true", GCP_PROJECT_ID="p")
    with patch("app.compiler.router._fetch_executor_oidc_token", side_effect=RuntimeError("secret")):
        res = run()
    assert res.status_code == 502 and "secret" not in res.text and not play.calls


def test_a_class_behind_one_address_is_not_blocked(settings, play):
    settings(JUDGE_V2_ENABLED="true")
    answers = [run(address="10.9.9.9, 203.0.113.5").status_code for _ in range(60 * 5 + 1)]
    assert answers == [200] * 300 + [429]
    res = run(address="another made up one, 203.0.113.5")
    assert res.status_code == 429 and 1 <= int(res.headers["Retry-After"]) <= 60
    assert "Too many runs from your network" in res.json()["detail"]
    assert len(play.calls) == 300
    assert run(address="203.0.113.5, 203.0.113.6").status_code == 200


def test_rate_limit_window_and_setting(settings, monkeypatch):
    settings(COMPILER_RATE_LIMIT_PER_MINUTE=2)
    limiter, now = rate_limiter.CompilerRateLimiter(), [1000.0]
    monkeypatch.setattr(rate_limiter.time, "monotonic", lambda: now[0])
    limiter.check("a")
    now[0] += 50
    limiter.check("a")
    with pytest.raises(rate_limiter.HTTPException) as refused:
        limiter.check("a")
    assert refused.value.headers["Retry-After"] == "11"
    now[0] += 10
    limiter.check("a")
    settings(COMPILER_RATE_LIMIT_PER_MINUTE=0)
    for _ in range(10):
        limiter.check("a")


def test_reset_also_starts_a_new_window(settings, monkeypatch):
    # Otherwise the minute of an earlier test can end in the middle of the next one.
    settings(COMPILER_RATE_LIMIT_PER_MINUTE=1)
    limiter, now = rate_limiter.CompilerRateLimiter(), [1000.0]
    monkeypatch.setattr(rate_limiter.time, "monotonic", lambda: now[0])
    limiter.check("a")
    now[0] += 59
    limiter.reset()
    limiter.check("a")
    now[0] += 1
    with pytest.raises(rate_limiter.HTTPException):
        limiter.check("a")


def test_rate_limit_also_with_the_old_executor_and_apart_from_submissions(settings):
    from app.submissions.rate_limiter import get_submission_rate_limiter
    settings(COMPILER_RATE_LIMIT_PER_MINUTE=1)
    assert [run().status_code, run().status_code] == [200, 429]
    for _ in range(4):
        get_submission_rate_limiter().check_rate_limit("testclient")


@pytest.mark.parametrize("header, address", [
    (None, "testclient"),
    ("203.0.113.5", "203.0.113.5"),
    ("1.1.1.1,  203.0.113.5 ", "203.0.113.5"),
    ("2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"),
    ("2001:db8:1:2::9", "2001:db8:1:2::/64"),
    ("odd", "odd"),
])
def test_client_address(header, address):
    from starlette.requests import Request
    headers = [(b"x-forwarded-for", b"9.9.9.9"), (b"x-forwarded-for", header.encode())] if header else []
    headers.append((b"x-real-ip", b"8.8.8.8"))
    assert rate_limiter.client_address(Request({"type": "http", "headers": headers, "client": ("testclient", 1)})) == address


BATCH = {"language": "python", "sourceCode": "print(input())", "stdins": ["1", "2"]}


def post_batch(body=BATCH, admin=True):
    _, token = create_user_and_token(get_database(), email=f"batch-{admin}@example.com", is_admin=admin)
    return client.post("/api/v1/compiler/batch", json=body, headers=auth_headers(token))


def test_batch_is_for_admins(play, settings):
    settings(JUDGE_V2_ENABLED="true", JUDGE_PLAY_URL=play.url)
    assert post_batch(admin=False).status_code == 403
    assert not play.calls


def test_batch_goes_to_the_batch_route(play, settings):
    settings(JUDGE_V2_ENABLED="true", JUDGE_PLAY_URL=play.url)
    play.body = json.dumps({"results": [RESULT, RESULT]})
    answer = post_batch()
    assert answer.status_code == 200 and answer.json() == {"results": [RESULT, RESULT]}
    assert play.calls == [("/internal/compiler/batch", None, BATCH)]


def test_batch_refused(play, settings):
    settings(JUDGE_PLAY_URL=play.url)
    assert post_batch().status_code == 503  # the new judge is off
    settings(JUDGE_V2_ENABLED="true", JUDGE_PLAY_URL=play.url)
    assert post_batch({**BATCH, "stdins": []}).status_code == 422
    assert post_batch({**BATCH, "stdins": ["1"] * 11}).status_code == 422
    assert not play.calls
