"""Choosing, shaping, caching, storing, and reading contest questions (`contest_papers`).

Attempts created with `CONTEST_PAPERS_ENABLED=true` store only references:
    paper: { "mcqQuestions": ["<contestId>:<24hex>", ...], "codingQuestions": [...] }
while older attempts hold embedded copies. `read_session_questions` handles both forms.
"""
from __future__ import annotations

import hashlib
import json
import logging
import random
import time
from threading import Lock
from typing import Any, Dict, List, Optional, Tuple

from pymongo.errors import DuplicateKeyError

from app.contests.models import CodingSectionConfig, MCQSectionConfig, SelectionMode
from app.mcq.service import MCQService
from app.questions.limits import limits_by_language
from app.questions.service import QuestionService

logger = logging.getLogger(__name__)

CACHE_TTL_SECONDS = 30.0
_cache_lock = Lock()
_paper_doc_cache: Dict[Tuple[str, int, str], Tuple[float, Dict[str, Any]]] = {}
_pool_cache: Dict[Tuple[str, int, str, str], Tuple[float, List[Dict[str, Any]]]] = {}
_known_paper_ids: Dict[Tuple[str, int, str], float] = {}


def clear_contest_paper_cache() -> None:
    with _cache_lock:
        _paper_doc_cache.clear()
        _pool_cache.clear()
        _known_paper_ids.clear()


def find_contests_using_question(
    db: Any,
    kind: str,
    identifiers: List[Optional[str]],
    limit: int = 20,
) -> List[str]:
    """Return titles of contests that reference any of the given coding or MCQ question identifiers."""
    clean_ids = [str(i).strip() for i in identifiers if i and str(i).strip()]
    if db is None or not clean_ids:
        return []
    contests_coll = getattr(db, "contests", None)
    if contests_coll is None and hasattr(db, "__getitem__"):
        try:
            contests_coll = db["contests"]
        except Exception:
            contests_coll = None
    if contests_coll is None:
        return []

    if kind == "mcq":
        query: Dict[str, Any] = {"mcqConfig.questionIds": {"$in": clean_ids}}
    else:
        query = {
            "$or": [
                {"codingConfig.questionIds": {"$in": clean_ids}},
                {"codingConfig.randomRules.questionIds": {"$in": clean_ids}},
            ]
        }

    titles: List[str] = []
    for doc in contests_coll.find(query, {"title": 1, "id": 1}).limit(limit):
        title = str(doc.get("title") or doc.get("id") or "Untitled contest").strip()
        if title:
            titles.append(title)
    return titles


def _db_scope(db: Any) -> Tuple[str, int]:
    return (str(getattr(db, "name", "") or ""), id(db))


def _safe_get(obj: Any, key: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _papers_coll(db: Any):
    if db is None:
        return None
    if hasattr(db, "contest_papers"):
        return db.contest_papers
    return None


def _paper_id(contest_id: str, kind: str, question_doc: Dict[str, Any]) -> str:
    canonical = json.dumps(question_doc, sort_keys=True, separators=(",", ":"), default=str)
    digest = hashlib.sha256(f"{kind}:{canonical}".encode("utf-8")).hexdigest()[:24]
    return f"{contest_id}:{digest}"


def format_coding_question(question: Any) -> Dict[str, Any]:
    """Converts a Question object/dict into candidate-facing contest format."""
    examples = []
    for ex in _safe_get(question, "examples", []) or []:
        if hasattr(ex, "model_dump"):
            examples.append(ex.model_dump())
        elif isinstance(ex, dict):
            examples.append(ex)

    supported_langs = _safe_get(question, "supportedLanguages") or ["python", "node", "java", "cpp", "c"]
    raw_limits = _safe_get(question, "executionLimits")
    if hasattr(raw_limits, "model_dump"):
        exec_limits = raw_limits.model_dump()
    elif isinstance(raw_limits, dict):
        exec_limits = {k: int(v) for k, v in raw_limits.items() if v is not None}
    else:
        exec_limits = None

    diff = _safe_get(question, "difficulty", "MEDIUM")
    return {
        "id": _safe_get(question, "id"),
        "slug": _safe_get(question, "slug", ""),
        "title": _safe_get(question, "title", ""),
        "difficulty": getattr(diff, "value", str(diff)),
        "tags": _safe_get(question, "tags", []) or [],
        "statement": _safe_get(question, "statement", ""),
        "examples": examples,
        "constraints": _safe_get(question, "constraints", []) or [],
        "starterCode": _safe_get(question, "starterCode", {}) or {},
        "points": 10,
        "supportedLanguages": list(supported_langs),
        "executionLimits": exec_limits,
        "languageLimits": limits_by_language({f: _safe_get(question, f) for f in ("languageLimits", "executionLimits")}),
    }


def _mask_mcq(doc: Dict[str, Any]) -> Dict[str, Any]:
    """Remove correct answers and explanations before sending MCQs to candidates."""
    clean = dict(doc)
    clean.pop("explanation", None)
    masked_options = []
    for opt in clean.get("options", []):
        opt_copy = dict(opt)
        opt_copy.pop("isCorrect", None)
        opt_copy.pop("explanation", None)
        masked_options.append(opt_copy)
    clean["options"] = masked_options
    return clean


def _get_cached_pool(db: Any, kind: str, cache_tag: str) -> Optional[List[Dict[str, Any]]]:
    key = (*_db_scope(db), kind, cache_tag)
    now = time.monotonic()
    with _cache_lock:
        entry = _pool_cache.get(key)
        if entry is not None and now < entry[0]:
            return entry[1]
    return None


def _set_cached_pool(db: Any, kind: str, cache_tag: str, items: List[Dict[str, Any]]) -> None:
    key = (*_db_scope(db), kind, cache_tag)
    with _cache_lock:
        _pool_cache[key] = (time.monotonic() + CACHE_TTL_SECONDS, items)


def resolve_mcq_questions(db: Any, config: MCQSectionConfig) -> List[Dict[str, Any]]:
    """Select and mask MCQ questions according to manual or random config (30 s pool cache)."""
    cache_tag = json.dumps(config.model_dump(mode="json"), sort_keys=True)
    if config.mode == SelectionMode.MANUAL and config.questionIds:
        cached = _get_cached_pool(db, "mcq_manual", cache_tag)
        if cached is not None:
            return [dict(doc) for doc in cached]
        mcq_service = MCQService(db)
        selected_docs = [q.model_dump() for qid in config.questionIds if (q := mcq_service.get_question(qid))]
        masked = [_mask_mcq(doc) for doc in selected_docs]
        _set_cached_pool(db, "mcq_manual", cache_tag, masked)
        return masked

    all_mcqs_raw = _get_cached_pool(db, "mcq_all", "PUBLISHED")
    if all_mcqs_raw is None:
        all_mcqs_raw = [q.model_dump() for q in MCQService(db).list_questions(status="PUBLISHED", summary=False)]
        _set_cached_pool(db, "mcq_all", "PUBLISHED", all_mcqs_raw)

    by_category: Dict[str, List[Dict[str, Any]]] = {}
    for doc in all_mcqs_raw:
        by_category.setdefault(str(doc.get("category", "")).upper(), []).append(doc)

    selected_docs: List[Dict[str, Any]] = []
    seen_ids = set()
    if config.randomRules:
        for rule in config.randomRules:
            cat = rule.category.upper()
            pool = by_category.get(cat, []) if cat != "ALL" else all_mcqs_raw
            sample_size = min(len(pool), rule.count)
            if sample_size > 0:
                for item in random.sample(pool, sample_size):
                    iid = item.get("id")
                    if iid not in seen_ids:
                        seen_ids.add(iid)
                        selected_docs.append(item)
    else:
        target_count = config.totalQuestions or 25
        sample_size = min(len(all_mcqs_raw), target_count)
        selected_docs = random.sample(all_mcqs_raw, sample_size) if sample_size > 0 else []

    return [_mask_mcq(doc) for doc in selected_docs]


def _load_coding_published_pool(db: Any) -> List[Dict[str, Any]]:
    cached = _get_cached_pool(db, "coding_all", "PUBLISHED")
    if cached is not None:
        return cached
    raw = QuestionService(db).list_questions(status="PUBLISHED", summary=False, include_tests=False)
    formatted = [format_coding_question(q) for q in raw]
    _set_cached_pool(db, "coding_all", "PUBLISHED", formatted)
    return formatted


def resolve_coding_questions(db: Any, config: CodingSectionConfig) -> List[Dict[str, Any]]:
    """Select candidate-facing coding questions according to manual or random config."""
    if config.mode == SelectionMode.MANUAL and config.questionIds:
        cache_tag = json.dumps(config.questionIds, sort_keys=False)
        cached = _get_cached_pool(db, "coding_manual", cache_tag)
        if cached is not None:
            return [dict(doc) for doc in cached]
        q_service = QuestionService(db)
        selected = [
            format_coding_question(q)
            for qid in config.questionIds
            if (q := q_service.get_question(qid, include_tests=False))
        ]
        _set_cached_pool(db, "coding_manual", cache_tag, selected)
        return selected

    all_questions = _load_coding_published_pool(db)
    by_id = {str(q["id"]): q for q in all_questions}
    by_difficulty: Dict[str, List[Dict[str, Any]]] = {}
    for q in all_questions:
        by_difficulty.setdefault(str(q.get("difficulty", "MEDIUM")).upper(), []).append(q)

    selected_docs: List[Dict[str, Any]] = []
    selected_ids = set()
    if config.randomRules:
        q_service = QuestionService(db)
        for rule in config.randomRules:
            if rule.count <= 0:
                continue
            custom_ids = getattr(rule, "questionIds", None) or []
            if custom_ids:
                pool = []
                seen_pool = set()
                for qid in custom_ids:
                    if qid in seen_pool or qid in selected_ids:
                        continue
                    seen_pool.add(qid)
                    q_obj = by_id.get(qid)
                    if q_obj is None:
                        loaded = q_service.get_question(qid, include_tests=False)
                        q_obj = format_coding_question(loaded) if loaded else None
                    if q_obj:
                        pool.append(q_obj)
            else:
                diff = rule.difficulty.upper()
                raw_pool = by_difficulty.get(diff, []) if diff != "ALL" else all_questions
                pool = [q for q in raw_pool if q["id"] not in selected_ids]

            sample_size = min(len(pool), rule.count)
            if sample_size > 0:
                for item in random.sample(pool, sample_size):
                    if item["id"] not in selected_ids:
                        selected_docs.append(item)
                        selected_ids.add(item["id"])
    else:
        target_count = config.totalQuestions or 3
        sample_size = min(len(all_questions), target_count)
        selected_docs = random.sample(all_questions, sample_size) if sample_size > 0 else []

    return selected_docs


def resolve_coding_question_pool(db: Any, config: CodingSectionConfig) -> List[Dict[str, Any]]:
    """Returns all coding questions in the configured contest pool (for post-completion review)."""
    q_service = QuestionService(db)
    pool_docs: List[Dict[str, Any]] = []
    seen_ids = set()

    def _append_qid(qid: str, by_id: Optional[Dict[str, Dict[str, Any]]] = None) -> None:
        if not qid or qid in seen_ids:
            return
        q_obj = by_id.get(qid) if by_id else None
        if q_obj is None:
            loaded = q_service.get_question(qid, include_tests=False)
            q_obj = format_coding_question(loaded) if loaded else None
        if q_obj:
            seen_ids.add(qid)
            pool_docs.append(q_obj)

    if config.mode == SelectionMode.MANUAL and config.questionIds:
        for qid in config.questionIds:
            _append_qid(qid)
        return pool_docs

    all_questions = _load_coding_published_pool(db)
    by_id = {str(q["id"]): q for q in all_questions}
    if config.randomRules:
        for rule in config.randomRules:
            custom_ids = getattr(rule, "questionIds", None) or []
            if custom_ids:
                for qid in custom_ids:
                    _append_qid(qid, by_id)
            elif rule.count > 0:
                diff = rule.difficulty.upper()
                for q in all_questions:
                    if diff == "ALL" or str(q.get("difficulty", "")).upper() == diff:
                        _append_qid(str(q["id"]), by_id)
    else:
        for q in all_questions:
            _append_qid(str(q["id"]), by_id)
    return pool_docs


def store_contest_papers(
    db: Any,
    contest_id: str,
    mcq_docs: List[Dict[str, Any]],
    coding_docs: List[Dict[str, Any]],
) -> Dict[str, List[str]]:
    """Persist each question version once under `<contestId>:<sha256[:24]>`. Never updates existing."""
    coll = _papers_coll(db)
    scope = _db_scope(db)
    now = time.monotonic()

    def _save_kind(kind: str, docs: List[Dict[str, Any]]) -> List[str]:
        ids: List[str] = []
        for q_doc in docs:
            pid = _paper_id(contest_id, kind, q_doc)
            ids.append(pid)
            cache_key = (*scope, pid)
            with _cache_lock:
                known_until = _known_paper_ids.get(cache_key)
            if known_until is not None and now < known_until:
                continue
            if coll is not None:
                paper_record = {
                    "_id": pid,
                    "contestId": contest_id,
                    "kind": kind,
                    "questionId": str(q_doc.get("id") or ""),
                    "question": q_doc,
                }
                try:
                    coll.insert_one(paper_record)
                except DuplicateKeyError:
                    pass
            with _cache_lock:
                _known_paper_ids[cache_key] = now + CACHE_TTL_SECONDS
                _paper_doc_cache[cache_key] = (now + CACHE_TTL_SECONDS, q_doc)
        return ids

    return {
        "mcqQuestions": _save_kind("mcqQuestions", mcq_docs),
        "codingQuestions": _save_kind("codingQuestions", coding_docs),
    }


def _fetch_papers_by_ids(db: Any, ids: List[str]) -> List[Dict[str, Any]]:
    if not ids:
        return []
    scope = _db_scope(db)
    now = time.monotonic()
    found: Dict[str, Dict[str, Any]] = {}
    missing: List[str] = []

    with _cache_lock:
        for pid in ids:
            entry = _paper_doc_cache.get((*scope, pid))
            if entry is not None and now < entry[0]:
                found[pid] = entry[1]
            else:
                missing.append(pid)

    coll = _papers_coll(db)
    if missing and coll is not None:
        for doc in coll.find({"_id": {"$in": missing}}, {"_id": 1, "question": 1}):
            pid = str(doc["_id"])
            q_doc = doc.get("question")
            if isinstance(q_doc, dict):
                found[pid] = q_doc
                with _cache_lock:
                    _paper_doc_cache[(*scope, pid)] = (now + CACHE_TTL_SECONDS, q_doc)

    # Preserve exact order of ids from session.paper
    return [found[pid] for pid in ids if pid in found]


def read_session_questions(db: Any, session_doc: Optional[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Single reader for both new `paper` reference sessions and legacy embedded-copy sessions."""
    if not session_doc:
        return [], []
    paper = session_doc.get("paper")
    if isinstance(paper, dict):
        mcq_ids = [str(i) for i in (paper.get("mcqQuestions") or [])]
        coding_ids = [str(i) for i in (paper.get("codingQuestions") or [])]
        return _fetch_papers_by_ids(db, mcq_ids), _fetch_papers_by_ids(db, coding_ids)
    return list(session_doc.get("mcqQuestions") or []), list(session_doc.get("codingQuestions") or [])


def delete_contest_papers(db: Any, contest_id: str) -> None:
    coll = _papers_coll(db)
    if coll is not None:
        coll.delete_many({"contestId": contest_id})
    clear_contest_paper_cache()
