"""Finishing a contest while code is still running: which Submits count, and when.

The race tests need a real MongoDB, see test_judge_switch.py. Run them with
ZAP_TEST_MONGODB_URI=mongodb://0.0.0.0:<port>."""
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

from app.contests import submits
from app.contests.models import ContestCreate, ContestSessionSyncRequest, ContestSubmitRequest, ContestUpdate
from app.contests.service import ContestService
from app.db.mongodb import set_test_database
from app.main import app
from app.submissions import queue as queue_module
from app.submissions.models import SubmissionCreateRequest, SubmissionStatus, SubmissionVerdict
from app.submissions.queue import MemorySubmissionQueue, QueueError
from app.submissions.service import SubmissionService
from tests.conftest import auth_client, auth_headers, create_user_and_token

EMAIL = "sam@college.edu"
ADMIN = {"X-Admin-Email": "admin@zap.dev"}


def ago(**time):
    return (datetime.now(timezone.utc) - timedelta(**time)).isoformat()


@pytest.fixture
def db():
    database = mongomock.MongoClient()["finish"]
    set_test_database(database)
    yield prepare(database)
    set_test_database(None)
    queue_module._queue_instances.clear()


@pytest.fixture
def client(db):
    c, _, _ = auth_client(app, db, email="admin@zap.dev", name="Admin", is_admin=True)
    return c


def prepare(db):
    db.admins.insert_one({"email": "admin@zap.dev"})
    db.users.insert_one({"_id": "sam", "id": "sam", "studentId": "ROLL-1", "email": EMAIL, "name": "Sam", "collegeName": "Test College"})
    for n in range(2):
        db.mcq_questions.insert_one({
            "_id": f"m{n}", "id": f"m{n}", "slug": f"mcq-{n}", "title": f"M{n}", "category": "OS", "difficulty": "EASY",
            "statement": "?", "status": "PUBLISHED",
            "options": [{"id": "a", "text": "A", "isCorrect": True}, {"id": "b", "text": "B", "isCorrect": False}],
        })
    return db


def contest(db, status="PUBLISHED", **fields):
    """A contest with two MCQs and three coding questions q0, q1, q2."""
    service = ContestService(db)
    saved = service.create_contest(ContestCreate(
        title="Contest", description="-", slug=f"c-{uuid.uuid4().hex[:6]}", durationMinutes=60, status="PUBLISHED", hasMcq=True, hasCoding=True,
    ))
    db.contests.update_one({"_id": saved.id}, {"$set": {"status": status, **fields}})
    return saved.id


def session(db, contest_id, student="sam", email=EMAIL, minutes_ago=10.0, **fields):
    id = f"csub-{uuid.uuid4().hex[:8]}"
    db.contest_submissions.insert_one({
        "_id": id, "id": id, "contestId": contest_id, "studentId": student, "studentEmail": email,
        "status": "IN_PROGRESS", "startedAt": ago(minutes=minutes_ago), "updatedAt": ago(minutes=minutes_ago),
        "mcqQuestions": [{"id": "m0"}, {"id": "m1"}],
        "codingQuestions": [{"id": f"q{n}", "slug": f"slug-{n}", "title": f"Q{n}", "difficulty": "EASY"} for n in range(3)],
        "mcqAnswers": {}, "codingState": {}, "timeSpentSeconds": 0, **fields,
    })
    return id


def submit(db, contest_id, question="q0", user="sam", mode="SUBMIT"):
    """Through the same code as the API."""
    return SubmissionService(db, MemorySubmissionQueue()).create_submission(SubmissionCreateRequest(
        questionId=question, language="python", mode=mode, sourceCode="x", userId=user, contestId=contest_id,
    )).id


def result(db, id, verdict="WRONG_ANSWER", passed=0, total=4, public=2, status="COMPLETED", **fields):
    """Saves a result. All public tests passed, so counting them would be noticed."""
    tests = [{"id": f"p{n}", "visibility": "PUBLIC", "passed": True, "status": "PASSED"} for n in range(public)]
    tests += [
        {"id": f"h{n}", "visibility": "HIDDEN", "passed": n < passed, "status": "PASSED" if n < passed else "FAILED"}
        for n in range(total)
    ]
    counts = {"total": public + total, "passed": public + passed, "failed": total - passed}
    db.submissions.update_one({"_id": id}, {"$set": {
        "status": status, "verdict": verdict, "testResults": tests, "tests": counts, **fields,
    }})


def finish(db, contest_id, student="sam", email=EMAIL, **fields):
    return ContestService(db).submit_contest(
        contest_id, ContestSubmitRequest(studentId=student, studentEmail=email, **fields)
    )


def saved(db, id):
    return db.contest_submissions.find_one({"_id": id})


def item(card, question="q0"):
    return next(i for i in card.codingBreakdown if i.questionId == question)


# ---------------------------------------------------------------- which Submit counts

@pytest.mark.parametrize("results, score, status", [
    ([("ACCEPTED", 4), ("WRONG_ANSWER", 1)], 100.0, "ACCEPTED"),  # the last one is worse
    ([("WRONG_ANSWER", 1), ("WRONG_ANSWER", 3), ("TIME_LIMIT_EXCEEDED", 2)], 75.0, "PARTIAL"),
    ([("WRONG_ANSWER", 0), ("COMPILE_ERROR", 0)], 0.0, "COMPILE_ERROR"),  # equal: the newest is shown
    ([("WRONG_ANSWER", 2), ("SYSTEM_ERROR", 0)], 50.0, "PARTIAL"),
    ([("SYSTEM_ERROR", 4)], 0.0, "SYSTEM_ERROR"),  # no marks, even if it has test results
    ([("CANCELLED", 3), ("WRONG_ANSWER", 1)], 25.0, "PARTIAL"),
])
def test_the_best_submit_counts(db, results, score, status):
    c, s = contest(db), None
    s = session(db, c)
    for verdict, passed in results:
        result(db, submit(db, c), verdict, passed)
    card = finish(db, c)
    assert (item(card).score, item(card).status, item(card).pending) == (score, status, False)
    assert card.codingScore == round(score / 3, 1)
    assert "pendingSubmits" not in saved(db, s)


def test_one_third_is_rounded_as_before(db):
    c = contest(db)
    session(db, c)
    result(db, submit(db, c, "q0"), passed=1, total=3)
    result(db, submit(db, c, "q1"), passed=2, total=3)
    card = finish(db, c, mcqAnswers={"m0": "a", "m1": "b"})
    assert [i.score for i in card.codingBreakdown] == [33.3, 66.7, 0.0]
    assert (card.codingScore, card.mcqScore, card.totalScore) == (33.3, 50.0, 41.6)


def test_the_browser_cannot_report_marks_or_another_students_submit(db):
    c = contest(db)
    session(db, c)
    session(db, c, "eve", "eve@college.edu")
    theirs = submit(db, c, user="eve")
    result(db, theirs, "ACCEPTED", 4)
    card = finish(db, c, codingSubmissions={"q0": theirs}, codingState={
        "q0": {"status": "ACCEPTED", "bestVerdict": "ACCEPTED", "passedTestCases": 4, "totalTestCases": 4, "passPercentage": 100},
    })
    assert (card.codingScore, item(card).status) == (0.0, "ATTEMPTED")


def test_a_run_never_counts_and_nobody_waits_for_it(db):
    c = contest(db)
    s = session(db, c)
    submit(db, c, mode="RUN")
    result(db, submit(db, c, mode="RUN"), "ACCEPTED", 4)
    card = finish(db, c)
    assert (card.codingScore, card.pendingSubmits, item(card).status) == (0.0, [], "UNATTEMPTED")
    assert not saved(db, s)["submits"]


def test_the_slug_and_the_roll_number_are_the_same_question_and_student(db):
    c = contest(db)
    session(db, c)
    result(db, submit(db, c, "slug-1", user="ROLL-1"), "ACCEPTED", 4)
    assert item(finish(db, c), "q1").score == 100.0


def test_a_submit_that_an_older_api_accepted_is_found(db):
    c = contest(db)
    s = session(db, c)
    id = submit(db, c)
    db.contest_submissions.update_one({"_id": s}, {"$unset": {"submits": ""}})
    assert finish(db, c).pendingSubmits == [id]
    result(db, id, "ACCEPTED", 4)
    assert finish(db, c).codingScore == 33.3


def test_submits_before_an_admins_reset_do_not_count(db, client):
    c = contest(db)
    s = session(db, c)
    result(db, submit(db, c), "ACCEPTED", 4)
    assert client.delete(f"/api/v1/contests/{c}/submissions/{s}", headers=ADMIN).status_code == 200
    session(db, c, minutes_ago=0)
    assert finish(db, c).codingScore == 0.0


# ---------------------------------------------------------------- late results

def finish_by_button(db, c, s):
    return finish(db, c)


def finish_by_page_timer(db, c, s):
    db.contest_submissions.update_one({"_id": s}, {"$set": {"startedAt": ago(minutes=60, seconds=1)}})
    return finish(db, c, isAutoSubmitted=True, onlyIfEnded=True)


def expire(db, s):
    db.contest_submissions.update_one({"_id": s}, {"$set": {"startedAt": ago(minutes=61)}})


def finish_by_return(db, c, s):
    expire(db, s)
    return ContestService(db).start_contest_session(c, "sam", EMAIL)


def finish_by_sync(db, c, s):
    expire(db, s)
    ContestService(db).sync_contest_session(c, ContestSessionSyncRequest(studentId="sam", studentEmail=EMAIL))


def finish_by_leaderboard(db, c, s):
    expire(db, s)
    ContestService(db).get_contest_submissions(c)


def finish_by_analytics(db, c, s):
    expire(db, s)
    ContestService(db).get_contest_analytics(c)


FINISHES = [finish_by_button, finish_by_page_timer, finish_by_return, finish_by_sync, finish_by_leaderboard, finish_by_analytics]


@pytest.mark.parametrize("way", FINISHES)
def test_every_way_gives_the_same_marks_and_a_late_result_counts(db, way):
    c = contest(db)
    s = session(db, c, mcqAnswers={"m0": "a"})
    first, late = submit(db, c), submit(db, c)
    result(db, first, "WRONG_ANSWER", 1)
    result(db, submit(db, c, "q1"), "WRONG_ANSWER", 2)
    way(db, c, s)
    before = saved(db, s)
    assert (before["status"], before["pendingSubmits"]) == ("SUBMITTED", [late])
    assert (before["mcqScore"], before["codingScore"], before["totalScore"]) == (50.0, 25.0, 37.5)
    assert before["codingBreakdown"][0]["pending"] is True

    result(db, late, "ACCEPTED", 4)
    page = ContestService(db).get_contest_submissions(c)
    after = saved(db, s)
    assert (after["codingScore"], after["totalScore"], after["percentage"]) == (50.0, 50.0, 50.0)
    assert (page.submissions[0].totalScore, page.checkingCount, page.submissions[0].checking) == (50.0, 0, False)
    assert "pendingSubmits" not in after
    # Ties are decided by the time, so a late result must not change it.
    for field in ("timeSpentSeconds", "submittedAt", "mcqScore", "mcqBreakdown", "isAutoSubmitted"):
        assert after[field] == before[field], field


OPENS = {
    "finish again": lambda service, c, s, wait: service.submit_contest(c, ContestSubmitRequest(studentId="sam", studentEmail=EMAIL)),
    "start": lambda service, c, s, wait: service.start_contest_session(c, "sam", EMAIL).submission,
    "sync": lambda service, c, s, wait: service.sync_contest_session(c, ContestSessionSyncRequest(studentId="sam"))["submission"],
    "waiting page": lambda service, c, s, wait: service.get_result(c, s, wait).submission,
    "leaderboard": lambda service, c, s, wait: service.get_contest_submissions(c).submissions[0],
    "analytics": lambda service, c, s, wait: service.get_contest_analytics(c).submissions[0],
    "admin's view": lambda service, c, s, wait: service.get_candidate_submission(c, s),
}


@pytest.mark.parametrize("name", OPENS)
def test_whoever_opens_it_sees_the_late_result(db, name):
    c = contest(db)
    s = session(db, c)
    id = submit(db, c)
    assert item(finish(db, c)).status == "CHECKING"
    result(db, id, "ACCEPTED", 4)
    seen = OPENS[name](ContestService(db), c, s, [id])
    assert (seen["totalScore"] if isinstance(seen, dict) else seen.totalScore) == 16.6
    assert saved(db, s)["totalScore"] == 16.6
    # And again: nothing changes any more.
    once = saved(db, s)
    OPENS[name](ContestService(db), c, s, [id])
    assert saved(db, s) == once


def test_two_that_wait_arrive_one_after_the_other(db):
    c = contest(db)
    s = session(db, c)
    a, b = submit(db, c, "q0"), submit(db, c, "q1")
    finish(db, c)
    service = ContestService(db)
    assert service.get_result(c, s, [a, b]).changed is False
    result(db, a, passed=2)
    card = service.get_result(c, s, [a, b]).submission
    assert (card.pendingSubmits, card.codingScore) == ([b], 16.7)
    assert service.get_contest_submissions(c).checkingCount == 1
    result(db, b, "ACCEPTED", 4)
    card = service.get_result(c, s, [b]).submission
    assert (card.pendingSubmits, card.codingScore) == ([], 50.0)


def test_a_slow_update_cannot_undo_a_newer_one(db, monkeypatch):
    c = contest(db)
    s = session(db, c)
    a, b = submit(db, c, "q0"), submit(db, c, "q1")
    finish(db, c)
    result(db, a, "ACCEPTED", 4)
    mark, turns = submits.mark_coding, []

    def slow(*args):
        pending = mark(*args)
        turns.append(1)
        if len(turns) == 1:  # between reading and writing, the last result arrives and somebody opens it
            result(db, b, "ACCEPTED", 4)
            ContestService(db).get_contest_submissions(c)
        return pending
    monkeypatch.setattr(submits, "mark_coding", slow)
    assert ContestService(db).get_result(c, s, [a, b]).submission.codingScore == 66.7
    assert saved(db, s)["codingScore"] == 66.7 and "pendingSubmits" not in saved(db, s)


def test_nobody_waits_for_a_submit_that_cannot_change_the_marks(db):
    c = contest(db)
    session(db, c)
    result(db, submit(db, c), "ACCEPTED", 4)
    submit(db, c)
    assert finish(db, c).pendingSubmits == []


def test_a_repeated_try_is_still_waited_for(db):
    c = contest(db)
    s = session(db, c)
    id = submit(db, c)
    finish(db, c)
    for status in ("RUNNING", "QUEUED", "RUNNING"):
        db.submissions.update_one({"_id": id}, {"$set": {"status": status}})
        assert ContestService(db).get_result(c, s, [id]).changed is False
        assert ContestService(db).get_contest_submissions(c).submissions[0].checking is True


def test_system_error_gives_no_marks_and_the_admin_sees_who(db, client):
    c = contest(db)
    s = session(db, c)
    session(db, c, "eve", "eve@college.edu")
    result(db, submit(db, c, "q0"), passed=1)
    broken, only = submit(db, c, "q0"), submit(db, c, "q1")
    finish(db, c)
    finish(db, c, "eve", "eve@college.edu")
    for id in (broken, only):
        result(db, id, "SYSTEM_ERROR", 0, status="FAILED")
    card = finish(db, c)
    assert (item(card, "q0").score, item(card, "q0").status, item(card, "q0").systemError) == (25.0, "PARTIAL", True)
    assert (item(card, "q1").score, item(card, "q1").status) == (0.0, "SYSTEM_ERROR")
    assert saved(db, s)["systemErrors"] == ["q0", "q1"]
    page = client.get(f"/api/v1/contests/{c}/submissions?status=SYSTEM_ERROR", headers=ADMIN).json()
    assert [(row["studentId"], row["systemErrors"]) for row in page["submissions"]] == [("sam", ["q0", "q1"])]


def test_a_system_error_next_to_an_accepted_submit_is_not_reported(db):
    c = contest(db)
    s = session(db, c)
    result(db, submit(db, c), "SYSTEM_ERROR", status="FAILED")
    result(db, submit(db, c), "ACCEPTED", 4)
    assert item(finish(db, c)).systemError is False
    assert "systemErrors" not in saved(db, s)


def test_a_submit_that_will_never_finish_ends_the_waiting(db):
    c = contest(db)
    s = session(db, c)
    result(db, submit(db, c), passed=2)
    id = submit(db, c)
    finish(db, c)
    db.submissions.update_one({"_id": id}, {"$set": {"createdAt": ago(hours=5)}})
    card = ContestService(db).get_result(c, s, [id]).submission
    assert (card.pendingSubmits, item(card).score, item(card).systemError) == ([], 50.0, True)
    assert db.submissions.find_one({"_id": id})["status"] == "FAILED"


def test_a_contest_of_before_11_december_does_not_wait_for_ever(db):
    c = contest(db)
    s = session(db, c, startedAt="2026-12-10T10:00:00+00:00")
    db.submissions.insert_one({
        "_id": "stuck", "id": "stuck", "userId": "sam", "contestId": c, "questionId": "q0", "language": "python",
        "mode": "SUBMIT", "sourceCode": "", "status": "QUEUED", "createdAt": "2026-12-10T10:30:00+00:00",
    })
    ContestService(db).get_contest_submissions(c)
    assert saved(db, s)["status"] == "SUBMITTED" and "pendingSubmits" not in saved(db, s)
    assert db.submissions.find_one({"_id": "stuck"})["status"] == "QUEUED"  # left alone, as decided


def test_a_noted_submit_that_was_never_saved(db):
    c = contest(db)
    s = session(db, c, submits=[{"id": "lost", "questionId": "q0", "at": ago(minutes=1)}])
    assert finish(db, c).pendingSubmits == ["lost"]
    db.contest_submissions.update_one({"_id": s}, {"$set": {"submits.0.at": ago(minutes=11)}})
    card = finish(db, c)
    assert (card.pendingSubmits, item(card).status) == ([], "ATTEMPTED")


def test_results_of_before_this_rule_are_never_changed(db):
    c = contest(db)
    old = {
        "status": "SUBMITTED", "totalScore": 12.3, "percentage": 12.3, "codingScore": 24.6, "timeSpentSeconds": 77,
        "submissionId": "x", "submittedAt": ago(days=1), "mcqBreakdown": [], "codingSubmissions": {"q0": "x"},
        "codingBreakdown": [{"questionId": "q0", "title": "Q0", "difficulty": "EASY", "status": "WRONG_ANSWER"}],
    }
    s = session(db, c, **old)
    result(db, submit_directly(db, c), "ACCEPTED", 4)
    submit_directly(db, c)
    before = saved(db, s)
    for name, open_it in OPENS.items():
        seen = open_it(ContestService(db), c, s, [])
        assert (seen["totalScore"] if isinstance(seen, dict) else seen.totalScore) == 12.3, name
    assert saved(db, s) == before


def submit_directly(db, contest_id):
    id = uuid.uuid4().hex
    db.submissions.insert_one({
        "_id": id, "id": id, "userId": "sam", "contestId": contest_id, "questionId": "q0", "language": "python",
        "mode": "SUBMIT", "sourceCode": "", "status": "QUEUED", "createdAt": ago(minutes=1),
    })
    return id


# ---------------------------------------------------------------- the lock

@pytest.mark.parametrize("mode", ["SUBMIT", "RUN"])
@pytest.mark.parametrize("seconds_over, accepted", [(-30, True), (3, True), (7, False)])
def test_code_is_accepted_until_5_seconds_after_the_students_end(db, client, mode, seconds_over, accepted):
    from app.auth.service import AuthService

    sam_headers = auth_headers(AuthService(db).create_session("sam"))
    c = contest(db)
    session(db, c, startedAt=ago(minutes=60, seconds=seconds_over))
    answer = client.post("/api/v1/submissions", json={
        "questionId": "q0", "language": "python", "mode": mode, "sourceCode": "x", "userId": "sam", "contestId": c,
    }, headers=sam_headers)
    assert answer.status_code == (202 if accepted else 403), answer.text
    assert db.submissions.count_documents({}) == accepted
    if not accepted:
        assert "over" in answer.json()["detail"] and "again" not in answer.json()["detail"]


@pytest.mark.parametrize("fields", [
    {"endTime": ago(seconds=20)}, {"status": "COMPLETED", "endedAt": ago(seconds=20)}, {"status": "ARCHIVED"},
    {"status": "DRAFT"},
])
def test_code_is_refused_when_the_contest_itself_is_over(db, fields):
    c = contest(db, **fields)
    session(db, c)
    with pytest.raises(submits.ContestClosed):
        submit(db, c)


def test_nothing_is_accepted_after_the_finish(db):
    c = contest(db)
    s = session(db, c)
    finish(db, c, mcqAnswers={"m0": "b"})
    before = saved(db, s)
    for mode in ("SUBMIT", "RUN"):
        with pytest.raises(submits.ContestClosed):
            submit(db, c, mode=mode)
    answer = ContestService(db).sync_contest_session(c, ContestSessionSyncRequest(
        studentId="sam", isDelta=True, mcqDelta={"questionId": "m0", "selectedOptionId": "a"},
    ))
    assert answer["alreadySubmitted"] is True
    assert finish(db, c, mcqAnswers={"m0": "a", "m1": "a"}).mcqScore == 0.0
    assert saved(db, s) == before


@pytest.mark.parametrize("seconds_over, score", [(3, 50.0), (7, 0.0)])
def test_answers_that_come_with_the_finish_count_until_5_seconds_after_the_end(db, seconds_over, score):
    c = contest(db)
    session(db, c, startedAt=ago(minutes=60, seconds=seconds_over))
    card = finish(db, c, mcqAnswers={"m0": "a"}, isAutoSubmitted=True)
    assert (card.mcqScore, card.timeSpentSeconds) == (score, 3600)


@pytest.mark.parametrize("way", [finish_by_button, finish_by_return, finish_by_leaderboard])
def test_the_time_ends_with_the_contests_window(db, way):
    c = contest(db, endTime=ago(minutes=20))
    s = session(db, c, minutes_ago=50, timeSpentSeconds=2900)
    way(db, c, s) if way is not finish_by_button else finish(db, c, timeSpentSeconds=3600, isAutoSubmitted=True)
    # The other two ways start 61 minutes ago, see expire().
    expected = 1800 if way is finish_by_button else 2460
    assert abs(saved(db, s)["timeSpentSeconds"] - expected) <= 1


def test_a_late_sync_saves_nothing(db):
    c = contest(db)
    s = session(db, c, startedAt=ago(minutes=60, seconds=7), mcqAnswers={"m0": "b"})
    answer = ContestService(db).sync_contest_session(c, ContestSessionSyncRequest(
        studentId="sam", isDelta=True, mcqDelta={"questionId": "m0", "selectedOptionId": "a"},
    ))
    assert answer["timeExpired"] is True
    assert (saved(db, s)["mcqScore"], saved(db, s)["mcqAnswers"]) == (0.0, {"m0": "b"})


def test_a_submit_at_the_very_end_counts(db):
    c = contest(db)
    s = session(db, c, startedAt=ago(minutes=60, seconds=2))
    id = submit(db, c)
    expire_only_the_grace = datetime.fromisoformat(saved(db, s)["startedAt"]) - timedelta(seconds=10)
    db.contest_submissions.update_one({"_id": s}, {"$set": {"startedAt": expire_only_the_grace.isoformat()}})
    ContestService(db).get_contest_submissions(c)
    assert saved(db, s)["pendingSubmits"] == [id]


def test_more_time_from_the_admin(db, client):
    from app.auth.service import AuthService

    sam_headers = auth_headers(AuthService(db).create_session("sam"))
    c = contest(db)
    session(db, c, minutes_ago=61)
    ContestService(db).update_contest(c, ContestUpdate(durationMinutes=90))
    sync = client.post(f"/api/v1/contests/{c}/sync", json={"studentId": "sam"}, headers=sam_headers).json()
    left = datetime.fromisoformat(sync["endsAt"]) - datetime.fromisoformat(sync["serverNow"])
    assert timedelta(minutes=28) < left < timedelta(minutes=30)
    body = {"studentId": "sam", "studentEmail": EMAIL, "isAutoSubmitted": True}
    early = client.post(f"/api/v1/contests/{c}/submit", json={**body, "onlyIfEnded": True}, headers=sam_headers)
    assert early.status_code == 409 and early.json()["detail"]["endsAt"] == sync["endsAt"]
    submit(db, c)
    # The page of before does not ask for this and still finishes.
    assert client.post(f"/api/v1/contests/{c}/submit", json=body, headers=sam_headers).status_code == 200


def test_an_admin_who_completes_and_opens_a_contest_again(db):
    c, service = contest(db), ContestService(db)
    s = session(db, c)
    id = submit(db, c)
    service.update_contest(c, ContestUpdate(status="COMPLETED"))
    ended = db.contests.find_one({"_id": c})["endedAt"]
    service.update_contest(c, ContestUpdate(status="ARCHIVED", title="New"))
    assert db.contests.find_one({"_id": c})["endedAt"] == ended  # still the first moment
    service.update_contest(c, ContestUpdate(status="PUBLISHED"))
    assert db.contests.find_one({"_id": c})["endedAt"] is None
    submit(db, c, "q1")

    db.contests.update_one({"_id": c}, {"$set": {"status": "COMPLETED", "endedAt": ago(seconds=6)}})
    card = service.start_contest_session(c, "sam", EMAIL)
    assert card.alreadySubmitted and id in saved(db, s)["pendingSubmits"]


def test_a_student_without_a_session_is_not_locked_out(db):
    c = contest(db)
    assert submit(db, c)


def test_a_submit_that_could_not_be_saved_or_sent(db, monkeypatch):
    c = contest(db)
    s = session(db, c)
    with monkeypatch.context() as patch:
        patch.setattr(type(db.submissions), "insert_one", lambda *a, **k: 1 / 0)
        with pytest.raises(ZeroDivisionError):
            submit(db, c)
    assert saved(db, s)["submits"] == []

    class Down(MemorySubmissionQueue):
        def enqueue(self, *args, **kwargs):
            raise QueueError("down")
    with pytest.raises(QueueError):
        SubmissionService(db, Down()).create_submission(SubmissionCreateRequest(
            questionId="q0", language="python", mode="SUBMIT", sourceCode="x", userId="sam", contestId=c,
        ))
    card = finish(db, c)
    assert (card.pendingSubmits, item(card).systemError) == ([], True)


def test_one_broken_session_does_not_stop_the_others(db):
    c = contest(db)
    session(db, c, minutes_ago=70, mcqQuestions=[{"id": ["broken"]}])
    good = session(db, c, "eve", "eve@college.edu", minutes_ago=70)
    ContestService(db).get_contest_submissions(c)
    assert saved(db, good)["status"] == "SUBMITTED"


def test_finishing_a_contest_is_not_activity(db):
    c = contest(db)
    session(db, c)
    id = submit(db, c)
    SubmissionService(db, MemorySubmissionQueue()).update_submission_status(
        id, SubmissionStatus.COMPLETED, SubmissionVerdict.ACCEPTED
    )
    finish(db, c)
    assert db.user_activities.count_documents({}) == 0


def test_unknown_result_is_404(client, db):
    c = contest(db)
    assert client.get(f"/api/v1/contests/{c}/results/nope").status_code == 404


# ---------------------------------------------------------------- races, on a real MongoDB

@pytest.fixture
def real_db():
    from pymongo import MongoClient
    uri = os.environ.get("ZAP_TEST_MONGODB_URI")
    if not uri:
        pytest.skip("ZAP_TEST_MONGODB_URI is not set")
    client, name = MongoClient(uri), f"finish_{uuid.uuid4().hex}"
    yield prepare(client[name])
    client.drop_database(name)


def at_once(*calls):
    barrier = Barrier(len(calls))

    def run(call):
        barrier.wait()
        try:
            return call()
        except submits.ContestClosed as closed:
            return closed
    with ThreadPoolExecutor(len(calls)) as pool:
        return [f.result() for f in [pool.submit(run, call) for call in calls]]


def test_race_of_a_submit_an_answer_and_two_finishes(real_db):
    db, c = real_db, contest(real_db)
    seen = set()
    for n in range(150):
        student = (f"u{n}", f"u{n}@college.edu")
        s = session(db, c, *student)
        sync = ContestSessionSyncRequest(
            studentId=student[0], isDelta=True, mcqDelta={"questionId": "m0", "selectedOptionId": "a"},
        )
        # Without the random delays the Submit is always first on some machines.
        code, synced, one, two = at_once(*[lambda call=call: time.sleep(random.uniform(0, 0.01)) or call() for call in (
            lambda: submit(db, c, user=student[0]),
            lambda: ContestService(db).sync_contest_session(c, sync),
            lambda: finish(db, c, *student),
            lambda: finish(db, c, *student),
        )])
        assert one == two == finish(db, c, *student)
        accepted, answer_saved = isinstance(code, str), synced["status"] == "SYNCED"
        # Accepted means it counts, refused means it was not saved. Nothing in between.
        assert one.pendingSubmits == ([code] if accepted else []), n
        assert db.submissions.count_documents({"userId": student[0]}) == accepted
        assert one.mcqScore == (50.0 if answer_saved else 0.0), n
        if accepted:
            result(db, code, "ACCEPTED", 4)
            assert finish(db, c, *student).codingScore == 33.3
        seen.add((accepted, answer_saved))
        assert saved(db, s)["status"] == "SUBMITTED"
    assert len(seen) > 1, seen  # it was a race


def test_race_of_late_results_and_everybody_who_opens(real_db):
    db, c = real_db, contest(real_db)
    service = ContestService(db)
    for n in range(60):
        student = (f"u{n}", f"u{n}@college.edu")
        s = session(db, c, *student)
        ids = [submit(db, c, f"q{q}", user=student[0]) for q in (0, 0, 1, 2)]
        verdicts = [("WRONG_ANSWER", 1), ("WRONG_ANSWER", 3), ("ACCEPTED", 4), ("SYSTEM_ERROR", 0)]
        saves = [lambda id=id, v=v: result(db, id, *v) for id, v in zip(ids, verdicts)]
        random.shuffle(saves)
        at_once(
            *saves,
            lambda: finish(db, c, *student),
            *[lambda: finish(db, c, *student)] * 2,
            *[lambda: service.get_contest_submissions(c)] * 2,
        )
        service.get_contest_submissions(c)
        end = saved(db, s)
        assert [i["score"] for i in end["codingBreakdown"]] == [75.0, 100.0, 0.0], n
        assert end["codingScore"] == 58.3 and "pendingSubmits" not in end and end["systemErrors"] == ["q2"]


def test_race_of_the_admins_opening_many_expired_sessions(real_db):
    db, c = real_db, contest(real_db)
    ids = {}
    for n in range(40):
        s = session(db, c, f"u{n}", f"u{n}@college.edu")
        ids[s] = submit(db, c, user=f"u{n}")
        expire(db, s)
    at_once(*[lambda: ContestService(db).get_contest_submissions(c)] * 4)
    for s, id in ids.items():
        assert saved(db, s)["pendingSubmits"] == [id]
