"""Contest analytics computed from one projected read (no code, statements, or tests)."""
from __future__ import annotations

import statistics as _stats
from typing import Any, Dict, List, Optional, Tuple

from app.contests import candidates, finish
from app.contests.models import (
    ContestAnalyticsResponse,
    ProblemAcceptanceStat,
    ProctoringSummaryStats,
    QuestionAccuracyStat,
    ScoreBucket,
)

# Projection sent to MongoDB aggregation: extracts only needed counters, labels, and language keys.
_ANALYTICS_PROJECT = {
    "_id": 0,
    "status": 1,
    "totalScore": 1,
    "percentage": 1,
    "timeSpentSeconds": 1,
    "tabSwitchCount": {"$ifNull": ["$proctoring.tabSwitchCount", 0]},
    "copyPasteAttempts": {"$ifNull": ["$proctoring.copyPasteAttempts", 0]},
    "fullscreenExitCount": {"$ifNull": ["$proctoring.fullscreenExitCount", 0]},
    "mcqBreakdown": {
        "$map": {
            "input": {"$ifNull": ["$mcqBreakdown", []]},
            "as": "m",
            "in": {
                "questionId": "$$m.questionId",
                "title": "$$m.title",
                "category": "$$m.category",
                "difficulty": "$$m.difficulty",
                "isCorrect": "$$m.isCorrect",
            },
        }
    },
    "codingBreakdown": {
        "$map": {
            "input": {"$ifNull": ["$codingBreakdown", []]},
            "as": "b",
            "in": {
                "questionId": "$$b.questionId",
                "title": "$$b.title",
                "difficulty": "$$b.difficulty",
                "status": "$$b.status",
            },
        }
    },
    "cs": {
        "$map": {
            "input": {"$objectToArray": {"$ifNull": ["$codingState", {}]}},
            "as": "item",
            "in": {
                "qid": "$$item.k",
                "lang": "$$item.v.lastLanguage",
                "status": "$$item.v.status",
                "subId": "$$item.v.lastSubmissionId",
                "codeLangs": {
                    "$map": {
                        "input": {"$objectToArray": {"$ifNull": ["$$item.v.code", {}]}},
                        "as": "c",
                        "in": {
                            "k": "$$c.k",
                            "hasCode": {"$ne": [{"$ifNull": ["$$c.v", ""]}, ""]},
                        },
                    }
                },
            },
        }
    },
}


def accumulate_problem_languages(
    cb_entries: List[Dict[str, Any]],
    cs_entries: List[Dict[str, Any]],
    lang_counts_by_qid: Dict[str, Dict[str, int]],
) -> None:
    """Update per-problem language usage counts from a candidate's breakdown and state."""
    breakdown_status_map = {str(b.get("qid")): str(b.get("status") or "") for b in cb_entries if b.get("qid")}
    for entry in cs_entries:
        qid = str(entry.get("qid") or "")
        if not qid:
            continue
        state_status = str(entry.get("status") or "")
        cb_status = breakdown_status_map.get(qid, "")
        code_langs = entry.get("codeLangs") or []
        nonempty_langs = [str(c.get("k")).strip().lower() for c in code_langs if c.get("hasCode") and c.get("k")]
        was_attempted = (
            cb_status not in ("", "UNATTEMPTED")
            or state_status not in ("", "UNATTEMPTED")
            or bool(entry.get("subId"))
            or bool(nonempty_langs)
        )
        if not was_attempted:
            continue
        raw_lang = entry.get("lang")
        chosen_lang = str(raw_lang).strip().lower() if raw_lang else (nonempty_langs[0] if nonempty_langs else "")
        if chosen_lang:
            bucket = lang_counts_by_qid.setdefault(qid, {})
            bucket[chosen_lang] = bucket.get(chosen_lang, 0) + 1


def _compute_cohort_stats(rows: List[Dict[str, Any]]) -> Tuple[Dict[str, Any], List[float]]:
    total = len(rows)
    completed = [r for r in rows if r.get("status") == "SUBMITTED"]
    in_progress = sum(1 for r in rows if r.get("status") == "IN_PROGRESS")
    comp_count = len(completed)
    scores = [float(r.get("totalScore") or 0.0) for r in completed]
    percentages = [float(r.get("percentage") or 0.0) for r in completed]
    times = [int(r.get("timeSpentSeconds") or 0) for r in completed]
    nonzero_times = [t for t in times if t > 0]
    metrics = {
        "totalCandidates": total,
        "completedCount": comp_count,
        "inProgressCount": in_progress,
        "completionRate": round((comp_count / max(1, total)) * 100, 1) if total > 0 else 0.0,
        "averageScore": round(sum(scores) / len(scores), 1) if scores else 0.0,
        "medianScore": round(_stats.median(scores), 1) if scores else 0.0,
        "highestScore": max(scores) if scores else 0.0,
        "lowestScore": min(scores) if scores else 0.0,
        "averagePercentage": round(sum(percentages) / len(percentages), 1) if percentages else 0.0,
        "averageTimeSpentSeconds": int(sum(nonzero_times) / len(nonzero_times)) if nonzero_times else 0,
    }
    return metrics, percentages


def _compute_score_distribution(percentages: List[float], completed_count: int) -> List[ScoreBucket]:
    buckets = {"0-20%": 0, "21-40%": 0, "41-60%": 0, "61-80%": 0, "81-100%": 0}
    for pct in percentages:
        if pct <= 20:
            buckets["0-20%"] += 1
        elif pct <= 40:
            buckets["21-40%"] += 1
        elif pct <= 60:
            buckets["41-60%"] += 1
        elif pct <= 80:
            buckets["61-80%"] += 1
        else:
            buckets["81-100%"] += 1
    return [
        ScoreBucket(
            range=label,
            count=cnt,
            percentage=round((cnt / max(1, completed_count)) * 100, 1) if completed_count > 0 else 0.0,
        )
        for label, cnt in buckets.items()
    ]


def _compute_proctoring_stats(rows: List[Dict[str, Any]]) -> ProctoringSummaryStats:
    total = len(rows)
    tabs = copies = fs = clean = flagged = high_risk = 0
    for r in rows:
        t = int(r.get("tabSwitchCount") or 0)
        c = int(r.get("copyPasteAttempts") or 0)
        f = int(r.get("fullscreenExitCount") or 0)
        tabs += t
        copies += c
        fs += f
        infr = t + c + f
        if infr == 0:
            clean += 1
        else:
            flagged += 1
            if infr >= 3:
                high_risk += 1
    return ProctoringSummaryStats(
        totalTabSwitches=tabs,
        totalCopyPasteAttempts=copies,
        totalFullscreenExits=fs,
        totalInfractions=tabs + copies + fs,
        cleanCandidatesCount=clean,
        flaggedCandidatesCount=flagged,
        highRiskCandidatesCount=high_risk,
        cleanRate=round((clean / max(1, total)) * 100, 1) if total > 0 else 100.0,
    )


def _compute_mcq_stats(rows: List[Dict[str, Any]]) -> List[QuestionAccuracyStat]:
    by_q: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        if r.get("status") != "SUBMITTED":
            continue
        for item in r.get("mcqBreakdown") or []:
            qid = item.get("questionId")
            if not qid:
                continue
            qid_str = str(qid)
            entry = by_q.setdefault(qid_str, {
                "questionId": qid_str,
                "title": item.get("title") or f"Question {qid_str}",
                "category": item.get("category") or "General",
                "difficulty": item.get("difficulty") or "MEDIUM",
                "totalAttempts": 0,
                "correctCount": 0,
            })
            entry["totalAttempts"] += 1
            if item.get("isCorrect"):
                entry["correctCount"] += 1
    return [
        QuestionAccuracyStat(
            **e,
            accuracyRate=round((e["correctCount"] / max(1, e["totalAttempts"])) * 100, 1) if e["totalAttempts"] > 0 else 0.0,
        )
        for e in by_q.values()
    ]


def _compute_coding_stats(rows: List[Dict[str, Any]]) -> List[ProblemAcceptanceStat]:
    by_q: Dict[str, Dict[str, Any]] = {}
    lang_counts: Dict[str, Dict[str, int]] = {}
    for r in rows:
        if r.get("status") != "SUBMITTED":
            continue
        cb = r.get("codingBreakdown") or []
        accumulate_problem_languages(
            [{"qid": b.get("questionId"), "status": b.get("status")} for b in cb],
            r.get("cs") or [],
            lang_counts,
        )
        for item in cb:
            qid = item.get("questionId")
            if not qid:
                continue
            qid_str = str(qid)
            entry = by_q.setdefault(qid_str, {
                "questionId": qid_str,
                "title": item.get("title") or qid_str,
                "difficulty": item.get("difficulty") or "MEDIUM",
                "attemptedCount": 0,
                "acceptedCount": 0,
            })
            entry["attemptedCount"] += 1
            if item.get("status") == "ACCEPTED":
                entry["acceptedCount"] += 1
    return [
        ProblemAcceptanceStat(
            **e,
            acceptanceRate=round((e["acceptedCount"] / max(1, e["attemptedCount"])) * 100, 1) if e["attemptedCount"] > 0 else 0.0,
            languagesUsed=lang_counts.get(e["questionId"], {}),
        )
        for e in by_q.values()
    ]


def _memory_rows(service: Any, contest_id: str) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for s in service._memory_submissions.values():
        if s.get("contestId") != contest_id:
            continue
        proc = s.get("proctoring") or {}
        cs_entries = []
        for qid, st in (s.get("codingState") or {}).items():
            if isinstance(st, dict):
                code_dict = st.get("code") or {}
                cs_entries.append({
                    "qid": qid,
                    "lang": st.get("lastLanguage"),
                    "status": st.get("status"),
                    "subId": st.get("lastSubmissionId"),
                    "codeLangs": [{"k": k, "hasCode": bool(v)} for k, v in code_dict.items()],
                })
        rows.append({
            "status": s.get("status"),
            "totalScore": s.get("totalScore"),
            "percentage": s.get("percentage"),
            "timeSpentSeconds": s.get("timeSpentSeconds"),
            "tabSwitchCount": proc.get("tabSwitchCount", 0),
            "copyPasteAttempts": proc.get("copyPasteAttempts", 0),
            "fullscreenExitCount": proc.get("fullscreenExitCount", 0),
            "mcqBreakdown": s.get("mcqBreakdown") or [],
            "codingBreakdown": s.get("codingBreakdown") or [],
            "cs": cs_entries,
        })
    return rows


def get_contest_analytics(
    service: Any,
    contest_id_or_slug: str,
    page: Optional[int] = 1,
    limit: Optional[int] = 10,
    search: Optional[str] = None,
    status: Optional[str] = None,
    integrity: Optional[str] = None,
    sort_by: Optional[str] = "rank_asc",
    include_submissions: bool = True,
) -> ContestAnalyticsResponse:
    contest = service.get_contest(contest_id_or_slug)
    if not contest:
        raise ValueError(f"Contest '{contest_id_or_slug}' not found")

    checking_count = finish.auto_finalize_expired_sessions(service, contest)
    page_num = max(1, page or 1)
    limit_num = max(1, min(100, limit or 10))

    if include_submissions:
        sub_res = candidates.get_contest_submissions(
            service, contest.id, page=page_num, limit=limit_num,
            search=search, status=status, integrity=integrity, sort_by=sort_by,
        )
        lightweight_submissions = sub_res.submissions
        total_subs_count = sub_res.totalSubmissions
        total_pages = sub_res.totalPages
    else:
        lightweight_submissions, total_subs_count, total_pages = [], 0, 1

    coll = service._get_submissions_coll()
    if coll is not None:
        rows = list(coll.aggregate([{"$match": {"contestId": contest.id}}, {"$project": _ANALYTICS_PROJECT}]))
    else:
        rows = _memory_rows(service, contest.id)

    cohort, percentages = _compute_cohort_stats(rows)
    score_dist = _compute_score_distribution(percentages, cohort["completedCount"])
    proc_stats = _compute_proctoring_stats(rows)
    mcq_stats = _compute_mcq_stats(rows)
    coding_stats = _compute_coding_stats(rows)

    contest_summary = service._build_summary(
        contest, fallback_mcq_count=len(mcq_stats), fallback_coding_count=len(coding_stats)
    )
    return ContestAnalyticsResponse(
        contest=contest_summary,
        **cohort,
        scoreDistribution=score_dist,
        mcqStats={"totalQuestions": len(mcq_stats), "questions": [q.model_dump() for q in mcq_stats]},
        codingStats={"totalProblems": len(coding_stats), "problems": [p.model_dump() for p in coding_stats]},
        proctoringStats=proc_stats,
        submissions=lightweight_submissions,
        totalSubmissions=total_subs_count,
        page=page_num,
        limit=limit_num,
        totalPages=total_pages,
        checkingCount=checking_count,
    )
