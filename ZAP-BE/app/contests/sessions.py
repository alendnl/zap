"""Starting and syncing live contest sessions (single and batched deltas)."""
from __future__ import annotations

import hashlib
import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from pymongo.errors import DuplicateKeyError

from app.config import get_settings
from app.contests import finish, papers, submits
from app.contests.models import (
    Contest,
    ContestSessionSyncRequest,
    ContestStartResponse,
    ContestStatus,
    ProctoringConfig,
    ProctoringTelemetry,
)

logger = logging.getLogger(__name__)


def _deterministic_session_id(contest_id: str, student_id: str, student_email: Optional[str]) -> str:
    key = (student_email or "").strip().lower() or student_id.strip()
    digest = hashlib.sha256(f"{contest_id}|{key}".encode("utf-8")).hexdigest()[:16]
    return f"csub-{digest}"


def _student_query(contest_id: str, student_id: str, student_email: Optional[str]) -> Dict[str, Any]:
    conditions: List[Dict[str, Any]] = [{"studentId": student_id}]
    if student_email:
        conditions.append({"studentEmail": student_email.lower().strip()})
    return {"contestId": contest_id, "$or": conditions}


def _find_memory_session(service: Any, contest_id: str, student_id: str, student_email: Optional[str]) -> Optional[Dict[str, Any]]:
    norm_email = student_email.lower().strip() if student_email else ""
    for s in service._memory_submissions.values():
        if s.get("contestId") == contest_id and (
            s.get("studentId") == student_id
            or (norm_email and str(s.get("studentEmail", "")).lower() == norm_email)
        ):
            return s
    return None


def _build_existing_start_response(
    service: Any,
    contest: Contest,
    existing_doc: Dict[str, Any],
    now: str,
) -> ContestStartResponse:
    coll = service._get_submissions_coll()
    session_status = existing_doc.get("status", "IN_PROGRESS")
    raw_proc_cfg = existing_doc.get("proctoringConfig")
    session_proc_cfg = (
        ProctoringConfig(**raw_proc_cfg) if isinstance(raw_proc_cfg, dict) else contest.proctoringConfig
    )
    session_contest = contest.model_copy(update={"proctoringConfig": session_proc_cfg})

    if session_status == "SUBMITTED":
        if coll is not None and finish.update_late_marks(service, [existing_doc])[1]:
            existing_doc = coll.find_one({"_id": existing_doc["_id"]}) or existing_doc
        mcq_qs, coding_qs = papers.read_session_questions(service.db, existing_doc)
        clean_sub = dict(existing_doc)
        clean_sub.pop("_id", None)
        coding_pool = (
            papers.resolve_coding_question_pool(service.db, contest.codingConfig)
            if (
                contest.status == ContestStatus.COMPLETED
                and contest.revealPoolAfterCompletion
                and contest.hasCoding
                and contest.codingConfig
            )
            else []
        )
        return ContestStartResponse(
            contest=session_contest,
            mcqQuestions=mcq_qs,
            codingQuestions=coding_qs,
            startedAt=clean_sub.get("startedAt", now),
            serverNow=datetime.now(timezone.utc),
            sessionId=existing_doc.get("id") or str(existing_doc.get("_id")),
            alreadySubmitted=True,
            submission=clean_sub,
            mcqAnswers=clean_sub.get("mcqAnswers", {}),
            reviewedQuestionIds=clean_sub.get("reviewedQuestionIds", []),
            codingState=clean_sub.get("codingState", {}),
            proctoring=clean_sub.get("proctoring"),
            proctoringConfig=session_proc_cfg,
            timeSpentSeconds=clean_sub.get("timeSpentSeconds", 0),
            codingQuestionPool=coding_pool,
        )

    mcq_qs, coding_qs = papers.read_session_questions(service.db, existing_doc)
    if finish.is_session_expired(contest, existing_doc):
        clean_sub = finish.finish_session(service, contest, existing_doc, None).model_dump()
        return ContestStartResponse(
            contest=session_contest,
            mcqQuestions=mcq_qs,
            codingQuestions=coding_qs,
            startedAt=existing_doc.get("startedAt", now),
            serverNow=datetime.now(timezone.utc),
            sessionId=existing_doc.get("id") or str(existing_doc.get("_id")),
            alreadySubmitted=True,
            submission=clean_sub,
            mcqAnswers=clean_sub.get("mcqAnswers", {}),
            reviewedQuestionIds=clean_sub.get("reviewedQuestionIds", []),
            codingState=clean_sub.get("codingState", {}),
            proctoring=clean_sub.get("proctoring"),
            proctoringConfig=session_proc_cfg,
            timeSpentSeconds=clean_sub.get("timeSpentSeconds", (contest.durationMinutes or 90) * 60),
        )

    if contest.status == ContestStatus.ARCHIVED:
        raise PermissionError("This contest has been archived and is no longer accepting attempts.")
    if contest.status == ContestStatus.COMPLETED:
        raise PermissionError("This contest has been completed and is no longer accepting attempts.")

    return ContestStartResponse(
        contest=session_contest,
        mcqQuestions=mcq_qs,
        codingQuestions=coding_qs,
        startedAt=existing_doc.get("startedAt", now),
        serverNow=datetime.now(timezone.utc),
        sessionId=existing_doc.get("id") or str(existing_doc.get("_id")),
        alreadySubmitted=False,
        submission=None,
        mcqAnswers=existing_doc.get("mcqAnswers", {}),
        mcqSubmittedAt=existing_doc.get("mcqSubmittedAt", {}),
        reviewedQuestionIds=existing_doc.get("reviewedQuestionIds", []),
        codingState=existing_doc.get("codingState", {}),
        proctoring=existing_doc.get("proctoring"),
        proctoringConfig=session_proc_cfg,
        timeSpentSeconds=existing_doc.get("timeSpentSeconds", 0),
        endsAt=submits.session_end(contest, existing_doc),
    )


def start_contest_session(
    service: Any,
    contest_id_or_slug: str,
    student_id: str,
    student_email: Optional[str] = None,
    student_name: Optional[str] = None,
    student_college: Optional[str] = None,
    is_admin: bool = False,
) -> ContestStartResponse:
    contest = service.get_contest(contest_id_or_slug)
    if not contest:
        raise ValueError(f"Contest '{contest_id_or_slug}' not found")
    if contest.status == ContestStatus.DRAFT:
        raise PermissionError("This contest is currently in draft mode and is not available.")
    if contest.targetCollege and not is_admin:
        resolved_college = service._resolve_student_college(student_id, student_email, student_college)
        if not service._colleges_match(contest.targetCollege, resolved_college):
            raise PermissionError(f"This contest is restricted to {contest.targetCollege} students.")
    if contest.targetEmails and not is_admin:
        resolved_email = service._resolve_student_email(student_id, student_email)
        if not service._emails_match(contest.targetEmails, resolved_email):
            raise PermissionError("This contest is restricted to invited participants only.")

    coll = service._get_submissions_coll()
    now = datetime.now(timezone.utc).isoformat()
    query = _student_query(contest.id, student_id, student_email)

    existing_doc = coll.find_one(query) if coll is not None else _find_memory_session(service, contest.id, student_id, student_email)
    if existing_doc:
        return _build_existing_start_response(service, contest, existing_doc, now)

    if contest.status == ContestStatus.ARCHIVED:
        raise PermissionError("This contest has been archived and is no longer accepting attempts.")
    if contest.status == ContestStatus.COMPLETED:
        raise PermissionError("This contest has been completed and is no longer accepting attempts.")

    resolved_mcqs = (
        papers.resolve_mcq_questions(service.db, contest.mcqConfig)
        if contest.hasMcq and contest.mcqConfig and contest.mcqConfig.enabled
        else []
    )
    resolved_coding = (
        papers.resolve_coding_questions(service.db, contest.codingConfig)
        if contest.hasCoding and contest.codingConfig and contest.codingConfig.enabled
        else []
    )

    session_id = _deterministic_session_id(contest.id, student_id, student_email)
    init_proctoring = {"tabSwitchCount": 0, "copyPasteAttempts": 0, "fullscreenExitCount": 0, "violationsLog": []}
    initial_doc: Dict[str, Any] = {
        "_id": session_id,
        "id": session_id,
        "contestId": contest.id,
        "studentId": student_id,
        "studentEmail": (student_email or "").strip().lower(),
        "studentName": student_name or "",
        "status": "IN_PROGRESS",
        "startedAt": now,
        "updatedAt": now,
        "mcqAnswers": {},
        "reviewedQuestionIds": [],
        "codingState": {},
        "proctoring": init_proctoring,
        "proctoringConfig": contest.proctoringConfig.model_dump(),
        "timeSpentSeconds": 0,
    }
    if get_settings().CONTEST_PAPERS_ENABLED and coll is not None:
        initial_doc["paper"] = papers.store_contest_papers(service.db, contest.id, resolved_mcqs, resolved_coding)
    else:
        initial_doc["mcqQuestions"] = resolved_mcqs
        initial_doc["codingQuestions"] = resolved_coding

    if coll is not None:
        try:
            coll.insert_one(initial_doc)
        except DuplicateKeyError:
            raced = coll.find_one({"_id": session_id}) or coll.find_one(query)
            if raced:
                return _build_existing_start_response(service, contest, raced, now)
            raise
    else:
        service._memory_submissions[session_id] = initial_doc

    return ContestStartResponse(
        contest=contest,
        mcqQuestions=resolved_mcqs,
        codingQuestions=resolved_coding,
        startedAt=now,
        serverNow=datetime.now(timezone.utc),
        sessionId=session_id,
        alreadySubmitted=False,
        mcqAnswers={},
        reviewedQuestionIds=[],
        codingState={},
        proctoring=ProctoringTelemetry(**init_proctoring),
        proctoringConfig=contest.proctoringConfig,
        timeSpentSeconds=0,
        endsAt=submits.session_end(contest, initial_doc),
    )


def _coalesce_deltas(sync_data: ContestSessionSyncRequest) -> Tuple[list, list, list, list]:
    mcqs = list(sync_data.mcqDeltas or [])
    if sync_data.mcqDelta:
        mcqs.append(sync_data.mcqDelta)
    reviews = list(sync_data.reviewDeltas or [])
    if sync_data.reviewDelta:
        reviews.append(sync_data.reviewDelta)
    codings = list(sync_data.codingDeltas or [])
    if sync_data.codingDelta:
        codings.append(sync_data.codingDelta)
    procs = list(sync_data.proctoringDeltas or [])
    if sync_data.proctoringDelta:
        procs.append(sync_data.proctoringDelta)
    return mcqs, reviews, codings, procs


_CODING_STATUS_RANK: Dict[str, int] = {
    "UNATTEMPTED": 0,
    "ATTEMPTED": 1,
    "SUBMITTED": 2,
    "ACCEPTED": 3,
}


def _should_update_coding_status(current: Optional[str], incoming: str) -> bool:
    if not current:
        return True
    cur_rank = _CODING_STATUS_RANK.get(str(current).upper(), -1)
    new_rank = _CODING_STATUS_RANK.get(str(incoming).upper(), -1)
    return new_rank >= cur_rank


def _build_mongo_sync_updates(
    sync_data: ContestSessionSyncRequest,
    now: str,
    existing_coding_statuses: Optional[Dict[str, str]] = None,
) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]]]:
    """Build MongoDB update dict (and optional follow-up $pull if reviews both add and remove)."""
    set_fields: Dict[str, Any] = {"updatedAt": now}
    unset_fields: Dict[str, Any] = {}
    push_fields: Dict[str, Any] = {}

    if sync_data.timeSpentSeconds is not None:
        set_fields["timeSpentSeconds"] = sync_data.timeSpentSeconds

    mcqs, reviews, codings, procs = _coalesce_deltas(sync_data)

    # Newest MCQ delta wins per questionId
    mcq_by_q = {d.questionId: d for d in mcqs}
    for qid, d in mcq_by_q.items():
        if d.selectedOptionId:
            set_fields[f"mcqAnswers.{qid}"] = d.selectedOptionId
            set_fields[f"mcqSubmittedAt.{qid}"] = d.submittedAt or now
        else:
            unset_fields[f"mcqAnswers.{qid}"] = ""
            unset_fields[f"mcqSubmittedAt.{qid}"] = ""

    # Newest review delta wins per questionId
    review_by_q = {d.questionId: d.isReviewed for d in reviews}
    review_adds = [qid for qid, val in review_by_q.items() if val]
    review_pulls = [qid for qid, val in review_by_q.items() if not val]

    # Newest coding delta wins per (questionId, language); never downgrade status rank.
    known_statuses = dict(existing_coding_statuses or {})
    coding_by_key = {(d.questionId, d.language): d for d in codings}
    for (qid, lang), cd in coding_by_key.items():
        set_fields[f"codingState.{qid}.code.{lang}"] = cd.code
        set_fields[f"codingState.{qid}.lastLanguage"] = cd.lastLanguage or lang
        for field_name in (
            "status", "bestVerdict", "lastSubmissionId", "passedTestCases",
            "totalTestCases", "passPercentage", "submittedAt", "timeSpentSeconds",
        ):
            val = getattr(cd, field_name, None)
            if val is None:
                continue
            if field_name == "status":
                if not _should_update_coding_status(known_statuses.get(qid), str(val)):
                    continue
                known_statuses[qid] = str(val)
            set_fields[f"codingState.{qid}.{field_name}"] = val

    # Proctoring deltas: keep max counts and append violations
    max_tab = max_copy = max_fs = None
    violations = []
    for pd in procs:
        if pd.tabSwitchCount is not None:
            max_tab = pd.tabSwitchCount if max_tab is None else max(max_tab, pd.tabSwitchCount)
        if pd.copyPasteAttempts is not None:
            max_copy = pd.copyPasteAttempts if max_copy is None else max(max_copy, pd.copyPasteAttempts)
        if pd.fullscreenExitCount is not None:
            max_fs = pd.fullscreenExitCount if max_fs is None else max(max_fs, pd.fullscreenExitCount)
        if pd.newViolation is not None:
            violations.append(pd.newViolation.model_dump() if hasattr(pd.newViolation, "model_dump") else pd.newViolation)
    if max_tab is not None:
        set_fields["proctoring.tabSwitchCount"] = max_tab
    if max_copy is not None:
        set_fields["proctoring.copyPasteAttempts"] = max_copy
    if max_fs is not None:
        set_fields["proctoring.fullscreenExitCount"] = max_fs
    if violations:
        push_fields["proctoring.violationsLog"] = {"$each": violations} if len(violations) > 1 else violations[0]

    # Full / bulk fields
    is_delta_mode = bool(sync_data.isDelta)
    if sync_data.mcqAnswers is not None:
        if is_delta_mode:
            for qid, ans in sync_data.mcqAnswers.items():
                set_fields[f"mcqAnswers.{qid}"] = ans
        else:
            set_fields["mcqAnswers"] = sync_data.mcqAnswers
    if sync_data.mcqSubmittedAt is not None:
        if is_delta_mode:
            for qid, ts in sync_data.mcqSubmittedAt.items():
                set_fields[f"mcqSubmittedAt.{qid}"] = ts
        else:
            set_fields["mcqSubmittedAt"] = sync_data.mcqSubmittedAt
    if sync_data.reviewedQuestionIds is not None:
        set_fields["reviewedQuestionIds"] = sync_data.reviewedQuestionIds
    if sync_data.codingState is not None:
        if is_delta_mode:
            for qid, state in sync_data.codingState.items():
                s_dict = state.model_dump() if hasattr(state, "model_dump") else state
                if isinstance(s_dict, dict):
                    for lang, code in s_dict.get("code", {}).items():
                        set_fields[f"codingState.{qid}.code.{lang}"] = code
                    for f in ("lastLanguage", "status", "bestVerdict", "lastSubmissionId", "passedTestCases", "totalTestCases", "passPercentage", "submittedAt", "timeSpentSeconds"):
                        if f in s_dict and s_dict[f] is not None:
                            set_fields[f"codingState.{qid}.{f}"] = s_dict[f]
        else:
            set_fields["codingState"] = {
                qid: (st.model_dump() if hasattr(st, "model_dump") else st)
                for qid, st in sync_data.codingState.items()
                if hasattr(st, "model_dump") or isinstance(st, dict)
            }
    if sync_data.proctoring is not None:
        set_fields["proctoring"] = (
            sync_data.proctoring.model_dump() if hasattr(sync_data.proctoring, "model_dump") else sync_data.proctoring
        )

    mongo_update: Dict[str, Any] = {}
    if set_fields:
        mongo_update["$set"] = set_fields
    if unset_fields:
        mongo_update["$unset"] = unset_fields
    if push_fields:
        mongo_update["$push"] = push_fields

    follow_up: Optional[Dict[str, Any]] = None
    if review_adds and "reviewedQuestionIds" not in set_fields:
        mongo_update["$addToSet"] = {"reviewedQuestionIds": {"$each": review_adds} if len(review_adds) > 1 else review_adds[0]}
        if review_pulls:
            follow_up = {"$pull": {"reviewedQuestionIds": {"$in": review_pulls}}}
    elif review_pulls and "reviewedQuestionIds" not in set_fields:
        mongo_update["$pull"] = {"reviewedQuestionIds": {"$in": review_pulls} if len(review_pulls) > 1 else review_pulls[0]}

    return mongo_update, follow_up


def _apply_sync_to_doc_dict(doc: Dict[str, Any], sync_data: ContestSessionSyncRequest, now: str) -> None:
    doc["updatedAt"] = now
    if sync_data.timeSpentSeconds is not None:
        doc["timeSpentSeconds"] = sync_data.timeSpentSeconds
    mcqs, reviews, codings, procs = _coalesce_deltas(sync_data)

    for d in mcqs:
        doc.setdefault("mcqAnswers", {})
        doc.setdefault("mcqSubmittedAt", {})
        if d.selectedOptionId:
            doc["mcqAnswers"][d.questionId] = d.selectedOptionId
            doc["mcqSubmittedAt"][d.questionId] = d.submittedAt or now
        else:
            doc["mcqAnswers"].pop(d.questionId, None)
            doc["mcqSubmittedAt"].pop(d.questionId, None)

    for d in reviews:
        r_list = doc.setdefault("reviewedQuestionIds", [])
        if d.isReviewed and d.questionId not in r_list:
            r_list.append(d.questionId)
        elif not d.isReviewed and d.questionId in r_list:
            r_list.remove(d.questionId)

    for cd in codings:
        cs = doc.setdefault("codingState", {})
        target = cs.setdefault(cd.questionId, {
            "code": {}, "lastLanguage": cd.language, "status": cd.status or "ATTEMPTED",
            "passedTestCases": 0, "totalTestCases": 0, "passPercentage": 0.0,
        })
        target.setdefault("code", {})[cd.language] = cd.code
        target["lastLanguage"] = cd.lastLanguage or cd.language
        for f in ("status", "bestVerdict", "lastSubmissionId", "passedTestCases", "totalTestCases", "passPercentage", "submittedAt", "timeSpentSeconds"):
            val = getattr(cd, f, None)
            if val is not None:
                target[f] = val

    for pd in procs:
        proc = doc.setdefault("proctoring", {"tabSwitchCount": 0, "copyPasteAttempts": 0, "fullscreenExitCount": 0, "violationsLog": []})
        if pd.tabSwitchCount is not None:
            proc["tabSwitchCount"] = max(proc.get("tabSwitchCount", 0), pd.tabSwitchCount)
        if pd.copyPasteAttempts is not None:
            proc["copyPasteAttempts"] = max(proc.get("copyPasteAttempts", 0), pd.copyPasteAttempts)
        if pd.fullscreenExitCount is not None:
            proc["fullscreenExitCount"] = max(proc.get("fullscreenExitCount", 0), pd.fullscreenExitCount)
        if pd.newViolation is not None:
            proc.setdefault("violationsLog", []).append(pd.newViolation.model_dump() if hasattr(pd.newViolation, "model_dump") else pd.newViolation)

    is_delta_mode = bool(sync_data.isDelta)
    if sync_data.mcqAnswers is not None:
        if is_delta_mode:
            doc.setdefault("mcqAnswers", {}).update(sync_data.mcqAnswers)
        else:
            doc["mcqAnswers"] = dict(sync_data.mcqAnswers)
    if sync_data.mcqSubmittedAt is not None:
        if is_delta_mode:
            doc.setdefault("mcqSubmittedAt", {}).update(sync_data.mcqSubmittedAt)
        else:
            doc["mcqSubmittedAt"] = dict(sync_data.mcqSubmittedAt)
    if sync_data.reviewedQuestionIds is not None:
        doc["reviewedQuestionIds"] = list(sync_data.reviewedQuestionIds)
    if sync_data.codingState is not None:
        cs = doc.setdefault("codingState", {})
        if is_delta_mode:
            for qid, state in sync_data.codingState.items():
                s_dict = state.model_dump() if hasattr(state, "model_dump") else dict(state)
                if qid not in cs:
                    cs[qid] = s_dict
                else:
                    cs[qid].setdefault("code", {}).update(s_dict.get("code", {}))
                    for k, v in s_dict.items():
                        if k != "code":
                            cs[qid][k] = v
        else:
            doc["codingState"] = {
                qid: (st.model_dump() if hasattr(st, "model_dump") else dict(st))
                for qid, st in sync_data.codingState.items()
            }
    if sync_data.proctoring is not None:
        doc["proctoring"] = sync_data.proctoring.model_dump() if hasattr(sync_data.proctoring, "model_dump") else dict(sync_data.proctoring)


def _already_submitted(service: Any, query: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "ok": False,
        "status": "ALREADY_SUBMITTED",
        "alreadySubmitted": True,
        "submission": finish.saved_result(service, query),
    }


def sync_contest_session(
    service: Any, contest_id_or_slug: str, sync_data: ContestSessionSyncRequest
) -> Dict[str, Any]:
    contest = service.get_contest(contest_id_or_slug)
    if not contest:
        raise ValueError(f"Contest '{contest_id_or_slug}' not found")
    if contest.status == ContestStatus.DRAFT:
        raise PermissionError("This contest is currently in draft mode and cannot be synced.")

    coll = service._get_submissions_coll()
    now = datetime.now(timezone.utc).isoformat()
    query = _student_query(contest.id, sync_data.studentId, sync_data.studentEmail)

    existing = None
    existing_coding_statuses: Dict[str, str] = {}
    if coll is not None:
        proj: Dict[str, Any] = {"status": 1, "startedAt": 1, "timeSpentSeconds": 1}
        coding_qids = {
            d.questionId
            for d in list(sync_data.codingDeltas or []) + ([sync_data.codingDelta] if sync_data.codingDelta else [])
            if getattr(d, "questionId", None)
        }
        for qid in coding_qids:
            proj[f"codingState.{qid}.status"] = 1
        existing = coll.find_one(query, proj)
        if existing and isinstance(existing.get("codingState"), dict):
            for qid, st in existing["codingState"].items():
                if isinstance(st, dict) and st.get("status"):
                    existing_coding_statuses[qid] = str(st["status"])
        if existing and existing.get("status") == "SUBMITTED":
            return _already_submitted(service, query)
        if existing and finish.is_session_expired(contest, existing):
            result = finish.finish_session(service, contest, coll.find_one({"_id": existing["_id"]}), None)
            return {
                "ok": True, "status": "SUBMITTED", "alreadySubmitted": True,
                "timeExpired": True, "submission": result.model_dump(),
            }

    if contest.status == ContestStatus.ARCHIVED:
        raise PermissionError("This contest has been archived and is no longer accepting updates.")
    if contest.status == ContestStatus.COMPLETED:
        raise PermissionError("This contest has been completed and is no longer accepting updates.")

    if coll is not None:
        mongo_update, follow_up = _build_mongo_sync_updates(sync_data, now, existing_coding_statuses)
        res = coll.update_one({**query, "status": "IN_PROGRESS"}, mongo_update)
        if res.matched_count > 0 and follow_up is not None:
            coll.update_one({**query, "status": "IN_PROGRESS"}, follow_up)
        if res.matched_count == 0:
            if coll.find_one({**query, "status": "SUBMITTED"}, {"_id": 1}):
                return _already_submitted(service, query)
            new_id = _deterministic_session_id(contest.id, sync_data.studentId, sync_data.studentEmail)
            new_doc: Dict[str, Any] = {
                "_id": new_id, "id": new_id, "contestId": contest.id,
                "studentId": sync_data.studentId, "studentEmail": (sync_data.studentEmail or "").strip().lower(),
                "studentName": sync_data.studentName or "", "status": "IN_PROGRESS",
                "startedAt": now, "updatedAt": now, "mcqQuestions": [], "codingQuestions": [],
                "mcqAnswers": {}, "reviewedQuestionIds": [], "codingState": {},
                "proctoring": {"tabSwitchCount": 0, "copyPasteAttempts": 0, "fullscreenExitCount": 0, "violationsLog": []},
                "timeSpentSeconds": 0,
            }
            _apply_sync_to_doc_dict(new_doc, sync_data, now)
            try:
                coll.insert_one(new_doc)
            except DuplicateKeyError:
                retry = coll.update_one({**query, "status": "IN_PROGRESS"}, mongo_update)
                if retry.matched_count > 0 and follow_up is not None:
                    coll.update_one({**query, "status": "IN_PROGRESS"}, follow_up)
                elif retry.matched_count == 0 and coll.find_one({**query, "status": "SUBMITTED"}, {"_id": 1}):
                    return _already_submitted(service, query)
    else:
        mem = _find_memory_session(service, contest.id, sync_data.studentId, sync_data.studentEmail)
        if mem:
            if mem.get("status") == "SUBMITTED":
                clean = dict(mem)
                clean.pop("_id", None)
                return {"ok": False, "status": "ALREADY_SUBMITTED", "alreadySubmitted": True, "submission": clean}
            if finish.is_session_expired(contest, mem):
                clean_sub = finish.finish_session(service, contest, mem, None).model_dump()
                return {
                    "ok": True, "status": "SUBMITTED", "alreadySubmitted": True,
                    "timeExpired": True, "submission": clean_sub,
                }
            _apply_sync_to_doc_dict(mem, sync_data, now)
            existing = mem
        else:
            new_id = f"csub-{uuid.uuid4().hex[:12]}"
            new_doc = {
                "_id": new_id, "id": new_id, "contestId": contest.id,
                "studentId": sync_data.studentId, "studentEmail": (sync_data.studentEmail or "").strip().lower(),
                "studentName": sync_data.studentName or "", "status": "IN_PROGRESS",
                "startedAt": now, "updatedAt": now, "mcqQuestions": [], "codingQuestions": [],
                "mcqAnswers": {}, "reviewedQuestionIds": [], "codingState": {},
                "proctoring": {"tabSwitchCount": 0, "copyPasteAttempts": 0, "fullscreenExitCount": 0, "violationsLog": []},
                "timeSpentSeconds": 0,
            }
            _apply_sync_to_doc_dict(new_doc, sync_data, now)
            service._memory_submissions[new_id] = new_doc

    return {"ok": True, "status": "SYNCED", **finish.clock_of(contest, existing or {"startedAt": now})}
