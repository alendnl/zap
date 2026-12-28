"""The switch between the two judges, "far too old", and cancel (task 10).

The race tests need a real MongoDB that may be written to:
ZAP_TEST_MONGODB_URI=mongodb://127.0.0.1:27117 pytest tests/test_judge_switch.py
"""
import json
import os
import random
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from threading import Barrier

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.activity.service import ActivityService
from app.config import Settings
from app.db.mongodb import clear_database_cache, set_test_database
from app.main import app
from app.submissions import queue as queue_module
from app.submissions.models import SubmissionCreateRequest, SubmissionStatus, SubmissionVerdict
from app.submissions.queue import CloudTasksQueue, MemorySubmissionQueue, QueueError, QueueNotSetUp
from app.submissions.service import SubmissionService

ACCOUNT = "tasks@example.com"
OLD = dict(
    GCP_PROJECT_ID="project", GCP_LOCATION="asia-south1", TASKS_SERVICE_ACCOUNT=ACCOUNT,
    EXECUTOR_TASK_URL="https://old.example.com/internal/tasks/execute", TASKS_OIDC_AUDIENCE="https://old.example.com",
)
NEW = dict(OLD, JUDGE_V2_ENABLED=True, JUDGE_V2_QA_ENABLED=True, JUDGE_URL="https://new.example.com")
TOO_OLD_MESSAGE = "System error, please submit again."


class FakeClient:
    """Keeps the whole call to Cloud Tasks."""

    def __init__(self, during=None):
        self.calls, self.during = [], during

    def queue_path(self, project, location, queue):
        return f"projects/{project}/locations/{location}/queues/{queue}"

    def create_task(self, **call):
        self.calls.append(call)
        if self.during:
            self.during(json.loads(call["task"]["http_request"]["body"])["submissionId"])
        return type("Task", (), {"name": "task-1"})


def cloud_queue(env="production", during=None, **settings):
    queue = CloudTasksQueue(Settings(_env_file=None, **settings), env)
    queue._client = FakeClient(during)
    return queue


@pytest.fixture
def db():
    database = mongomock.MongoClient()["switch"]
    set_test_database(database, "production")
    set_test_database(database, "qa")
    yield database
    set_test_database(None, "production")
    set_test_database(None, "qa")
    clear_database_cache()
    queue_module._queue_instances.clear()


@pytest.fixture
def client(db):
    from tests.conftest import auth_client

    c, _, _ = auth_client(app, db, email="judge-switch@example.com", is_admin=True)
    return c


def use(queue):
    queue_module._queue_instances[queue.environment] = queue
    return queue


REQUEST = {"questionId": "q", "language": "python", "mode": "SUBMIT", "sourceCode": "print(1)", "userId": "u"}


def ago(**time):
    return (datetime.now(timezone.utc) - timedelta(**time)).isoformat()


def save(db, id="s", **fields):
    """A field can be a function, for a time that must be right when the test runs."""
    fields = {key: value() if callable(value) else value for key, value in fields.items()}
    db.submissions.insert_one({
        "_id": id, "id": id, "userId": "u", "contestId": None, "questionId": "q", "language": "python", "mode": "SUBMIT",
        "sourceCode": "", "status": "QUEUED", "verdict": None, "createdAt": ago(minutes=1), "startedAt": None, **fields,
    })
    return id


def attempts(db, user="u"):
    record = db.user_activities.find_one({"userId": user}) or {}
    return record.get("problems", {}).get("q", {}).get("attemptsCount", 0)


# ---------------------------------------------------------------- the job

@pytest.mark.parametrize("env", ["production", "qa"])
def test_switch_off_sends_exactly_the_job_of_before(db, env):
    # The other environment's switch must not matter.
    other = {"JUDGE_V2_ENABLED": env == "qa", "JUDGE_V2_QA_ENABLED": env != "qa", "JUDGE_URL": "https://new.example.com"}
    queue = cloud_queue(env, **OLD, **other)
    sent = SubmissionService(db, queue, env).create_submission(SubmissionCreateRequest(**REQUEST, timeSpentSeconds=7))

    # Compared as a whole: no name, no deadline and nothing else that is new.
    assert queue.client.calls == [{
        "parent": "projects/project/locations/asia-south1/queues/zap-submissions",
        "task": {"http_request": {
            "http_method": "POST",
            "url": "https://old.example.com/internal/tasks/execute",
            "headers": {"Content-Type": "application/json"},
            "body": json.dumps({
                "submissionId": sent.id, "questionId": "q", "language": "python", "mode": "SUBMIT",
                "createdAt": sent.createdAt, "submittedAt": sent.submittedAt, "timeSpentSeconds": 7, "environment": env,
            }).encode(),
            "oidc_token": {"service_account_email": ACCOUNT, "audience": "https://old.example.com"},
        }},
    }]


@pytest.mark.parametrize("env,switch", [("production", "JUDGE_V2_ENABLED"), ("qa", "JUDGE_V2_QA_ENABLED")])
def test_switch_on_sends_the_same_body_to_the_new_judge(db, env, switch):
    old, new = cloud_queue(env, **OLD), cloud_queue(env, **OLD, **{switch: True}, JUDGE_URL="https://new.example.com/")
    for queue in (old, new):
        queue.enqueue({"submissionId": "s"})
    before, after = old.client.calls[0], new.client.calls[0]

    assert after["parent"] == "projects/project/locations/asia-south1/queues/zap-judge"
    assert after["task"].pop("dispatch_deadline") == timedelta(seconds=1800)
    request = after["task"]["http_request"]
    assert request.pop("url") == "https://new.example.com/internal/tasks/execute"
    assert request.pop("oidc_token") == {"service_account_email": ACCOUNT, "audience": "https://new.example.com"}
    del before["task"]["http_request"]["url"], before["task"]["http_request"]["oidc_token"]
    assert after["task"] == before["task"]


@pytest.mark.parametrize("name", ["JUDGE_URL", "JUDGE_QUEUE_NAME", "TASKS_SERVICE_ACCOUNT"])
def test_missing_setting_refuses_before_saving(client, db, name):
    queue = use(cloud_queue(**{**NEW, name: ""}))
    response = client.post("/api/v1/submissions", json=REQUEST)
    assert response.status_code == 500 and name in response.json()["detail"]
    assert db.submissions.count_documents({}) == 0 and queue.client.calls == []
    with pytest.raises(QueueNotSetUp):  # also if somebody forgets to ask first
        queue.enqueue({"submissionId": "s"})


@pytest.mark.parametrize("settings", [OLD, NEW])
def test_failed_job_is_reported_and_the_student_can_submit_again(client, db, settings):
    def fail(_):
        raise RuntimeError("secret detail of Google")
    queue = use(cloud_queue(during=fail, **settings))
    response = client.post("/api/v1/submissions", json=REQUEST)
    assert response.status_code == 503 and response.json()["detail"] == "Your code could not be sent to the judge. Please try again."
    assert [(d["status"], d["verdict"]) for d in db.submissions.find()] == [("FAILED", "SYSTEM_ERROR")]

    queue.client.during = None
    assert client.post("/api/v1/submissions", json=REQUEST).status_code == 202


@pytest.mark.parametrize("fields", [{"status": "RUNNING"}, {"status": "COMPLETED", "verdict": "ACCEPTED"}])
def test_lost_answer_keeps_what_the_judge_did(client, db, fields):
    """Cloud Tasks made the job, and a judge has it, but the API got no answer."""
    def lose(id):
        db.submissions.update_one({"_id": id}, {"$set": fields})
        raise TimeoutError("no answer")
    use(cloud_queue(during=lose, **NEW))
    response = client.post("/api/v1/submissions", json=REQUEST)
    assert response.status_code == 202
    doc = db.submissions.find_one({"_id": response.json()["submissionId"]})
    assert {k: doc[k] for k in fields} == fields and doc["errorMessage"] is None


def test_without_google_jobs_stay_in_memory_with_both_switches(db):
    for on in (False, True):
        settings = Settings(_env_file=None, GCP_PROJECT_ID="", JUDGE_V2_ENABLED=on)
        assert isinstance(queue_module.get_queue_for_env("production", settings), MemorySubmissionQueue)


# ---------------------------------------------------------------- far too old

@pytest.mark.parametrize("fields", [
    {},
    {"status": "RUNNING"},
    {"status": "RUNNING", "startedAt": ago(minutes=3)},
    {"createdAt": (datetime.now(timezone.utc) - timedelta(hours=5)).replace(microsecond=0).isoformat()},  # no fraction
    {"contestId": "c"},
])
def test_too_old_is_marked_once_for_page_and_list(client, db, fields):
    save(db, **{"createdAt": ago(hours=4, minutes=1), **fields})
    listed = client.get("/api/v1/submissions", params={"contestId": fields.get("contestId")} if "contestId" in fields else None).json()
    assert [(s["status"], s["verdict"]) for s in listed] == [("FAILED", "SYSTEM_ERROR")]
    saved = db.submissions.find_one({"_id": "s"})
    seen = client.get("/api/v1/submissions/s").json()
    assert (seen["status"], seen["verdict"], seen["errorMessage"]) == ("FAILED", "SYSTEM_ERROR", TOO_OLD_MESSAGE)
    assert saved["completedAt"] and db.submissions.find_one({"_id": "s"}) == saved
    assert attempts(db) == (0 if "contestId" in fields else 1)


@pytest.mark.parametrize("fields", [
    {"createdAt": lambda: ago(hours=3, minutes=59)},
    {"createdAt": ago(hours=9), "status": "RUNNING", "startedAt": lambda: ago(seconds=100)},  # a judge is working
    {"createdAt": ago(hours=9), "status": "COMPLETED", "verdict": "ACCEPTED"},
    {"createdAt": "2026-12-10T10:27:54.876770+00:00", "status": "RUNNING", "startedAt": "2026-12-10T10:28:01.000000+00:00"},
    {"createdAt": "2026-12-10T09:09:42.687205+00:00"},
])
def test_not_too_old_or_left_alone(client, db, fields):
    save(db, **fields)
    before = db.submissions.find_one({"_id": "s"})
    assert client.get("/api/v1/submissions/s").json()["status"] == before["status"]
    client.get("/api/v1/submissions")
    assert db.submissions.find_one({"_id": "s"}) == before and attempts(db) == 0


def test_too_old_checks_the_database_and_not_the_copy_it_was_given(db):
    service = SubmissionService(db, MemorySubmissionQueue())
    save(db, createdAt=ago(hours=5))
    old_copy = service.get_submission("s")
    db.submissions.update_one({"_id": "s"}, {"$set": {"status": "RUNNING", "startedAt": ago(seconds=1)}})
    assert service.fail_if_too_old(old_copy).status == SubmissionStatus.RUNNING
    db.submissions.update_one({"_id": "s"}, {"$set": {"status": "COMPLETED", "verdict": "ACCEPTED"}})
    assert service.fail_if_too_old(old_copy).verdict == SubmissionVerdict.ACCEPTED
    db.submissions.delete_one({"_id": "s"})
    assert service.fail_if_too_old(old_copy) is old_copy


# ---------------------------------------------------------------- cancel

@pytest.mark.parametrize("status", ["QUEUED", "RUNNING"])
def test_cancel_ends_and_counts_once(client, db, status):
    save(db, status=status)
    for _ in range(2):
        response = client.post("/api/v1/submissions/s/cancel")
        assert response.status_code == 200 and response.json()["verdict"] == "CANCELLED"
    assert attempts(db) == 1


@pytest.mark.parametrize("fields", [{"status": "COMPLETED", "verdict": "ACCEPTED"}, {"status": "FAILED", "verdict": "SYSTEM_ERROR"}])
def test_cancel_returns_a_finished_submission_unchanged(client, db, fields):
    save(db, **fields)
    before = db.submissions.find_one({"_id": "s"})
    response = client.post("/api/v1/submissions/s/cancel")
    assert response.status_code == 200 and response.json()["verdict"] == fields["verdict"]
    assert db.submissions.find_one({"_id": "s"}) == before and attempts(db) == 0
    assert client.post("/api/v1/submissions/missing/cancel").status_code == 404


def test_late_result_of_the_old_executor_does_not_replace_a_cancel(client, db, monkeypatch):
    from executor.judge.judge import JudgeResult
    from executor.tasks import handler

    executor = TestClient(handler.create_app())
    save(db, status="QUEUED")

    def judge(*_):
        client.post("/api/v1/submissions/s/cancel")
        return JudgeResult(verdict="ACCEPTED", total_tests=1, passed_tests=1)
    monkeypatch.setattr(handler, "_run_judge", judge)
    assert executor.post("/internal/tasks/execute", json={"submissionId": "s"}).status_code == 200
    assert db.submissions.find_one({"_id": "s"})["verdict"] == "CANCELLED" and attempts(db) == 1

    # Cancelled while it was waiting: nothing runs.
    save(db, "waiting")
    client.post("/api/v1/submissions/waiting/cancel")
    monkeypatch.setattr(handler, "_run_judge", lambda *_: pytest.fail("the code ran"))
    assert executor.post("/internal/tasks/execute", json={"submissionId": "waiting"}).json()["reason"] == "already_terminal"


def test_activity_counts_the_same_submission_once(db):
    save(db, status="COMPLETED", verdict="ACCEPTED")
    submission = SubmissionService(db, MemorySubmissionQueue()).get_submission("s")
    for _ in range(3):
        ActivityService(db).record_submission(submission)
    assert attempts(db) == 1


# ---------------------------------------------------------------- races, with a real database

@pytest.fixture
def real_db():
    from pymongo import MongoClient
    uri = os.environ.get("ZAP_TEST_MONGODB_URI")
    if not uri:
        pytest.skip("ZAP_TEST_MONGODB_URI is not set")
    client, name = MongoClient(uri), f"race_{uuid.uuid4().hex}"
    yield client[name]
    client.drop_database(name)


def at_once(*calls):
    barrier = Barrier(len(calls))

    def run(call):
        barrier.wait()
        return call()
    with ThreadPoolExecutor(len(calls)) as pool:
        return [f.result() for f in [pool.submit(run, call) for call in calls]]


def test_race_finish_cancel_and_too_old_end_once(real_db):
    service = SubmissionService(real_db, MemorySubmissionQueue())
    winners = set()
    for n in range(150):
        id, user = f"s{n}", f"u{n}"
        save(real_db, id, userId=user, status="RUNNING", createdAt=ago(hours=5), startedAt=ago(minutes=5))
        copy = service.get_submission(id)
        # Without the random delays the same call always wins on some machines.
        seen = at_once(*[lambda call=call: time.sleep(random.uniform(0, 0.005)) or call() for call in (
            lambda: service.update_submission_status(id, SubmissionStatus.COMPLETED, SubmissionVerdict.CANCELLED),
            lambda: service.update_submission_status(id, SubmissionStatus.COMPLETED, SubmissionVerdict.ACCEPTED),
            lambda: service.fail_if_too_old(copy),
            lambda: service.fail_if_too_old(copy),
        )])
        saved = service.get_submission(id)
        assert all(s == saved for s in seen), id  # everybody saw the one end
        assert attempts(real_db, user) == 1, id
        winners.add(saved.verdict)
    assert len(winners) > 1  # it was a race


def test_race_too_old_against_a_judge_that_takes_it(real_db):
    service = SubmissionService(real_db, MemorySubmissionQueue())
    for n in range(100):
        id = save(real_db, f"s{n}", userId=f"u{n}", createdAt=ago(hours=5))
        copy = service.get_submission(id)
        claimed, _ = at_once(lambda: service.claim_submission(id), lambda: service.fail_if_too_old(copy))
        assert service.get_submission(id).status == (SubmissionStatus.RUNNING if claimed else SubmissionStatus.FAILED)


def test_race_of_one_students_submissions_counts_all(real_db):
    service = SubmissionService(real_db, MemorySubmissionQueue())
    for n in range(30):
        ids = [save(real_db, f"s{n}-{i}", userId=f"u{n}") for i in range(3)]
        at_once(*[lambda id=id: service.update_submission_status(id, SubmissionStatus.COMPLETED, SubmissionVerdict.CANCELLED) for id in ids])
        assert attempts(real_db, f"u{n}") == 3
