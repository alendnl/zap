import re
import time
import uuid
from datetime import datetime, timezone
from threading import Lock
from typing import Optional, List, Dict, Any, Tuple, Union
from app.mcq.models import (
    MCQQuestion,
    MCQQuestionCreate,
    MCQQuestionUpdate,
    MCQQuestionSummary,
    MCQOption,
    MCQCountsResponse,
    DEFAULT_MCQ_CATEGORIES,
    DEFAULT_MCQ_STATUSES,
)

MCQ_COUNTS_CACHE_TTL_SECONDS = 30.0
MAX_MCQ_LIST_LIMIT = 100
_counts_cache_lock = Lock()
_counts_cache: Dict[Tuple[str, int], Tuple[float, MCQCountsResponse]] = {}


def clear_mcq_counts_cache() -> None:
    with _counts_cache_lock:
        _counts_cache.clear()


def _invalidate_mcq_and_overview_caches() -> None:
    clear_mcq_counts_cache()
    from app.admin.overview import clear_admin_caches
    clear_admin_caches()


def _preserve_option_ids(
    incoming_options: List[Dict[str, Any]],
    existing_options: List[MCQOption],
) -> List[Dict[str, Any]]:
    """Keep existing option IDs on edit because saved contest attempts store them."""
    existing_ids = [opt.id for opt in existing_options if opt.id]
    existing_id_set = set(existing_ids)
    used_ids: set[str] = set()
    resolved: List[Dict[str, Any]] = []

    for idx, opt in enumerate(incoming_options):
        copy = dict(opt)
        incoming_id = str(copy.get("id") or "").strip()
        if incoming_id and incoming_id in existing_id_set and incoming_id not in used_ids:
            copy["id"] = incoming_id
            used_ids.add(incoming_id)
        elif not incoming_id and idx < len(existing_ids) and existing_ids[idx] not in used_ids:
            copy["id"] = existing_ids[idx]
            used_ids.add(existing_ids[idx])
        elif not incoming_id:
            copy["id"] = str(uuid.uuid4())
        else:
            copy["id"] = incoming_id
            used_ids.add(incoming_id)
        resolved.append(copy)
    return resolved


def _normalize_agg_key(val: Any) -> str:
    if val is None:
        return ""
    raw = val.value if hasattr(val, "value") else str(val)
    key = raw.strip().upper()
    if "." in key:
        key = key.rsplit(".", 1)[-1]
    return key


def compute_mcq_counts(coll) -> MCQCountsResponse:
    """Compute global MCQ counts by category and status via lightweight Mongo aggregation."""
    by_category: Dict[str, int] = {c: 0 for c in DEFAULT_MCQ_CATEGORIES}
    by_status: Dict[str, int] = {s: 0 for s in DEFAULT_MCQ_STATUSES}
    if coll is None:
        return MCQCountsResponse(total=0, byCategory=by_category, byStatus=by_status)

    total = 0
    try:
        total = int(coll.count_documents({}))
        facet_res = list(
            coll.aggregate([
                {
                    "$facet": {
                        "categories": [
                            {"$group": {"_id": {"$toUpper": {"$ifNull": ["$category", ""]}}, "count": {"$sum": 1}}}
                        ],
                        "statuses": [
                            {"$group": {"_id": {"$toUpper": {"$ifNull": ["$status", ""]}}, "count": {"$sum": 1}}}
                        ],
                    }
                }
            ])
        )
        if facet_res:
            for row in facet_res[0].get("categories", []):
                cat = _normalize_agg_key(row.get("_id"))
                if cat:
                    by_category[cat] = by_category.get(cat, 0) + int(row.get("count", 0))
            for row in facet_res[0].get("statuses", []):
                st = _normalize_agg_key(row.get("_id"))
                if st:
                    by_status[st] = by_status.get(st, 0) + int(row.get("count", 0))
    except Exception:
        pass

    return MCQCountsResponse(total=total, byCategory=by_category, byStatus=by_status)


def _to_mcq_summary(doc: Dict[str, Any]) -> MCQQuestionSummary:
    opts = doc.get("options", [])
    return MCQQuestionSummary(
        id=doc.get("id"),
        slug=doc.get("slug"),
        title=doc.get("title", ""),
        category=doc.get("category", "DSA"),
        difficulty=doc.get("difficulty", "EASY"),
        tags=doc.get("tags", []),
        questionType=doc.get("questionType", "text"),
        statement=doc.get("statement", ""),
        codeSnippet=doc.get("codeSnippet"),
        codeLanguage=doc.get("codeLanguage"),
        imageUrl=doc.get("imageUrl"),
        optionsCount=len(opts),
        correctOptionsCount=0,
        points=doc.get("points", 1),
        status=doc.get("status", "PUBLISHED"),
        createdAt=doc.get("createdAt", ""),
        updatedAt=doc.get("updatedAt") or None,
    )


def slugify(text: str) -> str:
    slug = text.lower().strip()
    slug = re.sub(r"[^\w\s-]", "", slug)
    slug = re.sub(r"[\s_-]+", "-", slug)
    return slug.strip("-")


class MCQService:
    def __init__(self, db):
        self.db = db
        self._memory_store: Dict[str, Dict[str, Any]] = {}

    def _get_collection(self):
        if self.db is not None:
            if hasattr(self.db, "mcq_questions"):
                return self.db.mcq_questions
            if hasattr(self.db, "__getitem__"):
                try:
                    return self.db["mcq_questions"]
                except Exception:
                    pass
        return None

    def create_question(self, data: MCQQuestionCreate) -> MCQQuestion:
        payload = data.model_dump()
        qid = payload.get("id") or str(uuid.uuid4())
        payload["id"] = qid

        # Generate slug if empty
        if not payload.get("slug"):
            base_slug = slugify(payload["title"])
            payload["slug"] = f"{base_slug}-{qid[:8]}"

        # Ensure option IDs exist
        options = []
        for opt in payload.get("options", []):
            if isinstance(opt, dict):
                opt_copy = dict(opt)
                if not opt_copy.get("id"):
                    opt_copy["id"] = str(uuid.uuid4())
                options.append(opt_copy)
            else:
                options.append(opt)
        payload["options"] = options

        now = datetime.now(timezone.utc).isoformat()
        payload.setdefault("createdAt", now)
        payload.setdefault("updatedAt", now)
        payload.setdefault("version", 1)

        question = MCQQuestion(**payload)
        doc = question.model_dump()
        doc["_id"] = question.id

        coll = self._get_collection()
        if coll is not None:
            coll.insert_one(doc)
        else:
            self._memory_store[question.id] = doc

        _invalidate_mcq_and_overview_caches()
        return question

    def get_question(self, question_id: str) -> Optional[MCQQuestion]:
        coll = self._get_collection()
        if coll is not None:
            query_filter = [{"_id": question_id}, {"id": question_id}, {"slug": question_id}]
            try:
                from bson import ObjectId
                if ObjectId.is_valid(question_id):
                    query_filter.append({"_id": ObjectId(question_id)})
            except Exception:
                pass

            doc = coll.find_one({"$or": query_filter})
            if doc:
                if not doc.get("id") and "_id" in doc:
                    doc["id"] = str(doc["_id"])
                doc.pop("_id", None)
                return MCQQuestion(**doc)
            return None

        # Memory store fallback
        doc = self._memory_store.get(question_id)
        if doc:
            clean = dict(doc)
            if not clean.get("id") and "_id" in clean:
                clean["id"] = str(clean["_id"])
            clean.pop("_id", None)
            return MCQQuestion(**clean)

        for item in self._memory_store.values():
            if item.get("slug") == question_id:
                clean = dict(item)
                if not clean.get("id") and "_id" in clean:
                    clean["id"] = str(clean["_id"])
                clean.pop("_id", None)
                return MCQQuestion(**clean)

        return None

    def get_questions(self, question_ids: List[str]) -> Dict[str, MCQQuestion]:
        """Like get_question for each id, in one read."""
        coll = self._get_collection()
        if coll is None:
            found = {i: self.get_question(i) for i in question_ids}
            return {i: q for i, q in found.items() if q}
        from bson import ObjectId
        object_ids = [ObjectId(i) for i in question_ids if ObjectId.is_valid(i)]
        by_name: Dict[str, MCQQuestion] = {}
        for doc in coll.find({"$or": [
            {"_id": {"$in": question_ids + object_ids}}, {"id": {"$in": question_ids}}, {"slug": {"$in": question_ids}},
        ]}):
            names = [str(doc.pop("_id")), doc.get("id"), doc.get("slug")]
            doc["id"] = doc.get("id") or names[0]
            question = MCQQuestion(**doc)
            by_name.update({name: question for name in names if name})
        return {i: by_name[i] for i in question_ids if i in by_name}

    def list_questions(
        self,
        category: Optional[str] = None,
        difficulty: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
        page: Optional[int] = None,
        limit: Optional[int] = None,
        summary: bool = True,
    ) -> Union[List[Union[MCQQuestionSummary, MCQQuestion]], Dict[str, Any]]:
        coll = self._get_collection()

        query: Dict[str, Any] = {}
        if category and category.upper() != "ALL":
            query["category"] = {"$regex": f"^{re.escape(category)}$", "$options": "i"}
        if difficulty and difficulty.upper() != "ALL":
            query["difficulty"] = difficulty.upper()
        if status and status.upper() != "ALL":
            query["status"] = status.upper()

        if search and search.strip():
            clean_search = search.strip()
            regex_query = {"$regex": re.escape(clean_search), "$options": "i"}
            query["$or"] = [
                {"title": regex_query},
                {"statement": regex_query},
                {"category": regex_query},
                {"tags": regex_query},
            ]

        results = []
        if coll is not None:
            projection = None
            if summary:
                projection = {
                    "_id": 1,
                    "id": 1,
                    "slug": 1,
                    "title": 1,
                    "category": 1,
                    "difficulty": 1,
                    "tags": 1,
                    "questionType": 1,
                    "statement": 1,
                    "codeSnippet": 1,
                    "codeLanguage": 1,
                    "imageUrl": 1,
                    "points": 1,
                    "status": 1,
                    "createdAt": 1,
                    "updatedAt": 1,
                    "options.id": 1,
                }
            effective_limit = min(max(1, limit), MAX_MCQ_LIST_LIMIT) if limit is not None else MAX_MCQ_LIST_LIMIT
            cursor = coll.find(query, projection).sort("createdAt", -1) if projection else coll.find(query).sort("createdAt", -1)
            total = coll.count_documents(query) if page is not None and limit is not None else 0

            if page is not None and limit is not None:
                skip = (max(1, page) - 1) * effective_limit
                cursor = cursor.skip(skip).limit(effective_limit)
            else:
                cursor = cursor.limit(MAX_MCQ_LIST_LIMIT)

            for doc in cursor:
                if not doc.get("id") and "_id" in doc:
                    doc["id"] = str(doc["_id"])
                doc.pop("_id", None)
                if summary:
                    results.append(_to_mcq_summary(doc))
                else:
                    results.append(MCQQuestion(**doc))

            if page is not None and limit is not None:
                return {
                    "items": results,
                    "total": total,
                    "page": max(1, page),
                    "limit": effective_limit,
                    "totalPages": max(1, (total + effective_limit - 1) // effective_limit),
                }
            return results

        # Memory store fallback
        for doc in self._memory_store.values():
            # Apply filters
            if category and category.upper() != "ALL":
                if doc.get("category", "").upper() != category.upper():
                    continue
            if difficulty and difficulty.upper() != "ALL":
                if doc.get("difficulty", "").upper() != difficulty.upper():
                    continue
            if status and status.upper() != "ALL":
                if doc.get("status", "").upper() != status.upper():
                    continue
            if search and search.strip():
                term = search.strip().lower()
                title_match = term in doc.get("title", "").lower()
                stmt_match = term in doc.get("statement", "").lower()
                cat_match = term in doc.get("category", "").lower()
                tag_match = any(term in t.lower() for t in doc.get("tags", []))
                if not (title_match or stmt_match or cat_match or tag_match):
                    continue

            clean = dict(doc)
            if not clean.get("id") and "_id" in clean:
                clean["id"] = str(clean["_id"])
            clean.pop("_id", None)

            if summary:
                results.append(_to_mcq_summary(clean))
            else:
                results.append(MCQQuestion(**clean))

        if page is not None and limit is not None:
            total = len(results)
            skip = (page - 1) * limit
            sliced = results[skip : skip + limit]
            return {
                "items": sliced,
                "total": total,
                "page": page,
                "limit": limit,
                "totalPages": max(1, (total + limit - 1) // limit),
            }
        return results

    def get_counts(self) -> MCQCountsResponse:
        """Return global MCQ counts across all categories and statuses (cached 30 s)."""
        coll = self._get_collection()
        if coll is not None:
            key = (str(getattr(self.db, "name", "") or ""), id(self.db))
            now = time.monotonic()
            with _counts_cache_lock:
                entry = _counts_cache.get(key)
                if entry is not None and entry[0] > now:
                    return entry[1]
            counts = compute_mcq_counts(coll)
            with _counts_cache_lock:
                _counts_cache[key] = (time.monotonic() + MCQ_COUNTS_CACHE_TTL_SECONDS, counts)
            return counts

        by_category: Dict[str, int] = {c: 0 for c in DEFAULT_MCQ_CATEGORIES}
        by_status: Dict[str, int] = {s: 0 for s in DEFAULT_MCQ_STATUSES}
        for doc in self._memory_store.values():
            cat = _normalize_agg_key(doc.get("category"))
            if cat:
                by_category[cat] = by_category.get(cat, 0) + 1
            st = _normalize_agg_key(doc.get("status"))
            if st:
                by_status[st] = by_status.get(st, 0) + 1
        return MCQCountsResponse(
            total=len(self._memory_store),
            byCategory=by_category,
            byStatus=by_status,
        )

    def update_question(self, question_id: str, data: MCQQuestionUpdate) -> Optional[MCQQuestion]:
        coll = self._get_collection()
        existing = self.get_question(question_id)
        if not existing:
            return None

        update_data = data.model_dump(exclude_unset=True)
        if not update_data:
            return existing

        if "options" in update_data and update_data["options"] is not None:
            update_data["options"] = _preserve_option_ids(update_data["options"], existing.options)

        update_data["updatedAt"] = datetime.now(timezone.utc).isoformat()
        update_data["version"] = existing.version + 1

        if coll is not None:
            coll.update_one(
                {"$or": [{"_id": existing.id}, {"id": existing.id}]},
                {"$set": update_data}
            )
            _invalidate_mcq_and_overview_caches()
            return self.get_question(existing.id)

        doc = self._memory_store.get(existing.id)
        if doc:
            doc.update(update_data)
            _invalidate_mcq_and_overview_caches()
            return self.get_question(existing.id)

        return None

    def delete_question(self, question_id: str) -> bool:
        coll = self._get_collection()
        existing = self.get_question(question_id)
        if not existing:
            return False

        if coll is not None:
            res = coll.delete_one({"$or": [{"_id": existing.id}, {"id": existing.id}]})
            if res.deleted_count > 0:
                _invalidate_mcq_and_overview_caches()
                return True
            return False

        if existing.id in self._memory_store:
            del self._memory_store[existing.id]
            _invalidate_mcq_and_overview_caches()
            return True

        return False

