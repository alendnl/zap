from __future__ import annotations
from datetime import datetime, timezone

from pymongo.errors import DuplicateKeyError

from app.activity.models import (
    UserActivity,
    UserActivitySummary,
    ProblemActivitySummary,
    SubmissionActivityBrief,
)
from app.submissions.models import Submission, SubmissionVerdict, SubmissionMode


class ActivityService:
    def __init__(self, db):
        self.db = db
        self._memory_store: dict[str, dict] = {}

    def _get_collection(self):
        if self.db is not None and hasattr(self.db, "user_activities"):
            return self.db.user_activities
        return None

    def _resolve_user_id(self, user_id: str) -> list[str]:
        raw = user_id.strip()
        matched = [raw]
        users_coll = getattr(self.db, "users", None) if self.db is not None else None
        if users_coll is not None:
            user_doc = users_coll.find_one({
                "$or": [
                    {"_id": raw},
                    {"id": raw},
                    {"email": raw.lower()},
                    {"studentId": raw},
                ]
            })
            if user_doc:
                cid = str(user_doc.get("id") or user_doc.get("_id"))
                em = user_doc.get("email")
                sid = user_doc.get("studentId")
                if cid and cid not in matched:
                    matched.append(cid)
                if em and em not in matched:
                    matched.append(em)
                if sid and sid not in matched:
                    matched.append(sid)
        return matched

    def get_activity(self, user_id: str) -> UserActivity:
        coll = self._get_collection()
        matched_ids = self._resolve_user_id(user_id)
        if coll is not None:
            doc = coll.find_one({
                "$or": [
                    {"userId": {"$in": matched_ids}},
                    {"_id": {"$in": matched_ids}},
                ]
            })
            if doc:
                doc.pop("_id", None)
                return UserActivity(**doc)
        else:
            for mid in matched_ids:
                if mid in self._memory_store:
                    clean = dict(self._memory_store[mid])
                    clean.pop("_id", None)
                    return UserActivity(**clean)

        # Default empty activity document if user hasn't attempted anything yet
        canonical = matched_ids[1] if len(matched_ids) > 1 else user_id
        return UserActivity(userId=canonical)

    def get_summary(self, user_id: str) -> UserActivitySummary:
        coll = self._get_collection()
        matched_ids = self._resolve_user_id(user_id)
        if coll is not None:
            doc = coll.find_one(
                {
                    "$or": [
                        {"userId": {"$in": matched_ids}},
                        {"_id": {"$in": matched_ids}},
                    ]
                },
                {"_id": 0, "userId": 1, "totalSolved": 1, "totalAttempted": 1, "solvedQuestionIds": 1, "attemptedQuestionIds": 1}
            )
            if doc:
                return UserActivitySummary(
                    userId=doc.get("userId", user_id),
                    totalSolved=doc.get("totalSolved", 0),
                    totalAttempted=doc.get("totalAttempted", 0),
                    solvedQuestionIds=doc.get("solvedQuestionIds", []),
                    attemptedQuestionIds=doc.get("attemptedQuestionIds", []),
                )
        else:
            for mid in matched_ids:
                if mid in self._memory_store:
                    doc = self._memory_store[mid]
                    return UserActivitySummary(
                        userId=doc.get("userId", user_id),
                        totalSolved=doc.get("totalSolved", 0),
                        totalAttempted=doc.get("totalAttempted", 0),
                        solvedQuestionIds=doc.get("solvedQuestionIds", []),
                        attemptedQuestionIds=doc.get("attemptedQuestionIds", []),
                    )

        canonical = matched_ids[1] if len(matched_ids) > 1 else user_id

        return UserActivitySummary(
            userId=user_id,
            totalSolved=0,
            totalAttempted=0,
            solvedQuestionIds=[],
            attemptedQuestionIds=[],
        )

    def record_submission(self, submission: Submission) -> UserActivity:
        """Counts a finished submission. One that is among the last 20 is not counted again:
        the judge and the API can both come here for the same submission."""
        user_id = submission.userId
        if not user_id:
            return UserActivity(userId="anonymous")

        # Two submissions of one student can end together. The second one then starts again
        # from the new record, as in ZAP-JUDGE/internal/store/activity.go.
        for _ in range(5):
            current = self.get_activity(user_id)
            if any(recent.submissionId == submission.id for recent in current.recentSubmissions):
                return current
            before = current.updatedAt
            self._add(current, submission)
            if self._save(current, before):
                return current
        raise RuntimeError("The activity record kept changing")

    def _save(self, activity: UserActivity, before: str) -> bool:
        """Saves the record, unless it is no longer the one that was read."""
        doc = activity.model_dump()
        doc["_id"] = activity.userId
        coll = self._get_collection()
        if coll is None:
            self._memory_store[activity.userId] = doc
            return True
        try:
            coll.replace_one({
                "$or": [{"userId": activity.userId}, {"_id": activity.userId}],
                "updatedAt": {"$in": [before, None]},  # None: a record without the field
            }, doc, upsert=True)
        except DuplicateKeyError:  # it exists, but changed
            return False
        return True

    def _add(self, current: UserActivity, submission: Submission) -> None:
        now = datetime.now(timezone.utc).isoformat()

        qid = submission.questionId
        verdict_str = submission.verdict.value if submission.verdict else None
        is_accepted = verdict_str == SubmissionVerdict.ACCEPTED.value or verdict_str == "ACCEPTED"
        is_submit_mode = (
            submission.mode == SubmissionMode.SUBMIT
            or getattr(submission.mode, "value", None) == "SUBMIT"
            or str(submission.mode).upper() == "SUBMIT"
        )

        prob = current.problems.get(qid)
        if prob is None:
            prob = ProblemActivitySummary(
                status="SOLVED" if is_accepted else "ATTEMPTED",
                attemptsCount=1,
                submitsCount=1 if is_submit_mode else 0,
                runsCount=0 if is_submit_mode else 1,
                bestVerdict=verdict_str,
                latestSubmissionId=submission.id,
                latestVerdict=verdict_str,
                firstAttemptedAt=now,
                lastAttemptedAt=now,
                solvedAt=now if is_accepted else None,
            )
        else:
            prob.attemptsCount += 1
            if is_submit_mode:
                prob.submitsCount += 1
            else:
                prob.runsCount += 1

            prob.latestSubmissionId = submission.id
            prob.latestVerdict = verdict_str
            prob.lastAttemptedAt = now

            if is_accepted:
                prob.status = "SOLVED"
                prob.bestVerdict = "ACCEPTED"
                if not prob.solvedAt:
                    prob.solvedAt = now
            elif prob.bestVerdict is None or prob.bestVerdict != "ACCEPTED":
                prob.bestVerdict = verdict_str

        current.problems[qid] = prob

        # Update solvedQuestionIds & attemptedQuestionIds sets
        solved_set = set(current.solvedQuestionIds)
        attempted_set = set(current.attemptedQuestionIds)

        attempted_set.add(qid)
        if is_accepted:
            solved_set.add(qid)

        current.solvedQuestionIds = sorted(list(solved_set))
        current.attemptedQuestionIds = sorted(list(attempted_set))
        current.totalSolved = len(current.solvedQuestionIds)
        current.totalAttempted = len(current.attemptedQuestionIds)
        current.updatedAt = now

        # Add to recent submissions
        brief = SubmissionActivityBrief(
            submissionId=submission.id,
            questionId=qid,
            language=submission.language,
            mode=submission.mode.value if hasattr(submission.mode, "value") else str(submission.mode),
            status=submission.status.value if hasattr(submission.status, "value") else str(submission.status),
            verdict=verdict_str,
            createdAt=submission.createdAt or now,
            submittedAt=getattr(submission, "submittedAt", None) or submission.createdAt or now,
            timeSpentSeconds=getattr(submission, "timeSpentSeconds", None),
        )
        current.recentSubmissions.insert(0, brief)
        current.recentSubmissions = current.recentSubmissions[:20]
