"""The Submits of a contest: which ones are accepted, which ones count, and their marks.

Every way to finish a contest, and every later update, uses mark_coding(), so all give the same
marks. A Submit counts if the server accepted it before the student's end, however long it runs.
For each question the best one counts: accepted first, then most hidden tests passed.

Three fields of a contest session (collection contest_submissions) belong to this file:
  submits         every accepted Submit: {id, questionId, at}. Written before the submission itself
                  is saved, so a finish at the same moment knows about it.
  pendingSubmits  ids of Submits that can still change the marks. Only there while there are any.
  systemErrors    questions where a system error may have cost marks. Only there if there are any.
"""
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from app.contests.models import CodingReviewItem, ContestStatus
from app.submissions.models import Submission, SubmissionMode, SubmissionStatus, SubmissionVerdict
from app.submissions.service import TOO_OLD_AGE, TOO_OLD_RULE_START, SubmissionService

logger = logging.getLogger(__name__)

# For a slow network: how long after the end the API still takes answers and code.
GRACE = timedelta(seconds=5)
# A Submit that was accepted but is still not saved after this time will never be.
_NEVER_SAVED_AFTER = timedelta(minutes=10)
CLOSED = (ContestStatus.COMPLETED.value, ContestStatus.ARCHIVED.value)

_FINISHED = (SubmissionStatus.COMPLETED.value, SubmissionStatus.FAILED.value)
_NO_MARKS = (SubmissionVerdict.SYSTEM_ERROR.value, SubmissionVerdict.CANCELLED.value)


class ContestClosed(Exception):
    """The student's time is over, or the contest is already finished."""


def _get(source: Any, key: str) -> Any:
    return source.get(key) if isinstance(source, dict) else getattr(source, key, None)


def parse_time(text: Optional[str]) -> Optional[datetime]:
    if not text:
        return None
    try:
        time = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        logger.error("Not a time: %r", text)
        return None
    return time if time.tzinfo else time.replace(tzinfo=timezone.utc)


def _duration(contest: Any) -> timedelta:
    return timedelta(minutes=_get(contest, "durationMinutes") or 90)


def session_end(contest: Any, session: Any) -> Optional[datetime]:
    """The end for this student by the server's clock: the own time limit, the contest's window
    or the moment an admin ended the contest, whichever is first. It is worked out from the
    contest each time, so a longer or shorter time limit also applies to running sessions."""
    started = parse_time(_get(session, "startedAt"))
    ends = [
        started + _duration(contest) if started else None,
        parse_time(_get(contest, "endTime")),
        parse_time(_get(contest, "endedAt")),
    ]
    return min((end for end in ends if end), default=None)


# ---------------------------------------------------------------- accepting code

def accept(db: Any, submission: Submission, student_ids: Iterable[str]) -> None:
    """Raises ContestClosed if the student may not send code to this contest any more. A Submit
    is also noted in the session, in the same update as the check. So a finish at the same
    moment either knows this Submit, or the Submit is refused."""
    contest = db.contests.find_one(
        {"$or": [{"_id": submission.contestId}, {"id": submission.contestId}, {"slug": submission.contestId}]},
        {"id": 1, "status": 1, "durationMinutes": 1, "endTime": 1, "endedAt": 1},
    )
    if not contest:
        return
    now = datetime.now(timezone.utc)
    ends = [parse_time(contest.get("endTime")), parse_time(contest.get("endedAt"))]
    is_open = (
        contest.get("status") != ContestStatus.DRAFT.value
        and not (contest.get("status") in CLOSED and not contest.get("endedAt"))
        and all(now <= end + GRACE for end in ends if end)
    )
    if not is_open:
        raise ContestClosed()

    student: List[Dict[str, Any]] = [{"studentId": {"$in": sorted(set(student_ids))}}]
    if submission.userEmail:
        student.append({"studentEmail": submission.userEmail.lower()})
    session = {"contestId": str(contest.get("id") or contest["_id"]), "$or": student}
    running = {
        **session,
        "status": "IN_PROGRESS",
        "startedAt": {"$gte": (now - GRACE - _duration(contest)).isoformat()},
    }
    if submission.mode == SubmissionMode.SUBMIT:
        entry = {"id": submission.id, "questionId": submission.questionId, "at": now.isoformat()}
        found = db.contest_submissions.update_one(
            running, {"$push": {"submits": entry}, "$set": {"updatedAt": now.isoformat()}}
        ).matched_count
    else:
        found = db.contest_submissions.find_one(running, {"_id": 1})
    if found:
        return
    if db.contest_submissions.find_one(session, {"_id": 1}):
        raise ContestClosed()
    # Refusing could lock out a student whose account does not match the session.
    logger.warning("Submission %s: no session in contest %s", submission.id, submission.contestId)


def take_back(db: Any, submission: Submission) -> None:
    """For a Submit that was accepted but could not be saved."""
    db.contest_submissions.update_one(
        {"contestId": submission.contestId, "status": "IN_PROGRESS", "submits.id": submission.id},
        {"$pull": {"submits": {"id": submission.id}}, "$set": {"updatedAt": datetime.now(timezone.utc).isoformat()}},
    )


# ---------------------------------------------------------------- reading results

def _count(*conditions: Dict[str, Any]) -> Dict[str, Any]:
    return {"$size": {"$filter": {
        "input": {"$ifNull": ["$testResults", []]}, "as": "t", "cond": {"$and": list(conditions)},
    }}}


_HIDDEN = {"$eq": ["$$t.visibility", "HIDDEN"]}
# Counted in the database, so no code and no test results are transferred.
_SMALL = {
    "questionId": 1, "status": 1, "verdict": 1, "createdAt": 1, "submittedAt": 1, "timeSpentSeconds": 1,
    "tests.total": 1, "tests.passed": 1,
    "results": {"$size": {"$ifNull": ["$testResults", []]}},
    "hidden": _count(_HIDDEN),
    "hiddenPassed": _count(_HIDDEN, {"$eq": ["$$t.passed", True]}),
}


def load(db: Any, ids: Iterable[str], also: Iterable[Dict[str, Any]] = ()) -> Dict[str, Dict[str, Any]]:
    """The Submits with these ids, and those that match a filter in also, by id. One read, however
    many students. A Submit that nobody will finish any more is ended here (fail_if_too_old)."""
    if db is None:
        return {}
    match = {"$or": [{"_id": {"$in": list(ids)}}, *also]}
    found = {str(d["_id"]): d for d in db.submissions.aggregate([{"$match": match}, {"$project": _SMALL}])}

    old = (datetime.now(timezone.utc) - TOO_OLD_AGE).isoformat()
    for id, submit in found.items():
        if submit["status"] in _FINISHED or submit["createdAt"] >= old:
            continue
        service = SubmissionService(db)
        saved = service.get_submission(id)
        if saved:
            saved = service.fail_if_too_old(saved)
            submit.update(status=saved.status.value, verdict=saved.verdict.value if saved.verdict else None)
        if submit["status"] not in _FINISHED and submit["createdAt"] < TOO_OLD_RULE_START:
            # These stay as they are in the database, so the contest must not wait for them.
            submit.update(status=SubmissionStatus.FAILED.value, verdict=SubmissionVerdict.SYSTEM_ERROR.value)
    return found


def find_submits(
    db: Any, contest: Any, session: Dict[str, Any], questions: List[Dict[str, Any]], student_ids: Iterable[str],
) -> Tuple[List[Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """All Submits that count for this session, and their results. Besides the noted ones it
    searches for Submits that an API from before this rule accepted."""
    now = datetime.now(timezone.utc)
    end = session_end(contest, session)
    created = {"$lte": (min(now, end + GRACE) if end else now).isoformat()}
    if session.get("startedAt"):
        # Not those of an attempt that an admin has reset.
        created["$gte"] = session["startedAt"]
    ids = sorted({i for i in student_ids if i})
    mine = {"contestId": _get(contest, "id"), "mode": SubmissionMode.SUBMIT.value, "createdAt": created}

    submits = {s["id"]: s for s in session.get("submits") or []}
    results = load(db, submits, [
        {**mine, "userId": {"$in": ids}},
        {**mine, "userEmail": {"$in": [i for i in ids if "@" in i]}},
    ])
    for id, result in results.items():
        submits.setdefault(id, {"id": id, "questionId": result["questionId"], "at": result["createdAt"]})

    names = {name: q["id"] for q in questions for name in (q.get("slug"), q["id"]) if name}
    resolved = [{**s, "questionId": names.get(s["questionId"], s["questionId"])} for s in submits.values()]
    return sorted(resolved, key=lambda s: (s["at"], s["id"])), results


def may_have_news(db: Any, ids: List[str]) -> bool:
    """One small read for a page that waits. False: all of these are still waiting or running."""
    old = (datetime.now(timezone.utc) - TOO_OLD_AGE).isoformat()
    still_waiting = db.submissions.count_documents(
        {"_id": {"$in": ids}, "status": {"$nin": list(_FINISHED)}, "createdAt": {"$gte": old}}
    )
    return still_waiting < len(ids)


# ---------------------------------------------------------------- marks

def _score(submit: Dict[str, Any]) -> Tuple[float, str, int, int]:
    """Marks in percent, label, passed and all tests of one finished Submit. Only hidden tests
    give marks."""
    verdict = submit.get("verdict")
    if verdict in _NO_MARKS:
        return 0.0, verdict, 0, submit["hidden"]
    if submit["results"]:
        passed, total = submit["hiddenPassed"], submit["hidden"]
        if total == 0:
            return 0.0, verdict or "SUBMITTED", 0, 0
    else:
        tests = submit.get("tests") or {}
        passed, total = tests.get("passed") or 0, tests.get("total") or 0
        if verdict == SubmissionVerdict.ACCEPTED.value:
            return 100.0, verdict, passed if total else 1, total or 1
        if total == 0:
            return 0.0, verdict or "FAILED", 0, 0
    score = round((passed / total) * 100, 1)
    if score == 100.0:
        return score, "ACCEPTED", passed, total
    return score, "PARTIAL" if score > 0.0 else verdict or "FAILED", passed, total


def _quality(submit: Dict[str, Any]) -> Tuple[Any, ...]:
    verdict = submit.get("verdict")
    score, _, passed, _ = _score(submit)
    # All Submits of a question have the same hidden tests, so the marks give the order "accepted,
    # then most hidden tests passed". The rest only chooses what is shown, for example not
    # "System error" if there is a result.
    return (
        score, verdict == SubmissionVerdict.ACCEPTED.value, passed,
        verdict not in _NO_MARKS, submit["createdAt"], submit["_id"],
    )


def mark_coding(
    items: List[CodingReviewItem], submits: List[Dict[str, Any]], results: Dict[str, Dict[str, Any]],
) -> List[str]:
    """Writes the marks of every question that has a Submit into items. Returns the ids that can
    still change them. The marks come only from submits and results, so running it again changes
    nothing."""
    never_saved = (datetime.now(timezone.utc) - _NEVER_SAVED_AFTER).isoformat()
    pending: List[str] = []
    for item in items:
        mine = [s for s in submits if s["questionId"] == item.questionId]
        if not mine:
            continue
        saved = [results[s["id"]] for s in mine if s["id"] in results]
        finished = [r for r in saved if r["status"] in _FINISHED]
        waiting = [
            s["id"] for s in mine
            if (results[s["id"]]["status"] not in _FINISHED if s["id"] in results else s["at"] > never_saved)
        ]
        best = max(finished, key=_quality, default=None)
        score, status, passed, total = _score(best) if best else (0.0, "ATTEMPTED", 0, 0)
        if score == 100.0:
            waiting = []
        shown = best or (saved[-1] if saved else {})
        item.submissionId = shown.get("_id")
        item.status = "CHECKING" if waiting and not best else status
        item.score = item.percentage = score
        item.passedTestCases, item.totalTestCases = passed, total
        item.submittedAt = shown.get("submittedAt") or shown.get("createdAt") or item.submittedAt
        item.timeSpentSeconds = shown.get("timeSpentSeconds") or item.timeSpentSeconds
        item.pending = bool(waiting)
        item.systemError = score < 100.0 and any(
            r.get("verdict") == SubmissionVerdict.SYSTEM_ERROR.value for r in finished
        )
        pending += waiting
    return pending


def totals(
    items: List[CodingReviewItem], coding_count: int, mcq_percentage: float, has_mcq: bool, has_coding: bool,
) -> Dict[str, Any]:
    """The fields of the session that depend on the coding marks. Each section counts half."""
    # Not sum(): it adds more exactly, and marks like 53.45 would be rounded differently than before.
    added = 0.0
    for item in items:
        added += item.score
    coding = round(added / coding_count, 1) if coding_count > 0 else 0.0
    if has_mcq and has_coding:
        overall = round((mcq_percentage + coding) / 2, 1)
    else:
        overall = mcq_percentage if has_mcq else coding if has_coding else 0.0
    return {
        "codingScore": coding,
        "totalScore": overall,
        "percentage": overall,
        "codingProblemsAttempted": sum(item.status != "UNATTEMPTED" for item in items),
    }
