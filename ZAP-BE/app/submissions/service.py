from __future__ import annotations
from typing import Optional, List, TypeVar
from datetime import datetime, timezone, timedelta
from app.submissions.models import (
    Submission,
    SubmissionCreateRequest,
    SubmissionMode,
    SubmissionStatus,
    SubmissionVerdict,
    SubmissionSummary,
    SubmissionTestsSummary,
)
import logging
import uuid
from app.submissions.queue import QueueError, get_queue_for_env
from app.config import get_settings


logger = logging.getLogger(__name__)

AnySubmission = TypeVar("AnySubmission", Submission, SubmissionSummary)

_UNFINISHED = [SubmissionStatus.QUEUED.value, SubmissionStatus.RUNNING.value]

# "Far too old", see fail_if_too_old. Cloud Tasks tries for 2 hours, and both judges take over
# a submission without a sign of life after 120 seconds at most.
TOO_OLD_AGE = timedelta(hours=4)
_TOO_OLD_SILENCE = timedelta(seconds=120)
# Older ones are left alone. The user decided that for the 64 of 10 December 2026.
TOO_OLD_RULE_START = "2026-12-11T00:00:00+00:00"


class SubmissionService:
    def __init__(self, db, queue=None, environment: str = "production"):
        self.db = db
        self.environment = environment
        self.queue = queue if queue is not None else get_queue_for_env(environment)
        self._memory_store = {}

    def _get_collection(self):
        if self.db is not None and hasattr(self.db, "submissions"):
            return self.db.submissions
        return None

    def create_submission(self, req: SubmissionCreateRequest) -> Submission:
        """Saves a submission and sends it to the judge. Raises QueueError if it was not sent;
        then it is not left QUEUED, and the student can submit again. Raises ContestClosed, before
        anything is saved, if its contest is over for this student."""
        self.queue.check()
        raw_user_id = (req.userId or "").strip()
        user_id = raw_user_id or str(uuid.uuid4())
        user_email = None
        student_ids = [raw_user_id] if raw_user_id else []

        users_coll = getattr(self.db, "users", None) if self.db is not None else None
        if users_coll is not None and raw_user_id:
            user_doc = users_coll.find_one({
                "$or": [
                    {"_id": raw_user_id},
                    {"id": raw_user_id},
                    {"email": raw_user_id.lower()},
                    {"studentId": raw_user_id},
                ]
            })
            if user_doc:
                user_id = user_doc.get("id") or user_doc.get("_id")
                user_email = user_doc.get("email")
                student_ids += [i for i in (user_id, user_doc.get("studentId")) if i]

        now_iso = datetime.now(timezone.utc).isoformat()
        submitted_at = req.submittedAt or now_iso
        # Custom input is strictly restricted to RUN mode; SUBMIT must only evaluate official test cases.
        custom_input = req.customInput if req.mode == SubmissionMode.RUN else None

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
        )

        doc = submission.model_dump()
        doc["_id"] = submission.id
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

        # Hand off to async queue (Cloud Tasks in production, memory locally).
        # The environment is included so the executor selects the correct DB.
        try:
            self.queue.enqueue({
                "submissionId": submission.id,
                "questionId": submission.questionId,
                "language": submission.language,
                "mode": submission.mode.value,
                "createdAt": submission.createdAt,
                "submittedAt": submission.submittedAt,
                "timeSpentSeconds": submission.timeSpentSeconds,
                "environment": self.environment
            })
        except Exception as exc:
            # Do not leave a submission QUEUED forever if the database write
            # succeeded but Cloud Tasks rejected the enqueue request.
            current = self.update_submission_status(
                submission_id=submission.id,
                status=SubmissionStatus.FAILED,
                verdict=SubmissionVerdict.SYSTEM_ERROR,
                error_message=f"Failed to enqueue submission: {exc}",
                only_if={"status": SubmissionStatus.QUEUED.value},
            )
            if current and current.status != SubmissionStatus.FAILED:
                # The job exists, only the answer was lost: a judge already has it.
                logger.warning("Submission %s was sent, but without an answer: %s", submission.id, exc)
                return submission
            raise QueueError(f"Failed to enqueue submission: {exc}") from exc

        return submission

    # Shared by every caller of the playground fallback, so it is not one user's history.
    _SHARED_USER_IDS = {"guest-playground"}
    _ABANDONED_RUN_AGE = timedelta(minutes=10)

    def _discard_older_runs(self, coll, latest: Submission) -> None:
        """Delete this user's earlier Run records; Submit records are never touched.

        A Run that is still queued or executing is kept until it looks abandoned,
        so an in-flight poll does not suddenly receive a 404.
        """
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
            # Housekeeping must never block the student's Run.
            logger.warning("Could not discard older runs", exc_info=True)

    def get_submission(self, submission_id: str, include_hidden: bool = False) -> Optional[Submission]:
        coll = self._get_collection()
        if coll is not None:
            if include_hidden:
                doc = coll.find_one({"$or": [{"_id": submission_id}, {"id": submission_id}]})
            else:
                pipeline = [
                    {"$match": {"$or": [{"_id": submission_id}, {"id": submission_id}]}},
                    {"$set": {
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
                                                        "HIDDEN"
                                                    ]
                                                },
                                                "then": {
                                                    "id": {"$ifNull": ["$$tr.id", ""]},
                                                    "visibility": "HIDDEN",
                                                    "passed": {"$ifNull": ["$$tr.passed", False]},
                                                    "status": {"$ifNull": ["$$tr.status", ""]},
                                                    "executionTimeMs": {"$ifNull": ["$$tr.executionTimeMs", 0]}
                                                },
                                                "else": "$$tr"
                                            }
                                        }
                                    }
                                },
                                "else": "$$REMOVE"
                            }
                        }
                    }}
                ]
                docs = list(coll.aggregate(pipeline))
                doc = docs[0] if docs else None

            if doc:
                doc.pop("_id", None)
                return Submission(**doc)
            return None
        doc = self._memory_store.get(submission_id)
        if doc:
            clean = dict(doc)
            clean.pop("_id", None)
            if not include_hidden and "testResults" in clean and clean["testResults"]:
                sanitized_results = []
                for tr in clean["testResults"]:
                    is_dict = isinstance(tr, dict)
                    vis = tr.get("visibility") if is_dict else getattr(tr, "visibility", None)
                    if vis == "HIDDEN":
                        sanitized_results.append({
                            "id": tr.get("id", "") if is_dict else getattr(tr, "id", ""),
                            "visibility": "HIDDEN",
                            "passed": tr.get("passed", False) if is_dict else getattr(tr, "passed", False),
                            "status": tr.get("status", "") if is_dict else getattr(tr, "status", ""),
                            "executionTimeMs": tr.get("executionTimeMs", 0) if is_dict else getattr(tr, "executionTimeMs", 0),
                        })
                    else:
                        sanitized_results.append(tr)
                clean["testResults"] = sanitized_results
            return Submission(**clean)
        return None

    def list_submissions(
        self,
        user_id: Optional[str] = None,
        question_id: Optional[str] = None,
        mode: Optional[SubmissionMode] = None,
        contest_id: Optional[str] = None,
        limit: int = 50,
        skip: int = 0,
    ) -> List[SubmissionSummary]:
        coll = self._get_collection()
        query = {}
        user_match_ids = []
        if user_id:
            raw_uid = user_id.strip()
            user_match_ids.append(raw_uid)
            users_coll = getattr(self.db, "users", None) if self.db is not None else None
            if users_coll is not None:
                user_doc = users_coll.find_one({
                    "$or": [
                        {"_id": raw_uid},
                        {"id": raw_uid},
                        {"email": raw_uid.lower()},
                        {"studentId": raw_uid},
                    ]
                })
                if user_doc:
                    canonical_id = str(user_doc.get("id") or user_doc.get("_id"))
                    email = user_doc.get("email")
                    sid = user_doc.get("studentId")
                    if canonical_id and canonical_id not in user_match_ids:
                        user_match_ids.append(canonical_id)
                    if email and email not in user_match_ids:
                        user_match_ids.append(email)
                    if sid and sid not in user_match_ids:
                        user_match_ids.append(sid)

            query["$or"] = [
                {"userId": {"$in": user_match_ids}},
                {"userEmail": {"$in": [uid.lower() for uid in user_match_ids if "@" in uid]}},
            ]

        q_match_ids = []
        if question_id:
            raw_qid = question_id.strip()
            q_match_ids.append(raw_qid)
            questions_coll = getattr(self.db, "questions", None) if self.db is not None else None
            if questions_coll is not None:
                q_doc = questions_coll.find_one({
                    "$or": [
                        {"_id": raw_qid},
                        {"id": raw_qid},
                        {"slug": raw_qid},
                    ]
                }, {"_id": 1, "id": 1, "slug": 1})  # never pull test cases here
                if q_doc:
                    canonical_qid = str(q_doc.get("id") or q_doc.get("_id"))
                    slug = q_doc.get("slug")
                    if canonical_qid and canonical_qid not in q_match_ids:
                        q_match_ids.append(canonical_qid)
                    if slug and slug not in q_match_ids:
                        q_match_ids.append(slug)

            query["questionId"] = {"$in": q_match_ids}

        if mode:
            query["mode"] = mode.value if hasattr(mode, "value") else mode

        if contest_id:
            query["contestId"] = contest_id
        else:
            # When querying without contest_id, isolate and do NOT include contest submissions
            query["contestId"] = {"$in": [None, ""]}

        if coll is not None:
            projection = {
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
            cursor = coll.find(query, projection).sort("createdAt", -1).skip(max(0, skip)).limit(max(1, limit))
            results = []
            for doc in cursor:
                if not doc.get("submittedAt"):
                    doc["submittedAt"] = doc.get("createdAt")
                results.append(SubmissionSummary(**doc))
            return results

        matching = []
        for doc in self._memory_store.values():
            if user_match_ids:
                doc_uid = doc.get("userId")
                doc_email = doc.get("userEmail")
                if doc_uid not in user_match_ids and (not doc_email or doc_email.lower() not in [u.lower() for u in user_match_ids if "@" in u]):
                    continue
            if q_match_ids:
                if doc.get("questionId") not in q_match_ids:
                    continue
            if mode:
                expected_mode = mode.value if hasattr(mode, "value") else mode
                if doc.get("mode") != expected_mode:
                    continue
            if contest_id:
                if doc.get("contestId") != contest_id:
                    continue
            else:
                if doc.get("contestId"):
                    continue
            summary_dict = {
                "id": doc.get("id") or doc.get("_id"),
                "userId": doc.get("userId", "student-123"),
                "userEmail": doc.get("userEmail"),
                "contestId": doc.get("contestId"),
                "questionId": doc.get("questionId", ""),
                "language": doc.get("language", ""),
                "mode": doc.get("mode", SubmissionMode.SUBMIT),
                "status": doc.get("status", SubmissionStatus.QUEUED),
                "verdict": doc.get("verdict"),
                "executionTimeMs": doc.get("executionTimeMs"),
                "memoryUsedBytes": doc.get("memoryUsedBytes"),
                "tests": doc.get("tests") or SubmissionTestsSummary(),
                "createdAt": doc.get("createdAt", ""),
                "submittedAt": doc.get("submittedAt") or doc.get("createdAt", ""),
                "timeSpentSeconds": doc.get("timeSpentSeconds"),
            }
            matching.append(SubmissionSummary(**summary_dict))

        matching.sort(key=lambda s: s.createdAt, reverse=True)
        return matching[max(0, skip):max(0, skip) + max(1, limit)]

    def claim_submission(self, submission_id: str) -> Optional[Submission]:
        """Atomically claim a queued submission or recover an expired lease."""
        from pymongo import ReturnDocument
        from app.config import get_settings

        coll = self._get_collection()
        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()
        stale_before = (now_dt - timedelta(
            seconds=get_settings().TASKS_EXECUTION_LEASE_SECONDS
        )).isoformat()
        if coll is not None:
            doc = coll.find_one_and_update(
                {
                    "_id": submission_id,
                    "$or": [
                        {"status": SubmissionStatus.QUEUED.value},
                        {
                            "status": SubmissionStatus.RUNNING.value,
                            "startedAt": {"$lte": stale_before},
                        },
                    ],
                },
                {"$set": {
                    "status": SubmissionStatus.RUNNING.value,
                    "startedAt": now,
                }},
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
        """Changes a submission that is still QUEUED or RUNNING, in one update, and counts it in
        the student's activity if this update finished it. A finished one stays as it is. Returns
        the submission as it is now. only_if narrows the MongoDB filter further."""
        coll = self._get_collection()
        updates = {"status": status.value}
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
            changed = coll.update_one({
                "$or": [{"_id": submission_id}, {"id": submission_id}],
                "status": {"$in": _UNFINISHED},
                **(only_if or {}),
            }, {"$set": updates}).matched_count == 1
        else:
            doc = self._memory_store.get(submission_id)
            changed = doc is not None and doc["status"] in _UNFINISHED
            if changed:
                doc.update(updates)

        sub = self.get_submission(submission_id)
        if changed and sub and sub.status in [SubmissionStatus.COMPLETED, SubmissionStatus.FAILED]:
            # Do NOT pollute student activity graph with contest submissions
            if not getattr(sub, "contestId", None):
                try:
                    from app.activity.service import ActivityService
                    act_svc = ActivityService(self.db)
                    act_svc.record_submission(sub)
                except Exception:
                    # The result is saved, and must reach the student without the record too.
                    logger.warning("Submission %s was not counted in the activity record", submission_id, exc_info=True)

        return sub

    def fail_if_too_old(self, submission: AnySubmission) -> AnySubmission:
        """Marks a submission that no judge will finish any more as a system error, and returns
        it as it is now. This also catches one whose job was never created.

        Far too old means: still QUEUED or RUNNING, created more than 4 hours ago, and startedAt
        missing or more than 120 seconds old. One update checks all of it, so a judge that is
        working or has just finished is safe. All times are UTC texts from isoformat(), which
        sort like the times themselves.
        """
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
                # Also true if it is missing or null.
                "startedAt": {"$not": {"$gte": (now - _TOO_OLD_SILENCE).isoformat()}},
            },
        )
        return type(submission)(**current.model_dump()) if current else submission
