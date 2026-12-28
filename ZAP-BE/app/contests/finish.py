"""Locking, scoring, auto-finalizing expired attempts, and late submission marks."""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.contests import papers, submits
from app.contests.models import (
    CodingReviewItem,
    Contest,
    ContestResultUpdate,
    ContestStatus,
    ContestSubmitRequest,
    ContestSubmitResponse,
    MCQReviewItem,
    ProctoringTelemetry,
)
from app.mcq.service import MCQService
from app.questions.service import QuestionService

logger = logging.getLogger(__name__)

# Heavy fields omitted when reading a result.
WITHOUT_QUESTIONS = {"mcqQuestions": 0, "codingQuestions": 0}


class ContestNotEnded(Exception):
    """The page thought the time was up. clock has the real end."""

    def __init__(self, clock: Dict[str, str]):
        super().__init__("The contest is still running.")
        self.clock = clock


def _safe_get(obj: Any, key: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def format_title(question: Any) -> Dict[str, Any]:
    return {"title": question.title, "difficulty": getattr(question.difficulty, "value", str(question.difficulty))}


def is_session_expired(contest: Contest, session_doc: Dict[str, Any]) -> bool:
    """Whether the server may finish this session (includes GRACE for last-second requests)."""
    end = submits.session_end(contest, session_doc)
    if end:
        return datetime.now(timezone.utc) > end + submits.GRACE
    return session_doc.get("timeSpentSeconds", 0) >= (contest.durationMinutes or 90) * 60


def clock_of(contest: Contest, session_doc: Dict[str, Any]) -> Dict[str, str]:
    """The student's end and the time now, both by the server's clock."""
    end = submits.session_end(contest, session_doc)
    clock = {"serverNow": datetime.now(timezone.utc).isoformat()}
    return {**clock, "endsAt": end.isoformat()} if end else clock


def marks_fields(items: List[CodingReviewItem], pending: List[str]) -> Tuple[Dict[str, Any], Dict[str, str]]:
    """What to set and what to remove in a session for these coding marks."""
    fields: Dict[str, Any] = {"codingBreakdown": [item.model_dump() for item in items]}
    optional = {"pendingSubmits": pending, "systemErrors": [i.questionId for i in items if i.systemError]}
    fields.update({name: value for name, value in optional.items() if value})
    return fields, {name: "" for name, value in optional.items() if not value}


def update_late_marks(service: Any, sessions: List[Dict[str, Any]]) -> Tuple[int, bool]:
    """Adds results that arrived after these sessions were finished."""
    coll = service._get_submissions_coll()
    sessions = [s for s in sessions if s.get("pendingSubmits")]
    still_waiting, changed = 0, False
    while sessions:
        ids = {i for s in sessions for i in s["pendingSubmits"]}
        news = submits.load(service.db, ids)
        never_saved = ids - set(news)
        finished = {i for i, submit in news.items() if submit["status"] in ("COMPLETED", "FAILED")}
        with_news = [s["_id"] for s in sessions if (finished | never_saved) & set(s["pendingSubmits"])]
        still_waiting += len(sessions) - len(with_news)
        if not with_news:
            break

        docs = list(coll.find(
            {"_id": {"$in": with_news}, "pendingSubmits": {"$exists": True}},
            {"submits": 1, "pendingSubmits": 1, "codingBreakdown": 1, "codingTotalCount": 1, "mcqPercentage": 1, "sections": 1},
        ))
        results = submits.load(service.db, {s["id"] for doc in docs for s in doc["submits"]})
        sessions = []
        for doc in docs:
            items = [CodingReviewItem(**item) for item in doc["codingBreakdown"]]
            pending = submits.mark_coding(items, doc["submits"], results)
            if pending == doc["pendingSubmits"]:
                still_waiting += 1
                continue
            fields, gone = marks_fields(items, pending)
            fields.update(submits.totals(
                items, doc["codingTotalCount"], doc["mcqPercentage"], doc["sections"]["mcq"], doc["sections"]["coding"],
            ))
            if coll.update_one(
                {"_id": doc["_id"], "pendingSubmits": doc["pendingSubmits"]},
                {"$set": fields, **({"$unset": gone} if gone else {})},
            ).matched_count:
                still_waiting += bool(pending)
                changed = True
            else:
                current = coll.find_one({"_id": doc["_id"]}, {"pendingSubmits": 1})
                changed = True
                if current and current.get("pendingSubmits"):
                    sessions.append(current)
    return still_waiting, changed


def auto_finalize_expired_sessions(service: Any, contest: Contest) -> int:
    """Finishes expired IN_PROGRESS sessions and folds in late submission results."""
    coll = service._get_submissions_coll()
    if coll is None:
        for s in list(service._memory_submissions.values()):
            if s.get("contestId") == contest.id and s.get("status") == "IN_PROGRESS" and is_session_expired(contest, s):
                finish_session(service, contest, s, None)
        return 0

    open_sessions = list(coll.find(
        {"contestId": contest.id, "$or": [{"status": "IN_PROGRESS"}, {"pendingSubmits": {"$exists": True}}]},
        {"status": 1, "startedAt": 1, "timeSpentSeconds": 1, "pendingSubmits": 1},
    ))
    checking, _ = update_late_marks(service, [s for s in open_sessions if s.get("pendingSubmits")])
    expired = [
        s["_id"] for s in open_sessions
        if s.get("status") == "IN_PROGRESS" and is_session_expired(contest, s)
    ]
    if contest.status == ContestStatus.DRAFT or not expired:
        return checking
    for doc in list(coll.find({"_id": {"$in": expired}})):
        try:
            checking += bool(finish_session(service, contest, doc, None).pendingSubmits)
        except Exception:
            logger.exception("Could not finish contest session %s", doc["_id"])
    return checking


def saved_result(service: Any, query: Dict[str, Any], leave_out: Dict[str, int] = WITHOUT_QUESTIONS) -> Optional[Dict[str, Any]]:
    """A finished session with all results that have arrived, or None."""
    coll = service._get_submissions_coll()
    doc = coll.find_one({**query, "status": "SUBMITTED"}, leave_out or None)
    if doc and update_late_marks(service, [doc])[1]:
        doc = coll.find_one({"_id": doc["_id"]}, leave_out or None)
    if doc:
        doc.pop("_id", None)
    return doc


def get_result(service: Any, contest_id: str, session_id: str, waiting_for: List[str]) -> ContestResultUpdate:
    """For a page that waits for the Submits in waiting_for."""
    if service.db is not None:
        if waiting_for and not submits.may_have_news(service.db, waiting_for):
            return ContestResultUpdate(changed=False)
        doc = saved_result(
            service,
            {"_id": session_id, "contestId": contest_id},
            {**WITHOUT_QUESTIONS, "codingState": 0},
        )
        if doc:
            return ContestResultUpdate(changed=True, submission=ContestSubmitResponse(**doc))
    raise ValueError("This contest result does not exist.")


def locked_result(service: Any, session_doc: Dict[str, Any]) -> ContestSubmitResponse:
    coll = service._get_submissions_coll()
    if coll is not None and session_doc.get("pendingSubmits"):
        session_doc = saved_result(service, {"_id": session_doc["_id"]}) or session_doc
    return ContestSubmitResponse(**{k: v for k, v in session_doc.items() if k != "_id"})


def _merge_attempt_inputs(
    existing_doc: Optional[Dict[str, Any]], submit_data: ContestSubmitRequest, now: str
) -> Tuple[Dict[str, str], Dict[str, str], Dict[str, Any]]:
    merged_mcq = dict(existing_doc.get("mcqAnswers", {}) if existing_doc else {})
    if submit_data.mcqAnswers:
        merged_mcq.update(submit_data.mcqAnswers)

    merged_ts = dict(existing_doc.get("mcqSubmittedAt", {}) if existing_doc else {})
    if getattr(submit_data, "mcqSubmittedAt", None):
        merged_ts.update(submit_data.mcqSubmittedAt)
    for qid in merged_mcq:
        merged_ts.setdefault(qid, now)

    merged_coding = dict(existing_doc.get("codingState", {}) if existing_doc else {})
    if submit_data.codingState:
        for qid, cs in submit_data.codingState.items():
            cs_dict = cs.model_dump() if hasattr(cs, "model_dump") else (dict(cs) if isinstance(cs, dict) else cs)
            if qid in merged_coding and isinstance(merged_coding[qid], dict):
                merged_coding[qid].update(cs_dict)
            else:
                merged_coding[qid] = cs_dict
    return merged_mcq, merged_ts, merged_coding


def _score_mcq_section(
    db: Any,
    contest: Contest,
    contest_mcqs: List[Dict[str, Any]],
    merged_answers: Dict[str, str],
    merged_submitted_at: Dict[str, str],
) -> Tuple[List[MCQReviewItem], int, int, float]:
    if not contest_mcqs and merged_answers:
        contest_mcqs = [{"id": qid} for qid in merged_answers.keys()]

    mcq_ids = [mq.get("id") if isinstance(mq, dict) else getattr(mq, "id", str(mq)) for mq in contest_mcqs]
    mcq_by_id = MCQService(db).get_questions(mcq_ids) if mcq_ids else {}
    breakdown: List[MCQReviewItem] = []
    correct_count = 0
    total_count = len(contest_mcqs)
    if total_count == 0 and contest.hasMcq and contest.mcqConfig:
        total_count = contest.mcqConfig.totalQuestions or 25

    for qid, mq in zip(mcq_ids, contest_mcqs):
        q_db = mcq_by_id.get(qid)
        options = [opt.model_dump() for opt in q_db.options] if q_db else mq.get("options", [])
        selected_opt = merged_answers.get(qid)
        correct_opt_id = ""
        correct_label = correct_text = selected_label = selected_text = None

        for idx, opt in enumerate(options):
            opt_dict = opt if isinstance(opt, dict) else opt.model_dump()
            opt_id = opt_dict.get("id")
            opt_label = opt_dict.get("label") or (chr(65 + idx) if idx < 26 else str(idx + 1))
            opt_text = opt_dict.get("text") or opt_dict.get("code") or opt_dict.get("imageUrl") or None
            if opt_dict.get("isCorrect") and not correct_opt_id:
                correct_opt_id, correct_label, correct_text = opt_id or "", opt_label, opt_text
            if selected_opt and opt_id == selected_opt:
                selected_label, selected_text = opt_label, opt_text

        is_correct = bool(selected_opt and correct_opt_id and selected_opt == correct_opt_id)
        if is_correct:
            correct_count += 1
        points = (q_db.points if q_db else mq.get("points", 1)) if is_correct else 0

        breakdown.append(MCQReviewItem(
            questionId=qid,
            title=q_db.title if q_db else mq.get("title", f"Question {qid}"),
            category=q_db.category if q_db else mq.get("category", "General"),
            difficulty=getattr(q_db.difficulty, "value", str(q_db.difficulty)) if q_db else mq.get("difficulty", "MEDIUM"),
            statement=q_db.statement if q_db else mq.get("statement", ""),
            codeSnippet=q_db.codeSnippet if q_db else mq.get("codeSnippet"),
            codeLanguage=q_db.codeLanguage if q_db else mq.get("codeLanguage"),
            imageUrl=q_db.imageUrl if q_db else mq.get("imageUrl"),
            selectedOptionId=selected_opt,
            selectedOptionLabel=selected_label,
            selectedOptionText=selected_text,
            correctOptionId=correct_opt_id,
            correctOptionLabel=correct_label,
            correctOptionText=correct_text,
            isCorrect=is_correct,
            pointsAwarded=points,
            explanation=q_db.explanation if q_db else mq.get("explanation"),
            options=options,
            submittedAt=merged_submitted_at.get(qid),
        ))

    percentage = round((correct_count / max(1, total_count)) * 100, 1) if total_count > 0 else 0.0
    return breakdown, correct_count, total_count, percentage


def _score_coding_section(
    db: Any,
    contest: Contest,
    existing_doc: Optional[Dict[str, Any]],
    submit_data: ContestSubmitRequest,
    contest_coding: List[Dict[str, Any]],
    merged_coding_state: Dict[str, Any],
) -> Tuple[List[CodingReviewItem], List[str], List[Dict[str, Any]], int]:
    session_doc = existing_doc or {}
    accepted_submits, submit_results = submits.find_submits(
        db, contest, session_doc, contest_coding,
        [
            submit_data.studentId, session_doc.get("studentId"),
            (submit_data.studentEmail or "").lower().strip(), session_doc.get("studentEmail"),
        ],
    )
    if not contest_coding:
        coding_keys = dict.fromkeys([s["questionId"] for s in accepted_submits] + list(merged_coding_state))
        contest_coding = [{"id": k} for k in coding_keys]

    coding_total_count = len(contest_coding)
    if coding_total_count == 0 and contest.hasCoding and contest.codingConfig:
        coding_total_count = contest.codingConfig.totalQuestions or 3

    breakdown: List[CodingReviewItem] = []
    for cq in contest_coding:
        qid = cq["id"]
        if not cq.get("title"):
            question = QuestionService(db).get_question(qid, include_tests=False)
            cq = format_title(question) if question else {"title": qid}
        c_state = merged_coding_state.get(qid)
        is_attempted = _safe_get(c_state, "status", "UNATTEMPTED") not in ["UNATTEMPTED", "", None]
        breakdown.append(CodingReviewItem(
            questionId=qid,
            title=cq["title"],
            difficulty=cq.get("difficulty") or "MEDIUM",
            status="ATTEMPTED" if is_attempted else "UNATTEMPTED",
            submittedAt=_safe_get(c_state, "submittedAt"),
            timeSpentSeconds=_safe_get(c_state, "timeSpentSeconds"),
        ))
    pending = submits.mark_coding(breakdown, accepted_submits, submit_results)
    return breakdown, pending, accepted_submits, coding_total_count


def _resolve_time_spent(
    contest: Contest,
    existing_doc: Optional[Dict[str, Any]],
    submit_data: ContestSubmitRequest,
    now_dt: datetime,
    end: Optional[datetime],
) -> int:
    time_spent = submit_data.timeSpentSeconds or (existing_doc.get("timeSpentSeconds", 0) if existing_doc else 0)
    if existing_doc and existing_doc.get("startedAt"):
        started = submits.parse_time(existing_doc["startedAt"])
        if started and end:
            available = max(0, int((end - started).total_seconds()))
            time_spent = min(available, max(time_spent, int((now_dt - started).total_seconds())))
    return min(time_spent, (contest.durationMinutes or 90) * 60)


def evaluate_submission(
    db: Any,
    contest: Contest,
    existing_doc: Optional[Dict[str, Any]],
    submit_data: Optional[ContestSubmitRequest],
) -> Tuple[ContestSubmitResponse, Dict[str, Any]]:
    """Compute scorecard and finished session doc without modifying the database."""
    now_dt = datetime.now(timezone.utc)
    end = submits.session_end(contest, existing_doc) if existing_doc else None
    is_auto = submit_data is None or bool(submit_data.isAutoSubmitted) or bool(end and now_dt >= end)
    if submit_data is None:
        submit_data = ContestSubmitRequest(
            studentId=existing_doc.get("studentId") or "student-anonymous",
            studentEmail=existing_doc.get("studentEmail") or "",
        )
    elif end and now_dt > end + submits.GRACE:
        submit_data = submit_data.model_copy(
            update={"mcqAnswers": {}, "mcqSubmittedAt": None, "codingState": None}
        )

    now = now_dt.isoformat()
    merged_mcq, merged_ts, merged_coding = _merge_attempt_inputs(existing_doc, submit_data, now)
    session_mcqs, session_coding = papers.read_session_questions(db, existing_doc)
    if not session_mcqs and contest.hasMcq and contest.mcqConfig and contest.mcqConfig.enabled:
        session_mcqs = papers.resolve_mcq_questions(db, contest.mcqConfig)
    if not session_coding and contest.hasCoding and contest.codingConfig and contest.codingConfig.enabled:
        session_coding = papers.resolve_coding_questions(db, contest.codingConfig)

    mcq_breakdown, mcq_correct, mcq_total, mcq_pct = _score_mcq_section(
        db, contest, session_mcqs, merged_mcq, merged_ts
    )
    coding_breakdown, pending_submits, accepted_submits, coding_total = _score_coding_section(
        db, contest, existing_doc, submit_data, session_coding, merged_coding
    )

    has_mcq_section = contest.hasMcq and mcq_total > 0
    has_coding_section = contest.hasCoding and coding_total > 0
    scores = submits.totals(coding_breakdown, coding_total, mcq_pct, has_mcq_section, has_coding_section)
    sub_id = (existing_doc.get("id") or str(existing_doc.get("_id"))) if existing_doc else f"csub-{uuid.uuid4().hex[:12]}"
    time_spent = _resolve_time_spent(contest, existing_doc, submit_data, now_dt, end)

    proctoring_val = submit_data.proctoring
    if not proctoring_val and existing_doc and existing_doc.get("proctoring"):
        raw_p = existing_doc["proctoring"]
        proctoring_val = ProctoringTelemetry(**raw_p) if isinstance(raw_p, dict) else raw_p

    coding_state_to_save = {
        k: v.model_dump() if hasattr(v, "model_dump") else v
        for k, v in merged_coding.items()
        if hasattr(v, "model_dump") or isinstance(v, dict)
    }

    response = ContestSubmitResponse(
        submissionId=sub_id,
        contestId=contest.id,
        studentId=submit_data.studentId,
        studentEmail=submit_data.studentEmail or (existing_doc.get("studentEmail", "") if existing_doc else ""),
        **scores,
        maxTotalScore=100.0,
        mcqScore=mcq_pct,
        maxMcqScore=100.0,
        mcqCorrectCount=mcq_correct,
        mcqTotalCount=mcq_total,
        mcqPercentage=mcq_pct,
        maxCodingScore=100.0,
        codingTotalCount=coding_total,
        timeSpentSeconds=time_spent,
        submittedAt=now,
        mcqBreakdown=mcq_breakdown,
        codingBreakdown=coding_breakdown,
        proctoring=proctoring_val,
        codingState=coding_state_to_save,
        isAutoSubmitted=is_auto,
        pendingSubmits=pending_submits,
    )

    doc = response.model_dump(exclude={"pendingSubmits"})
    doc.update(marks_fields(coding_breakdown, pending_submits)[0])
    doc["submits"] = accepted_submits
    doc["sections"] = {"mcq": has_mcq_section, "coding": has_coding_section}
    doc["_id"] = sub_id
    doc["status"] = "SUBMITTED"
    doc["updatedAt"] = now
    doc["isAutoSubmitted"] = is_auto
    doc["mcqAnswers"] = merged_mcq
    doc["mcqSubmittedAt"] = merged_ts
    doc["codingSubmissions"] = {i.questionId: i.submissionId for i in coding_breakdown if i.submissionId}
    if existing_doc:
        if "paper" in existing_doc:
            doc["paper"] = existing_doc["paper"]
        else:
            if "mcqQuestions" in existing_doc:
                doc["mcqQuestions"] = existing_doc["mcqQuestions"]
            if "codingQuestions" in existing_doc:
                doc["codingQuestions"] = existing_doc["codingQuestions"]
        if "startedAt" in existing_doc:
            doc["startedAt"] = existing_doc["startedAt"]
    return response, doc


def finish_session(
    service: Any,
    contest: Contest,
    session_doc: Optional[Dict[str, Any]],
    submit_data: Optional[ContestSubmitRequest],
) -> ContestSubmitResponse:
    """Locks the session atomically if unchanged since read; retries on concurrent writes."""
    coll = service._get_submissions_coll()
    if session_doc is None and submit_data is None:
        raise ValueError("This contest attempt was reset.")
    for _ in range(20):
        response, doc = evaluate_submission(service.db, contest, session_doc, submit_data)
        if coll is None:
            service._memory_submissions.setdefault(doc["_id"], {}).update(doc)
            return response
        if session_doc is None:
            coll.insert_one(doc)
            return response
        if coll.update_one(
            {"_id": session_doc["_id"], "status": {"$ne": "SUBMITTED"}, "updatedAt": session_doc.get("updatedAt")},
            {"$set": doc},
        ).matched_count:
            return response
        session_doc = coll.find_one({"_id": session_doc["_id"]})
        if not session_doc:
            raise ValueError("This contest attempt was reset.")
        if session_doc.get("status") == "SUBMITTED":
            return locked_result(service, session_doc)
    raise RuntimeError("The contest attempt kept changing while it was being finished.")


def submit_contest(service: Any, contest_id_or_slug: str, submit_data: ContestSubmitRequest) -> ContestSubmitResponse:
    contest = service.get_contest(contest_id_or_slug)
    if not contest:
        raise ValueError(f"Contest '{contest_id_or_slug}' not found")
    if contest.status == ContestStatus.DRAFT:
        raise PermissionError("This contest is currently in draft mode and cannot be submitted.")

    coll = service._get_submissions_coll()
    id_conditions = [{"studentId": submit_data.studentId}]
    if submit_data.studentEmail:
        id_conditions.append({"studentEmail": submit_data.studentEmail.lower().strip()})
    query = {"contestId": contest.id, "$or": id_conditions}

    existing_doc = None
    if coll is not None:
        existing_doc = coll.find_one(query)
    else:
        for s in service._memory_submissions.values():
            if s.get("contestId") == contest.id and (
                s.get("studentId") == submit_data.studentId
                or (submit_data.studentEmail and s.get("studentEmail", "").lower() == submit_data.studentEmail.lower().strip())
            ):
                existing_doc = s
                break

    if existing_doc and existing_doc.get("status") == "SUBMITTED":
        return locked_result(service, existing_doc)
    if contest.status == ContestStatus.ARCHIVED and not existing_doc:
        raise PermissionError("This contest has been archived and is no longer accepting submissions.")
    if contest.status == ContestStatus.COMPLETED and not existing_doc:
        raise PermissionError("This contest has been completed and is no longer accepting submissions.")

    if existing_doc and submit_data.onlyIfEnded:
        end = submits.session_end(contest, existing_doc)
        if end and datetime.now(timezone.utc) < end - timedelta(seconds=2):
            raise ContestNotEnded(clock_of(contest, existing_doc))
    return finish_session(service, contest, existing_doc, submit_data)
