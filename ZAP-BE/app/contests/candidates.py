"""Admin candidate list, detail (reading `contest_papers`), and attempt reset."""
from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional

from app.contests import finish, papers
from app.contests.models import (
    CandidateSubmissionItem,
    ContestSubmissionsResponse,
    ProctoringTelemetry,
)

logger = logging.getLogger(__name__)

CANDIDATE_LIST_PROJECTION = {
    "_id": 1,
    "id": 1,
    "submissionId": 1,
    "contestId": 1,
    "studentId": 1,
    "studentName": 1,
    "studentEmail": 1,
    "status": 1,
    "startedAt": 1,
    "submittedAt": 1,
    "updatedAt": 1,
    "isAutoSubmitted": 1,
    "totalScore": 1,
    "maxTotalScore": 1,
    "percentage": 1,
    "mcqScore": 1,
    "maxMcqScore": 1,
    "mcqCorrectCount": 1,
    "mcqTotalCount": 1,
    "codingScore": 1,
    "maxCodingScore": 1,
    "codingProblemsAttempted": 1,
    "codingTotalCount": 1,
    "timeSpentSeconds": 1,
    "pendingSubmits": 1,
    "systemErrors": 1,
    "proctoring.tabSwitchCount": 1,
    "proctoring.copyPasteAttempts": 1,
    "proctoring.fullscreenExitCount": 1,
}


def _infractions_count(doc: Dict[str, Any]) -> int:
    proc = doc.get("proctoring") or {}
    if not isinstance(proc, dict):
        return (
            (getattr(proc, "tabSwitchCount", 0) or 0)
            + (getattr(proc, "copyPasteAttempts", 0) or 0)
            + (getattr(proc, "fullscreenExitCount", 0) or 0)
        )
    return (
        int(proc.get("tabSwitchCount") or 0)
        + int(proc.get("copyPasteAttempts") or 0)
        + int(proc.get("fullscreenExitCount") or 0)
    )


def format_candidate_submission_item(s: Dict[str, Any], rank: Optional[int]) -> CandidateSubmissionItem:
    proc = s.get("proctoring") or {}
    sub_id = str(s.get("id") or s.get("_id") or "")
    return CandidateSubmissionItem(
        id=sub_id,
        submissionId=str(s.get("submissionId") or sub_id),
        contestId=str(s.get("contestId") or ""),
        studentId=s.get("studentId"),
        studentName=s.get("studentName"),
        studentEmail=s.get("studentEmail"),
        status=s.get("status"),
        isAutoSubmitted=bool(s.get("isAutoSubmitted", False)),
        startedAt=s.get("startedAt"),
        submittedAt=s.get("submittedAt"),
        updatedAt=s.get("updatedAt"),
        totalScore=float(s.get("totalScore") or 0),
        maxTotalScore=float(s.get("maxTotalScore") if s.get("maxTotalScore") is not None else 100),
        percentage=float(s.get("percentage") or 0.0),
        mcqScore=float(s.get("mcqScore") or 0),
        maxMcqScore=float(s.get("maxMcqScore") or 0),
        mcqCorrectCount=int(s.get("mcqCorrectCount") or 0),
        mcqTotalCount=int(s.get("mcqTotalCount") or 0),
        codingScore=float(s.get("codingScore") or 0),
        maxCodingScore=float(s.get("maxCodingScore") or 0),
        codingProblemsAttempted=int(s.get("codingProblemsAttempted") or 0),
        codingTotalCount=int(s.get("codingTotalCount") or 0),
        timeSpentSeconds=int(s.get("timeSpentSeconds") or 0),
        rank=rank,
        checking=bool(s.get("pendingSubmits")),
        systemErrors=s.get("systemErrors") or [],
        proctoring=ProctoringTelemetry(
            tabSwitchCount=int(proc.get("tabSwitchCount") or 0),
            copyPasteAttempts=int(proc.get("copyPasteAttempts") or 0),
            fullscreenExitCount=int(proc.get("fullscreenExitCount") or 0),
        ),
    )


def compute_contest_rank_map(coll: Any, contest_id: str) -> Dict[str, int]:
    """Lightweight rank lookup sorted by totalScore DESC, timeSpentSeconds ASC."""
    rank_map: Dict[str, int] = {}
    cursor = coll.find(
        {"contestId": contest_id},
        {"_id": 1, "id": 1},
    ).sort([("totalScore", -1), ("timeSpentSeconds", 1)])
    for idx, rdoc in enumerate(cursor):
        rid = str(rdoc.get("id") or rdoc.get("_id") or "")
        if rid:
            rank_map[rid] = idx + 1
    return rank_map


def get_candidate_submission(service: Any, contest_id_or_slug: str, student_id_or_sub_id: str) -> Optional[Dict[str, Any]]:
    """Fetch full details for one candidate, hydrating `paper` refs if present."""
    contest = service.get_contest(contest_id_or_slug)
    if not contest:
        raise ValueError(f"Contest '{contest_id_or_slug}' not found")

    coll = service._get_submissions_coll()
    target = student_id_or_sub_id.strip()
    doc: Optional[Dict[str, Any]] = None

    if coll is not None:
        query = {
            "contestId": contest.id,
            "$or": [
                {"_id": target}, {"id": target}, {"submissionId": target},
                {"studentId": target}, {"studentEmail": target.lower()},
            ],
        }
        doc = coll.find_one(query)
        if doc and finish.update_late_marks(service, [doc])[1]:
            doc = coll.find_one({"_id": doc["_id"]})
    else:
        for s in service._memory_submissions.values():
            if s.get("contestId") == contest.id:
                sid = str(s.get("id") or s.get("_id") or s.get("submissionId") or "")
                if target in (sid, str(s.get("studentId") or ""), str(s.get("studentEmail") or "").lower()):
                    doc = s
                    break

    if not doc:
        return None
    clean = dict(doc)
    if "paper" in clean:
        mcq_qs, coding_qs = papers.read_session_questions(service.db, clean)
        clean["mcqQuestions"] = mcq_qs
        clean["codingQuestions"] = coding_qs
    clean["id"] = clean.get("id") or str(clean.get("_id"))
    clean.pop("_id", None)
    return clean


def delete_contest_submission(service: Any, contest_id_or_slug: str, student_id_or_sub_id: str) -> bool:
    contest = service.get_contest(contest_id_or_slug)
    if not contest:
        raise ValueError(f"Contest '{contest_id_or_slug}' not found")

    coll = service._get_submissions_coll()
    target = student_id_or_sub_id.strip()
    deleted = False
    if coll is not None:
        res = coll.delete_many({
            "contestId": contest.id,
            "$or": [
                {"_id": target}, {"id": target}, {"studentId": target}, {"studentEmail": target.lower()},
            ],
        })
        deleted = res.deleted_count > 0

    to_delete = [
        k for k, v in service._memory_submissions.items()
        if v.get("contestId") == contest.id and (
            v.get("id") == target or v.get("studentId") == target
            or v.get("studentEmail", "").lower() == target.lower() or k == target
        )
    ]
    for k in to_delete:
        service._memory_submissions.pop(k, None)
        deleted = True
    return deleted


def _list_from_mongo(
    coll: Any,
    contest_id: str,
    page_num: int,
    limit_num: int,
    skip_num: int,
    clean_search: str,
    norm_status: Optional[str],
    norm_integrity: Optional[str],
    sort_by: Optional[str],
    is_unfiltered_rank_sort: bool,
    checking_count: int,
) -> ContestSubmissionsResponse:
    candidate_filter: dict = {"contestId": contest_id}
    if norm_status == "SYSTEM_ERROR":
        candidate_filter["systemErrors"] = {"$exists": True}
    elif norm_status and norm_status != "ALL":
        candidate_filter["status"] = norm_status
    if clean_search:
        sq = re.escape(clean_search)
        candidate_filter["$or"] = [
            {"studentName": {"$regex": sq, "$options": "i"}},
            {"studentEmail": {"$regex": sq, "$options": "i"}},
            {"studentId": {"$regex": sq, "$options": "i"}},
        ]

    if norm_integrity in ("CLEAN", "FLAGGED") or sort_by == "infractions_desc":
        pipeline: List[Dict[str, Any]] = [
            {"$match": candidate_filter},
            {
                "$addFields": {
                    "_totalInfractions": {
                        "$add": [
                            {"$ifNull": ["$proctoring.tabSwitchCount", 0]},
                            {"$ifNull": ["$proctoring.copyPasteAttempts", 0]},
                            {"$ifNull": ["$proctoring.fullscreenExitCount", 0]},
                        ]
                    }
                }
            },
        ]
        if norm_integrity == "CLEAN":
            pipeline.append({"$match": {"_totalInfractions": 0}})
        elif norm_integrity == "FLAGGED":
            pipeline.append({"$match": {"_totalInfractions": {"$gt": 0}}})
        sort_dict: Dict[str, int] = {"totalScore": -1, "timeSpentSeconds": 1}
        if sort_by == "score_asc":
            sort_dict = {"totalScore": 1, "timeSpentSeconds": 1}
        elif sort_by == "time_asc":
            sort_dict = {"timeSpentSeconds": 1}
        elif sort_by == "infractions_desc":
            sort_dict = {"_totalInfractions": -1, "totalScore": -1, "timeSpentSeconds": 1}
        pipeline.append({
            "$facet": {
                "meta": [{"$count": "total"}],
                "items": [
                    {"$sort": sort_dict}, {"$skip": skip_num}, {"$limit": limit_num},
                    {"$project": CANDIDATE_LIST_PROJECTION},
                ],
            }
        })
        agg_res = list(coll.aggregate(pipeline))
        meta = agg_res[0].get("meta", []) if agg_res else []
        total_subs_count = int(meta[0].get("total", 0)) if meta else 0
        raw_docs = agg_res[0].get("items", []) if agg_res else []
    else:
        total_subs_count = coll.count_documents(candidate_filter)
        sort_spec = [("totalScore", -1), ("timeSpentSeconds", 1)]
        if sort_by == "score_asc":
            sort_spec = [("totalScore", 1), ("timeSpentSeconds", 1)]
        elif sort_by == "time_asc":
            sort_spec = [("timeSpentSeconds", 1)]
        raw_docs = list(
            coll.find(candidate_filter, CANDIDATE_LIST_PROJECTION)
            .sort(sort_spec)
            .skip(skip_num)
            .limit(limit_num)
        )

    total_pages = max(1, (total_subs_count + limit_num - 1) // limit_num)
    rank_map = {} if is_unfiltered_rank_sort else compute_contest_rank_map(coll, contest_id)
    items = [
        format_candidate_submission_item(
            s,
            rank=(skip_num + idx + 1) if is_unfiltered_rank_sort else rank_map.get(str(s.get("id") or s.get("_id") or ""), skip_num + idx + 1),
        )
        for idx, s in enumerate(raw_docs)
    ]
    return ContestSubmissionsResponse(
        submissions=items,
        totalSubmissions=total_subs_count,
        page=page_num,
        limit=limit_num,
        totalPages=total_pages,
        checkingCount=checking_count,
    )


def get_contest_submissions(
    service: Any,
    contest_id_or_slug: str,
    page: Optional[int] = 1,
    limit: Optional[int] = 10,
    search: Optional[str] = None,
    status: Optional[str] = None,
    integrity: Optional[str] = None,
    sort_by: Optional[str] = "rank_asc",
) -> ContestSubmissionsResponse:
    contest = service.get_contest(contest_id_or_slug)
    if not contest:
        raise ValueError(f"Contest '{contest_id_or_slug}' not found")

    checking_count = finish.auto_finalize_expired_sessions(service, contest)
    coll = service._get_submissions_coll()
    page_num = max(1, page or 1)
    limit_num = max(1, min(100, limit or 10))
    skip_num = (page_num - 1) * limit_num

    norm_status = status.strip().upper() if status else None
    norm_integrity = integrity.strip().upper() if integrity else None
    clean_search = search.strip() if search else ""
    is_unfiltered_rank_sort = (
        not clean_search
        and (not norm_status or norm_status == "ALL")
        and (not norm_integrity or norm_integrity == "ALL")
        and sort_by in (None, "", "rank_asc", "score_desc")
    )

    if coll is not None:
        return _list_from_mongo(
            coll, contest.id, page_num, limit_num, skip_num,
            clean_search, norm_status, norm_integrity, sort_by,
            is_unfiltered_rank_sort, checking_count,
        )

    all_contest_subs = []
    for s in service._memory_submissions.values():
        if s.get("contestId") == contest.id:
            clean = dict(s)
            clean["id"] = clean.get("id") or str(clean.get("_id"))
            clean.pop("_id", None)
            all_contest_subs.append(clean)

    rank_map: Dict[str, int] = {}
    if not is_unfiltered_rank_sort:
        ranked = sorted(all_contest_subs, key=lambda s: (-s.get("totalScore", 0), s.get("timeSpentSeconds", 999999)))
        for idx, rdoc in enumerate(ranked):
            rid = str(rdoc.get("id") or "")
            if rid:
                rank_map[rid] = idx + 1

    rows = all_contest_subs
    if norm_status == "SYSTEM_ERROR":
        rows = [s for s in rows if s.get("systemErrors")]
    elif norm_status and norm_status != "ALL":
        rows = [s for s in rows if s.get("status") == norm_status]
    if clean_search:
        sq = clean_search.lower()
        rows = [
            s for s in rows
            if sq in (s.get("studentName") or "").lower()
            or sq in (s.get("studentEmail") or "").lower()
            or sq in (s.get("studentId") or "").lower()
        ]
    if norm_integrity == "CLEAN":
        rows = [s for s in rows if _infractions_count(s) == 0]
    elif norm_integrity == "FLAGGED":
        rows = [s for s in rows if _infractions_count(s) > 0]

    if sort_by == "score_asc":
        rows.sort(key=lambda s: (s.get("totalScore", 0), s.get("timeSpentSeconds", 999999)))
    elif sort_by == "time_asc":
        rows.sort(key=lambda s: s.get("timeSpentSeconds", 999999))
    elif sort_by == "infractions_desc":
        rows.sort(key=lambda s: (-_infractions_count(s), -s.get("totalScore", 0), s.get("timeSpentSeconds", 999999)))
    else:
        rows.sort(key=lambda s: (-s.get("totalScore", 0), s.get("timeSpentSeconds", 999999)))

    total_subs_count = len(rows)
    total_pages = max(1, (total_subs_count + limit_num - 1) // limit_num)
    sliced = rows[skip_num : skip_num + limit_num]
    items = [
        format_candidate_submission_item(
            s, rank=(skip_num + idx + 1) if is_unfiltered_rank_sort else rank_map.get(str(s.get("id") or ""), skip_num + idx + 1)
        )
        for idx, s in enumerate(sliced)
    ]
    return ContestSubmissionsResponse(
        submissions=items, totalSubmissions=total_subs_count,
        page=page_num, limit=limit_num, totalPages=total_pages, checkingCount=checking_count,
    )
