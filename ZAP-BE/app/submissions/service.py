from __future__ import annotations
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, List, Optional, Tuple, TypeVar

from app.submissions.models import (
    Submission,
    SubmissionCreateRequest,
    SubmissionMode,
    SubmissionStatus,
    SubmissionSummary,
    SubmissionTestsSummary,
    SubmissionVerdict,
)
from app.submissions.queue import QueueError, get_queue_for_env

logger = logging.getLogger(__name__)

AnySubmission = TypeVar("AnySubmission", Submission, SubmissionSummary)

_UNFINISHED = [SubmissionStatus.QUEUED.value, SubmissionStatus.RUNNING.value]
RUN_TTL = timedelta(hours=24)
DEFAULT_LIST_LIMIT = 20
MAX_LIST_LIMIT = 50

# "Far too old", see fail_if_too_old. Cloud Tasks tries for 2 hours, and both judges take over
# a submission without a sign of life after 120 seconds at most.
TOO_OLD_AGE = timedelta(hours=4)
_TOO_OLD_SILENCE = timedelta(seconds=120)
# Older ones are left alone. The user decided that for the 64 of 10 December 2026.
TOO_OLD_RULE_START = "2026-12-11T00:00:00+00:00"

_SUMMARY_PROJECTION = {
    "_id": 0,
    "id": 1,
    "userId": 1,
    "userEmail": 1,
    "contestId": 1,
    "questionId": 1,
    "language": 1,
    "mode": 1,
    "status": 1,
    "verdict": 1,
    "executionTimeMs": 1,
    "memoryUsedBytes": 1,
    "tests": 1,
    "createdAt": 1,
    "submittedAt": 1,
    "timeSpentSeconds": 1,
}

_SANITIZE_HIDDEN_STAGE = {
    "$set": {
        "testResults": {
            "$cond": {
                "if": {"$isArray": "$testResults"},
                "then": {
                    "$map": {
                        "input": "$testResults",
                        "as": "tr",
                        "in": {
                            "$cond": {
                                "if": {
                                    "$eq": [
                                        {"$ifNull": ["$$tr.visibility", "PUBLIC"]},
                                        "HIDDEN",
                                    ]
                                },
                                "then": {
                                    "id": {"$ifNull": ["$$tr.id", ""]},
                                    "visibility": "HIDDEN",
                                    "passed": {"$ifNull": ["$$tr.passed", False]},
                                    "status": {"$ifNull": ["$$tr.status", ""]},
                                    "executionTimeMs": {"$ifNull": ["$$tr.executionTimeMs", 0]},
                                },
                                "else": "$$tr",
                            }
                        },
                    }
                },
                "else": "$$REMOVE",
            }
        }
    }
}


def _sanitize_hidden_memory(results: list) -> list:
    sanitized = []
    for tr in results:
        is_dict = isinstance(tr, dict)
        vis = tr.get("visibility") if is_dict else getattr(tr, "visibility", None)
        if vis == "HIDDEN":
            sanitized.append({
                "id": tr.get("id", "") if is_dict else getattr(tr, "id", ""),
                "visibility": "HIDDEN",
                "passed": tr.get("passed", False) if is_dict else getattr(tr, "passed", False),
                "status": tr.get("status", "") if is_dict else getattr(tr, "status", ""),
                "executionTimeMs": tr.get("executionTimeMs", 0) if is_dict else getattr(tr, "executionTimeMs", 0),
            })
        else:
            sanitized.append(tr)
    return sanitized


class SubmissionService:
    # Shared by every caller of the playground fallback, so it is not one user's history.
    _SHARED_USER_IDS = {"guest-playground"}
    _ABANDONED_RUN_AGE = timedelta(minutes=10)

    def __init__(self, db, queue=None, environment: str = "production"):
        self.db = db
        self.environment = environment
        self.queue = queue if queue is not None else get_queue_for_env(environment)
        self._memory_store: dict[str, dict] = {}

    def _get_collection(self):
        if self.db is not None and hasattr(self.db, "submissions"):
            return self.db.submissions
        return None

    def _resolve_create_user(
        self, req: SubmissionCreateRequest, auth_user: Optional[Any]
    ) -> Tuple[str, Optional[str], List[str]]:
        if auth_user is not None:
            uid = str(getattr(auth_user, "id", "") or str(uuid.uuid4()))
            email = getattr(auth_user, "email", None)
            sid = getattr(auth_user, "studentId", None)
            student_ids = [i for i in (uid, sid) if i]
            return uid, email, student_ids

        raw_user_id = (req.userId or "").strip()
        user_id = raw_user_id or str(uuid.uuid4())
        user_email = None
        student_ids = [raw_user_id] if raw_user_id else []
        users_coll = getattr(self.db, "users", None) if self.db is not None else None
        if users_coll is not None and raw_user_id:
            user_doc = users_coll.find_one(
                {
                    "$or": [
                        {"_id": raw_user_id},
                        {"id": raw_user_id},
                        {"email": raw_user_id.lower()},
                        {"studentId": raw_user_id},
                    ]
                },
                {"_id": 1, "id": 1, "email": 1, "studentId": 1},
            )
            if user_doc:
                user_id = user_doc.get("id") or user_doc.get("_id")
                user_email = user_doc.get("email")
                student_ids += [i for i in (user_id, user_doc.get("studentId")) if i]
        return user_id, user_email, student_ids

    def _enqueue_submission(self, submission: Submission) -> None:
        try:
            self.queue.enqueue({
                "submissionId": submission.id,
                "questionId": submission.questionId,
                "language": submission.language,
                "mode": submission.mode.value,
                "createdAt": submission.createdAt,
                "submittedAt": submission.submittedAt,
                "timeSpentSeconds": submission.timeSpentSeconds,
                "environment": self.environment,
            })
        except Exception as exc:
            # Do not leave a submission QUEUED forever if the DB write succeeded
            # but Cloud Tasks rejected the enqueue request.
            current = self.update_submission_status(
                submission_id=submission.id,
                status=SubmissionStatus.FAILED,
                verdict=SubmissionVerdict.SYSTEM_ERROR,
                error_message=f"Failed to enqueue submission: {exc}",
                only_if={"status": SubmissionStatus.QUEUED.value},
            )
            if current and current.status != SubmissionStatus.FAILED:
                logger.warning("Submission %s was sent, but without an answer: %s", submission.id, exc)
                return
            raise QueueError(f"Failed to enqueue submission: {exc}") from exc

    def create_submission(
        self, req: SubmissionCreateRequest, user: Optional[Any] = None
    ) -> Submission:
        """Saves a submission and sends it to the judge. Passing the already-authenticated
        `user` avoids a second `users` collection read."""
        self.queue.check()
        user_id, user_email, student_ids = self._resolve_create_user(req, user)

        created_dt = datetime.now(timezone.utc)
        now_iso = created_dt.isoformat()
        submitted_at = req.submittedAt or now_iso
        # Custom input is strictly restricted to RUN mode; SUBMIT evaluates official tests only.
        custom_input = req.customInput if req.mode == SubmissionMode.RUN else None
        # Real BSON Date only for RUNs so MongoDB TTL removes them after 24 hours.
        expires_at = created_dt + RUN_TTL if req.mode == SubmissionMode.RUN else None

        submission = Submission(
            userId=user_id,
            userEmail=user_email,
            contestId=req.contestId,
            questionId=req.questionId,
            language=req.language,
            mode=req.mode,
            sourceCode=req.sourceCode,
            customInput=custom_input,
            status=SubmissionStatus.QUEUED,
            createdAt=now_iso,
            submittedAt=submitted_at,
            timeSpentSeconds=req.timeSpentSeconds,
            expiresAt=expires_at,
        )

        doc = submission.model_dump()
        doc["_id"] = submission.id
        if submission.mode == SubmissionMode.RUN and expires_at is not None:
            doc["expiresAt"] = expires_at
        else:
            doc.pop("expiresAt", None)

        coll = self._get_collection()
        if coll is not None:
            if submission.contestId:
                from app.contests import submits
                submits.accept(self.db, submission, student_ids)
            try:
                coll.insert_one(doc)
            except Exception:
                if submission.contestId and submission.mode == SubmissionMode.SUBMIT:
                    submits.take_back(self.db, submission)
                raise
        else:
            self._memory_store[submission.id] = doc

        if submission.mode == SubmissionMode.RUN and coll is not None:
            self._discard_older_runs(coll, submission)

        self._enqueue_submission(submission)
        return submission

    def _discard_older_runs(self, coll, latest: Submission) -> None:
        """Delete this user's earlier finished/abandoned Run records; Submits are never touched."""
        if latest.userId in self._SHARED_USER_IDS:
            return
        abandoned_before = (datetime.now(timezone.utc) - self._ABANDONED_RUN_AGE).isoformat()
        try:
            coll.delete_many({
                "userId": latest.userId,
                "questionId": latest.questionId,
                "contestId": latest.contestId,
                "mode": SubmissionMode.RUN.value,
                "_id": {"$ne": latest.id},
                "$or": [
                    {"status": {"$in": [SubmissionStatus.COMPLETED.value, SubmissionStatus.FAILED.value]}},
                    {"createdAt": {"$lt": abandoned_before}},
                ],
            })
        except Exception:
            logger.warning("Could not discard older runs", exc_info=True)

    def get_submission(
        self,
        submission_id: str,
        include_hidden: bool = False,
        include_code: bool = True,
    ) -> Optional[Submission]:
        coll = self._get_collection()
        if coll is not None:
            if include_hidden:
                projection = None if include_code else {"sourceCode": 0}
                doc = coll.find_one({"$or": [{"_id": submission_id}, {"id": submission_id}]}, projection)
            else:
                pipeline: list[dict[str, Any]] = [
                    {"$match": {"$or": [{"_id": submission_id}, {"id": submission_id}]}},
                    _SANITIZE_HIDDEN_STAGE,
                ]
                if not include_code:
                    pipeline.append({"$project": {"sourceCode": 0}})
                docs = list(coll.aggregate(pipeline))
                doc = docs[0] if docs else None
            if doc:
                doc.pop("_id", None)
                return Submission(**doc)
            return None

        doc = self._memory_store.get(submission_id)
        if not doc:
            return None
        clean = dict(doc)
        clean.pop("_id", None)
        if not include_code:
            clean.pop("sourceCode", None)
        if not include_hidden and clean.get("testResults"):
            clean["testResults"] = _sanitize_hidden_memory(clean["testResults"])
        return Submission(**clean)

    def _resolve_list_filters(
        self,
        user_id: Optional[str],
        question_id: Optional[str],
        mode: Optional[SubmissionMode],
        contest_id: Optional[str],
        auth_user: Optional[Any],
    ) -> Tuple[dict[str, Any], list[str], list[str]]:
        query: dict[str, Any] = {}
        user_match_ids: list[str] = []
        if user_id:
            raw_uid = user_id.strip()
            user_match_ids.append(raw_uid)
            if auth_user is not None and raw_uid in {
                str(getattr(auth_user, "id", "") or ""),
                str(getattr(auth_user, "email", "") or ""),
                str(getattr(auth_user, "studentId", "") or ""),
            }:
                for val in (getattr(auth_user, "id", None), getattr(auth_user, "email", None), getattr(auth_user, "studentId", None)):
                    if val and str(val) not in user_match_ids:
                        user_match_ids.append(str(val))
            else:
                users_coll = getattr(self.db, "users", None) if self.db is not None else None
                if users_coll is not None:
                    user_doc = users_coll.find_one(
                        {
                            "$or": [
                                {"_id": raw_uid},
                                {"id": raw_uid},
                                {"email": raw_uid.lower()},
                                {"studentId": raw_uid},
                            ]
                        },
                        {"_id": 1, "id": 1, "email": 1, "studentId": 1},
                    )
                    if user_doc:
                        for val in (user_doc.get("id") or user_doc.get("_id"), user_doc.get("email"), user_doc.get("studentId")):
                            if val and str(val) not in user_match_ids:
                                user_match_ids.append(str(val))
            query["$or"] = [
                {"userId": {"$in": user_match_ids}},
                {"userEmail": {"$in": [uid.lower() for uid in user_match_ids if "@" in uid]}},
            ]

        q_match_ids: list[str] = []
        if question_id:
            raw_qid = question_id.strip()
            q_match_ids.append(raw_qid)
            questions_coll = getattr(self.db, "questions", None) if self.db is not None else None
            if questions_coll is not None:
                q_doc = questions_coll.find_one(
                    {"$or": [{"_id": raw_qid}, {"id": raw_qid}, {"slug": raw_qid}]},
                    {"_id": 1, "id": 1, "slug": 1},
                )
                if q_doc:
                    for val in (q_doc.get("id") or q_doc.get("_id"), q_doc.get("slug")):
                        if val and str(val) not in q_match_ids:
                            q_match_ids.append(str(val))
            query["questionId"] = {"$in": q_match_ids}

        if mode:
            query["mode"] = mode.value if hasattr(mode, "value") else mode
        query["contestId"] = contest_id if contest_id else {"$in": [None, ""]}
        return query, user_match_ids, q_match_ids

    def _list_from_memory(
        self,
        user_match_ids: list[str],
        q_match_ids: list[str],
        mode: Optional[SubmissionMode],
        contest_id: Optional[str],
        effective_limit: int,
        skip: int,
    ) -> List[SubmissionSummary]:
        emails = [u.lower() for u in user_match_ids if "@" in u]
        expected_mode = mode.value if (mode and hasattr(mode, "value")) else mode
        matching: List[SubmissionSummary] = []
        for doc in self._memory_store.values():
            if user_match_ids:
                doc_email = doc.get("userEmail")
                if doc.get("userId") not in user_match_ids and (not doc_email or doc_email.lower() not in emails):
                    continue
            if q_match_ids and doc.get("questionId") not in q_match_ids:
                continue
            if expected_mode and doc.get("mode") != expected_mode:
                continue
            if contest_id and doc.get("contestId") != contest_id:
                continue
            if not contest_id and doc.get("contestId"):
                continue
            matching.append(SubmissionSummary(
                id=doc.get("id") or doc.get("_id"),
                userId=doc.get("userId", "student-123"),
                userEmail=doc.get("userEmail"),
                contestId=doc.get("contestId"),
                questionId=doc.get("questionId", ""),
                language=doc.get("language", ""),
                mode=doc.get("mode", SubmissionMode.SUBMIT),
                status=doc.get("status", SubmissionStatus.QUEUED),
                verdict=doc.get("verdict"),
                executionTimeMs=doc.get("executionTimeMs"),
                memoryUsedBytes=doc.get("memoryUsedBytes"),
                tests=doc.get("tests") or SubmissionTestsSummary(),
                createdAt=doc.get("createdAt", ""),
                submittedAt=doc.get("submittedAt") or doc.get("createdAt", ""),
                timeSpentSeconds=doc.get("timeSpentSeconds"),
            ))
        matching.sort(key=lambda s: s.createdAt, reverse=True)
        safe_skip = max(0, skip)
        return matching[safe_skip : safe_skip + effective_limit]

    def list_submissions(
        self,
        user_id: Optional[str] = None,
        question_id: Optional[str] = None,
        mode: Optional[SubmissionMode] = None,
        contest_id: Optional[str] = None,
        limit: int = DEFAULT_LIST_LIMIT,
        skip: int = 0,
        user: Optional[Any] = None,
    ) -> List[SubmissionSummary]:
        effective_limit = min(max(1, limit), MAX_LIST_LIMIT)
        query, user_match_ids, q_match_ids = self._resolve_list_filters(
            user_id, question_id, mode, contest_id, user
        )
        coll = self._get_collection()
        if coll is not None:
            cursor = (
                coll.find(query, _SUMMARY_PROJECTION)
                .sort("createdAt", -1)
                .skip(max(0, skip))
                .limit(effective_limit)
            )
            results = []
            for doc in cursor:
                if not doc.get("submittedAt"):
                    doc["submittedAt"] = doc.get("createdAt")
                results.append(SubmissionSummary(**doc))
            return results
        return self._list_from_memory(user_match_ids, q_match_ids, mode, contest_id, effective_limit, skip)

    def claim_submission(self, submission_id: str) -> Optional[Submission]:
        """Atomically claim a queued submission or recover an expired lease."""
        from pymongo import ReturnDocument
        from app.config import get_settings

        coll = self._get_collection()
        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()
        stale_before = (now_dt - timedelta(seconds=get_settings().TASKS_EXECUTION_LEASE_SECONDS)).isoformat()
        if coll is not None:
            doc = coll.find_one_and_update(
                {
                    "_id": submission_id,
                    "$or": [
                        {"status": SubmissionStatus.QUEUED.value},
                        {"status": SubmissionStatus.RUNNING.value, "startedAt": {"$lte": stale_before}},
                    ],
                },
                {"$set": {"status": SubmissionStatus.RUNNING.value, "startedAt": now}},
                return_document=ReturnDocument.AFTER,
            )
            if not doc:
                return None
            doc.pop("_id", None)
            return Submission(**doc)

        doc = self._memory_store.get(submission_id)
        if not doc:
            return None
        is_queued = doc.get("status") == SubmissionStatus.QUEUED.value
        is_expired = (
            doc.get("status") == SubmissionStatus.RUNNING.value
            and doc.get("startedAt")
            and doc["startedAt"] <= stale_before
        )
        if not (is_queued or is_expired):
            return None
        doc["status"] = SubmissionStatus.RUNNING.value
        doc["startedAt"] = now
        clean = dict(doc)
        clean.pop("_id", None)
        return Submission(**clean)

    def requeue_submission(self, submission_id: str, error_message: str) -> Optional[Submission]:
        """Make a failed transient attempt eligible for Cloud Tasks retry."""
        coll = self._get_collection()
        updates = {"status": SubmissionStatus.QUEUED.value, "errorMessage": error_message}
        if coll is not None:
            coll.update_one(
                {"_id": submission_id, "status": SubmissionStatus.RUNNING.value},
                {"$set": updates, "$unset": {"startedAt": ""}},
            )
        elif submission_id in self._memory_store:
            self._memory_store[submission_id].update(updates)
        return self.get_submission(submission_id)

    def update_submission_status(
        self,
        submission_id: str,
        status: SubmissionStatus,
        verdict: Optional[SubmissionVerdict] = None,
        execution_time_ms: Optional[int] = None,
        memory_used_bytes: Optional[int] = None,
        tests: Optional[dict] = None,
        test_results: Optional[list] = None,
        compile_output: Optional[str] = None,
        error_message: Optional[str] = None,
        only_if: Optional[dict] = None,
    ) -> Optional[Submission]:
        """Changes a QUEUED or RUNNING submission in one update and records practice activity."""
        coll = self._get_collection()
        updates: dict[str, Any] = {"status": status.value}
        if status == SubmissionStatus.RUNNING:
            updates["startedAt"] = datetime.now(timezone.utc).isoformat()
        if status in [SubmissionStatus.COMPLETED, SubmissionStatus.FAILED]:
            updates["completedAt"] = datetime.now(timezone.utc).isoformat()
        if verdict:
            updates["verdict"] = verdict.value
        if execution_time_ms is not None:
            updates["executionTimeMs"] = execution_time_ms
        if memory_used_bytes is not None:
            updates["memoryUsedBytes"] = memory_used_bytes
        if tests:
            updates["tests"] = tests
        if test_results is not None:
            updates["testResults"] = test_results
        if compile_output is not None:
            updates["compileOutput"] = compile_output
        if error_message is not None:
            updates["errorMessage"] = error_message

        if coll is not None:
            changed = coll.update_one(
                {
                    "$or": [{"_id": submission_id}, {"id": submission_id}],
                    "status": {"$in": _UNFINISHED},
                    **(only_if or {}),
                },
                {"$set": updates},
            ).matched_count == 1
        else:
            doc = self._memory_store.get(submission_id)
            changed = doc is not None and doc["status"] in _UNFINISHED
            if changed:
                doc.update(updates)

        sub = self.get_submission(submission_id)
        if changed and sub and sub.status in [SubmissionStatus.COMPLETED, SubmissionStatus.FAILED]:
            if not getattr(sub, "contestId", None):
                try:
                    from app.activity.service import ActivityService
                    ActivityService(self.db).record_submission(sub)
                except Exception:
                    logger.warning("Submission %s was not counted in the activity record", submission_id, exc_info=True)
        return sub

    def fail_if_too_old(self, submission: AnySubmission) -> AnySubmission:
        """Marks a submission that no judge will finish any more as a system error."""
        now = datetime.now(timezone.utc)
        created_before = (now - TOO_OLD_AGE).isoformat()
        if (
            submission.status.value not in _UNFINISHED
            or not TOO_OLD_RULE_START <= submission.createdAt < created_before
        ):
            return submission
        current = self.update_submission_status(
            submission_id=submission.id,
            status=SubmissionStatus.FAILED,
            verdict=SubmissionVerdict.SYSTEM_ERROR,
            error_message="System error, please submit again.",
            only_if={
                "createdAt": {"$gte": TOO_OLD_RULE_START, "$lt": created_before},
                "startedAt": {"$not": {"$gte": (now - _TOO_OLD_SILENCE).isoformat()}},
            },
        )
        return type(submission)(**current.model_dump()) if current else submission
