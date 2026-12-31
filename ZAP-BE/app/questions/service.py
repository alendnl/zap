import re
import time
from datetime import datetime, timezone
from threading import Lock
from typing import Any, Dict, List, Optional, Tuple, Union

from app.config import get_settings
from app.questions.limits import check_language_limits, edited_limits, limits_by_language
from app.questions.models import (
    TEST_PREVIEW_CHARS,
    AdminQuestionDetail,
    Solution,
    AdminTestCaseSummary,
    IOSchema,
    Question,
    QuestionCreate,
    QuestionSummary,
    QuestionUpdate,
    TestCase,
    TestCaseTextResponse,
    TestCounts,
)
from app.questions.schema_utils import validate_io_schema_and_testcases
from app.questions.stored_tests import load_tests, save_tests

CACHE_TTL_SECONDS = 30.0
MAX_LIST_LIMIT = 100
_NO_TESTS_STAGE = {"$project": {"testCases": 0}}

_cache_lock = Lock()
_student_detail_cache: Dict[Tuple[Any, ...], Tuple[float, dict]] = {}
_published_list_cache: Dict[Tuple[Any, ...], Tuple[float, Any]] = {}


class QuestionVersionConflictError(Exception):
    """Raised when an update's version does not match the saved question."""


def clear_question_cache() -> None:
    with _cache_lock:
        _student_detail_cache.clear()
        _published_list_cache.clear()
    from app.admin.overview import clear_admin_caches
    clear_admin_caches()


def _is_hidden_tc(tc: Any) -> bool:
    vis = tc.get("visibility") if isinstance(tc, dict) else getattr(tc, "visibility", None)
    return vis == "HIDDEN"


def _is_enabled_tc(tc: Any) -> bool:
    enabled = tc.get("enabled", True) if isinstance(tc, dict) else getattr(tc, "enabled", True)
    return enabled is not False


def _split_testcase_counts(test_cases: Optional[List[Any]]) -> tuple[int, int]:
    """Return (public_count, hidden_count) for a question's testCases list."""
    tcs = test_cases or []
    hidden = sum(1 for tc in tcs if _is_hidden_tc(tc))
    return len(tcs) - hidden, hidden


def compute_test_counts(test_cases: Optional[List[Any]]) -> Dict[str, int]:
    """Count enabled public and hidden tests for storage in `testCounts`."""
    public = 0
    hidden = 0
    for tc in test_cases or []:
        if not _is_enabled_tc(tc):
            continue
        if _is_hidden_tc(tc):
            hidden += 1
        else:
            public += 1
    return {"public": public, "hidden": hidden}


def _tc_counts_stage() -> Dict[str, Any]:
    """Uses stored `testCounts` when present, falling back to counting enabled `testCases` for older docs."""
    fallback_public = {
        "$size": {
            "$filter": {
                "input": {"$ifNull": ["$testCases", []]},
                "as": "tc",
                "cond": {
                    "$and": [
                        {"$ne": ["$$tc.enabled", False]},
                        {"$ne": [{"$ifNull": ["$$tc.visibility", "PUBLIC"]}, "HIDDEN"]},
                    ]
                },
            }
        }
    }
    fallback_hidden = {
        "$size": {
            "$filter": {
                "input": {"$ifNull": ["$testCases", []]},
                "as": "tc",
                "cond": {
                    "$and": [
                        {"$ne": ["$$tc.enabled", False]},
                        {"$eq": [{"$ifNull": ["$$tc.visibility", "PUBLIC"]}, "HIDDEN"]},
                    ]
                },
            }
        }
    }
    return {
        "$set": {
            "publicTestCasesCount": {"$ifNull": ["$testCounts.public", fallback_public]},
            "hiddenTestCasesCount": {"$ifNull": ["$testCounts.hidden", fallback_hidden]},
        }
    }


def _strip_hidden_tc_stage() -> Dict[str, Any]:
    """Aggregation stage filtering out HIDDEN testCases at the DB layer."""
    return {
        "$set": {
            "testCases": {
                "$filter": {
                    "input": {"$ifNull": ["$testCases", []]},
                    "as": "tc",
                    "cond": {"$ne": [{"$ifNull": ["$$tc.visibility", "PUBLIC"]}, "HIDDEN"]},
                }
            }
        }
    }


def _id_filter(question_id: str, include_slug: bool = False) -> List[Dict[str, Any]]:
    clauses: List[Dict[str, Any]] = [{"_id": question_id}, {"id": question_id}]
    if include_slug:
        clauses.append({"slug": question_id})
    try:
        from bson import ObjectId

        if ObjectId.is_valid(question_id):
            clauses.append({"_id": ObjectId(question_id)})
    except Exception:
        pass
    return clauses


def _refuse_unloaded(tests: List[Dict[str, Any]], stored: List[Dict[str, Any]]) -> None:
    """Refuse an empty full test in place of a big stored test (keep: true is allowed)."""
    ids = {tc.get("id") for tc in stored}
    for tc in tests:
        if tc.get("keep") is True:
            continue
        if tc.get("id") in ids and not tc.get("input") and not tc.get("expectedOutput"):
            raise ValueError(
                f"Test case '{tc.get('id')}' is big and its text is missing here. Nothing was saved. "
                "Reload the page and edit the question again. To remove the test, delete it."
            )


def _merge_update_tests(
    requested: List[Dict[str, Any]],
    saved_tests: List[Dict[str, Any]],
) -> tuple[List[Dict[str, Any]], List[bool]]:
    """Resolve `keep: true` entries from `saved_tests` in the requested order.

    Returns (merged_tests, is_kept_flags). Raises ValueError (422) on unknown kept id.
    """
    saved_by_id = {str(tc.get("id")): tc for tc in saved_tests if tc.get("id") is not None}
    merged: List[Dict[str, Any]] = []
    kept_flags: List[bool] = []

    for item in requested:
        if item.get("keep") is True:
            tid = str(item.get("id") or "")
            saved = saved_by_id.get(tid)
            if saved is None:
                raise ValueError(f"Unknown test case id '{tid}' in keep request.")
            vis = item.get("visibility", saved.get("visibility", "PUBLIC"))
            if hasattr(vis, "value"):
                vis = vis.value
            resolved = {
                **saved,
                "id": tid,
                "visibility": vis,
                "enabled": item.get("enabled", saved.get("enabled", True)),
            }
            merged.append(resolved)
            kept_flags.append(True)
        else:
            clean = dict(item)
            clean.pop("keep", None)
            clean.pop("inputChars", None)
            clean.pop("expectedOutputChars", None)
            clean.pop("isBig", None)
            merged.append(clean)
            kept_flags.append(False)

    return merged, kept_flags


def _to_admin_tc_summary(tc: Dict[str, Any]) -> AdminTestCaseSummary:
    stored_ref = tc.get("stored")
    if isinstance(stored_ref, dict):
        in_chars = int(stored_ref.get("inputChars") or 0)
        out_chars = int(stored_ref.get("expectedOutputChars") or 0)
        return AdminTestCaseSummary(
            id=str(tc.get("id") or ""),
            visibility=tc.get("visibility", "PUBLIC"),
            enabled=tc.get("enabled", True) is not False,
            inputChars=in_chars,
            expectedOutputChars=out_chars,
            inputPreview="",
            expectedOutputPreview="",
            stored=True,
        )
    inp = str(tc.get("input") or "")
    out = str(tc.get("expectedOutput") or "")
    return AdminTestCaseSummary(
        id=str(tc.get("id") or ""),
        visibility=tc.get("visibility", "PUBLIC"),
        enabled=tc.get("enabled", True) is not False,
        inputChars=len(inp),
        expectedOutputChars=len(out),
        inputPreview=inp[:TEST_PREVIEW_CHARS],
        expectedOutputPreview=out[:TEST_PREVIEW_CHARS],
        stored=False,
    )


def _strip_big_public_tests(tests: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    cap = get_settings().TEST_STORAGE_CAP_CHARS
    cleaned: List[Dict[str, Any]] = []
    for tc in tests:
        stored_ref = tc.get("stored")
        if isinstance(stored_ref, dict):
            in_chars = int(stored_ref.get("inputChars") or 0)
            out_chars = int(stored_ref.get("expectedOutputChars") or 0)
            cleaned.append(
                {
                    "id": tc.get("id", ""),
                    "visibility": tc.get("visibility", "PUBLIC"),
                    "enabled": tc.get("enabled", True) is not False,
                    "input": "",
                    "expectedOutput": "",
                    "inputChars": in_chars,
                    "expectedOutputChars": out_chars,
                    "isBig": True,
                }
            )
            continue
        inp = str(tc.get("input") or "")
        out = str(tc.get("expectedOutput") or "")
        if len(inp) + len(out) > cap:
            cleaned.append(
                {
                    "id": tc.get("id", ""),
                    "visibility": tc.get("visibility", "PUBLIC"),
                    "enabled": tc.get("enabled", True) is not False,
                    "input": "",
                    "expectedOutput": "",
                    "inputChars": len(inp),
                    "expectedOutputChars": len(out),
                    "isBig": True,
                }
            )
        else:
            cleaned.append(tc)
    return cleaned


def _question(doc: Dict[str, Any]) -> Question:
    """Build the question from its document, with the texts of all its tests."""
    if doc.get("testCases"):
        doc["testCases"] = load_tests(doc["testCases"])
    return Question(**doc)


class QuestionService:
    def __init__(self, db):
        self.db = db
        # Internal memory store fallback if db is None or mongomock dict
        self._memory_store: Dict[str, Dict[str, Any]] = {}

    def _get_collection(self):
        if self.db is not None and hasattr(self.db, "questions"):
            return self.db.questions
        return None

    def create_question(self, data: QuestionCreate) -> Question:
        check_language_limits(data.languageLimits or {})
        limits = limits_by_language(
            data.model_dump(include={"executionLimits", "languageLimits"}, exclude_unset=True)
        )
        question = Question(**{**data.model_dump(), "languageLimits": limits})
        _, hidden_count = _split_testcase_counts(question.testCases)
        question.hiddenTestCasesCount = hidden_count
        counts = compute_test_counts(question.testCases)
        question.testCounts = TestCounts(**counts)
        if question.ioSchema is not None:
            validate_io_schema_and_testcases(question.ioSchema, question.testCases)

        coll = self._get_collection()
        doc = question.model_dump()
        doc["_id"] = question.id
        doc.pop("hiddenTestCasesCount", None)
        doc["testCounts"] = counts
        doc["testCases"] = save_tests(doc["testCases"])
        if coll is not None:
            coll.insert_one(doc)
        else:
            self._memory_store[question.id] = doc
        clear_question_cache()
        return question

    def get_question(
        self, question_id: str, include_hidden: bool = False, include_tests: bool = True
    ) -> Optional[Question]:
        """Full question (used by executor and internal callers). Downloads stored test texts."""
        doc = self._find_document(question_id, include_hidden, include_tests)
        return _question(doc) if doc else None

    def _cache_scope(self) -> Tuple[str, int]:
        return (str(getattr(self.db, "name", "") or ""), id(self.db))

    def get_student_question(self, question_id: str) -> Optional[Question]:
        """Student detail: no reference solutions, hidden tests filtered in MongoDB, big public
        tests omit text."""
        cache_key = (*self._cache_scope(), question_id)
        now = time.monotonic()
        with _cache_lock:
            entry = _student_detail_cache.get(cache_key)
            if entry is not None and now < entry[0]:
                return Question(**entry[1])

        doc = self._find_document(question_id, include_hidden=False, include_tests=True)
        if not doc:
            return None
        doc["testCases"] = _strip_big_public_tests(doc.get("testCases") or [])
        doc["solutions"] = []
        question = Question(**doc)
        with _cache_lock:
            _student_detail_cache[cache_key] = (now + CACHE_TTL_SECONDS, question.model_dump())
        return question

    def get_solutions(self, question_id: str) -> Optional[List[Solution]]:
        """Admin only: the reference solutions of a question."""
        doc = self._find_document(question_id, include_hidden=False, include_tests=False)
        return None if doc is None else [Solution(**item) for item in doc.get("solutions") or []]

    def get_admin_question_detail(self, question_id: str) -> Optional[AdminQuestionDetail]:
        """Admin editor view: all fields, but tests have only sizes and 200-char previews."""
        doc = self._find_document(question_id, include_hidden=True, include_tests=True)
        if not doc:
            return None
        raw_tests = doc.get("testCases") or []
        summaries = [_to_admin_tc_summary(tc) for tc in raw_tests]
        doc_copy = {**doc, "testCases": summaries}
        return AdminQuestionDetail(**doc_copy)

    def get_question_test_text(self, question_id: str, test_id: str) -> Optional[TestCaseTextResponse]:
        """Admin-only single test fetch, loading from file storage if stored."""
        doc = self._find_document(question_id, include_hidden=True, include_tests=True)
        if not doc:
            return None
        target = next((tc for tc in (doc.get("testCases") or []) if str(tc.get("id")) == str(test_id)), None)
        if target is None:
            return None
        was_stored = bool(target.get("stored"))
        loaded = load_tests([target])[0]
        return TestCaseTextResponse(
            id=str(loaded.get("id") or ""),
            visibility=loaded.get("visibility", "PUBLIC"),
            enabled=loaded.get("enabled", True) is not False,
            input=str(loaded.get("input") or ""),
            expectedOutput=str(loaded.get("expectedOutput") or ""),
            stored=was_stored,
        )

    def _find_document(
        self, question_id: str, include_hidden: bool, include_tests: bool = True
    ) -> Optional[Dict[str, Any]]:
        """The question as it is saved, so big tests are only references."""
        coll = self._get_collection()
        if coll is not None:
            query_filter = _id_filter(question_id, include_slug=True)
            if include_hidden and include_tests:
                doc = coll.find_one({"$or": query_filter})
                if doc:
                    _, hidden_count = _split_testcase_counts(doc.get("testCases"))
                    doc["hiddenTestCasesCount"] = hidden_count
            else:
                pipeline = [
                    {"$match": {"$or": query_filter}},
                    _tc_counts_stage(),
                    _strip_hidden_tc_stage() if include_tests else _NO_TESTS_STAGE,
                ]
                docs = list(coll.aggregate(pipeline))
                doc = docs[0] if docs else None

            if doc:
                if not doc.get("id") and "_id" in doc:
                    doc["id"] = str(doc["_id"])
                doc.pop("_id", None)
                return doc
            return None

        doc = self._memory_store.get(question_id)
        if not doc:
            for item in self._memory_store.values():
                if item.get("slug") == question_id:
                    doc = item
                    break
        if doc:
            clean = dict(doc)
            if not clean.get("id") and "_id" in clean:
                clean["id"] = str(clean["_id"])
            clean.pop("_id", None)
            _, hidden_count = _split_testcase_counts(clean.get("testCases"))
            clean["hiddenTestCasesCount"] = hidden_count
            if not include_tests:
                clean["testCases"] = []
            elif not include_hidden:
                clean["testCases"] = [
                    tc for tc in (clean.get("testCases") or []) if not _is_hidden_tc(tc)
                ]
            return clean
        return None

    def list_questions(
        self,
        status: Optional[str] = None,
        difficulty: Optional[str] = None,
        search: Optional[str] = None,
        page: Optional[int] = None,
        limit: Optional[int] = None,
        summary: bool = True,
        include_hidden: bool = False,
        include_tests: bool = True,
    ) -> Union[List[Union[QuestionSummary, Question]], Dict[str, Any]]:
        effective_limit = min(limit, MAX_LIST_LIMIT) if limit is not None else MAX_LIST_LIMIT
        is_cacheable = summary and not include_hidden and status == "PUBLISHED"
        cache_key = (*self._cache_scope(), status, difficulty, search, page, limit)
        if is_cacheable:
            now = time.monotonic()
            with _cache_lock:
                entry = _published_list_cache.get(cache_key)
                if entry is not None and now < entry[0]:
                    return entry[1]

        coll = self._get_collection()
        query: Dict[str, Any] = {}
        if status and status.upper() != "ALL":
            query["status"] = status
        if difficulty and difficulty.upper() != "ALL":
            query["difficulty"] = difficulty.upper()
        if search and search.strip():
            rgx = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [{"title": rgx}, {"slug": rgx}, {"tags": rgx}]

        result: Union[List[Union[QuestionSummary, Question]], Dict[str, Any]]
        if coll is not None:
            result = self._list_from_mongo(
                coll, query, page, limit, effective_limit, summary, include_hidden, include_tests
            )
        else:
            result = self._list_from_memory(
                status, difficulty, search, page, limit, summary, include_hidden, include_tests
            )

        if is_cacheable:
            with _cache_lock:
                _published_list_cache[cache_key] = (time.monotonic() + CACHE_TTL_SECONDS, result)
        return result

    def _summary_pipeline(
        self,
        query: Dict[str, Any],
        page: Optional[int],
        limit: Optional[int],
        effective_limit: int,
        include_hidden: bool,
    ) -> List[Dict[str, Any]]:
        pipeline: List[Dict[str, Any]] = [
            {"$match": query},
            _tc_counts_stage(),
            {
                "$project": {
                    "_id": 1,
                    "id": 1,
                    "slug": 1,
                    "title": 1,
                    "difficulty": 1,
                    "tags": 1,
                    "status": 1,
                    "version": 1,
                    "supportedLanguages": 1,
                    "executionLimits": 1,
                    "languageLimits": 1,
                    "createdAt": 1,
                    "updatedAt": 1,
                    "publicTestCasesCount": 1,
                    "hiddenTestCasesCount": 1,
                    "testCasesCount": (
                        {"$add": ["$publicTestCasesCount", "$hiddenTestCasesCount"]}
                        if include_hidden
                        else "$publicTestCasesCount"
                    ),
                }
            },
            {"$sort": {"createdAt": -1, "_id": 1}},
        ]
        if page is not None and limit is not None:
            pipeline.append({"$skip": (page - 1) * effective_limit})
        pipeline.append({"$limit": effective_limit})
        return pipeline

    def _list_from_mongo(
        self,
        coll,
        query: Dict[str, Any],
        page: Optional[int],
        limit: Optional[int],
        effective_limit: int,
        summary: bool,
        include_hidden: bool,
        include_tests: bool,
    ) -> Union[List[Union[QuestionSummary, Question]], Dict[str, Any]]:
        total = coll.count_documents(query) if page is not None and limit is not None else 0
        questions: List[Any] = []

        if summary:
            pipeline = self._summary_pipeline(query, page, limit, effective_limit, include_hidden)
            for doc in coll.aggregate(pipeline, allowDiskUse=True):
                if not doc.get("id") and "_id" in doc:
                    doc["id"] = str(doc["_id"])
                doc.pop("_id", None)
                doc.pop("createdAt", None)
                doc.pop("testCases", None)
                questions.append(QuestionSummary(**doc))
        else:
            pipeline = [{"$match": query}, {"$sort": {"createdAt": -1, "_id": 1}}]
            if page is not None and limit is not None:
                pipeline.append({"$skip": (page - 1) * effective_limit})
            pipeline.append({"$limit": effective_limit})
            pipeline.append(_tc_counts_stage())
            pipeline.append(_NO_TESTS_STAGE if not include_tests else _strip_hidden_tc_stage() if not include_hidden else {"$match": {}})

            for doc in coll.aggregate(pipeline, allowDiskUse=True):
                if not doc.get("id") and "_id" in doc:
                    doc["id"] = str(doc["_id"])
                doc.pop("_id", None)
                questions.append(_question(doc))

        if page is not None and limit is not None:
            return {
                "items": questions,
                "total": total,
                "page": page,
                "limit": effective_limit,
                "totalPages": max(1, (total + effective_limit - 1) // effective_limit),
            }
        return questions

    def _list_from_memory(
        self,
        status: Optional[str],
        difficulty: Optional[str],
        search: Optional[str],
        page: Optional[int],
        limit: Optional[int],
        summary: bool,
        include_hidden: bool,
        include_tests: bool,
    ) -> Union[List[Union[QuestionSummary, Question]], Dict[str, Any]]:
        questions: List[Any] = []
        for item in self._memory_store.values():
            if status and status.upper() != "ALL" and item.get("status") != status:
                continue
            if difficulty and difficulty.upper() != "ALL" and str(item.get("difficulty", "")).upper() != difficulty.upper():
                continue
            if search and search.strip():
                s = search.strip().lower()
                if not (
                    s in str(item.get("title", "")).lower()
                    or s in str(item.get("slug", "")).lower()
                    or any(s in str(t).lower() for t in item.get("tags", []))
                ):
                    continue

            clean = dict(item)
            if not clean.get("id") and "_id" in clean:
                clean["id"] = str(clean["_id"])
            clean.pop("_id", None)
            all_tcs = clean.get("testCases") or []
            public_tcs = [tc for tc in all_tcs if not _is_hidden_tc(tc)]
            counts = compute_test_counts(all_tcs)
            clean["publicTestCasesCount"] = counts["public"]
            clean["hiddenTestCasesCount"] = counts["hidden"]
            clean["testCasesCount"] = counts["public"] + counts["hidden"] if include_hidden else counts["public"]

            if summary:
                clean.pop("testCases", None)
                questions.append(QuestionSummary(**clean))
            else:
                if not include_tests:
                    clean["testCases"] = []
                elif not include_hidden:
                    clean["testCases"] = public_tcs
                questions.append(_question(clean))

        if page is not None and limit is not None:
            effective_limit = min(limit, MAX_LIST_LIMIT)
            total = len(questions)
            skip = (page - 1) * effective_limit
            return {
                "items": questions[skip : skip + effective_limit],
                "total": total,
                "page": page,
                "limit": effective_limit,
                "totalPages": max(1, (total + effective_limit - 1) // effective_limit),
            }
        return questions[:MAX_LIST_LIMIT]

    def _prepare_update_tests(
        self,
        raw_requested: List[Dict[str, Any]],
        saved_tests: List[Dict[str, Any]],
        schema_changed: bool,
        merged_schema: Optional[IOSchema],
    ) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[bool]]:
        """Returns (docs_to_persist, merged_tests, kept_flags)."""
        stored = [tc for tc in saved_tests if tc.get("stored")]
        _refuse_unloaded(raw_requested, stored)
        merged, kept_flags = _merge_update_tests(raw_requested, saved_tests)

        if merged_schema is not None:
            if schema_changed or any(not kept for kept in kept_flags):
                to_validate = (
                    load_tests(merged)
                    if schema_changed
                    else [tc for tc, kept in zip(merged, kept_flags) if not kept]
                )
                validate_io_schema_and_testcases(merged_schema, to_validate)

        known = {tc["stored"].get("object") for tc in stored}
        persisted: List[Dict[str, Any]] = []
        for tc, kept in zip(merged, kept_flags):
            if kept:
                persisted.append(tc)
            else:
                persisted.extend(save_tests([tc], known=known))
        return persisted, merged, kept_flags

    @staticmethod
    def _build_update_response_tests(source_tests: List[Dict[str, Any]], kept_flags: List[bool]) -> List[TestCase]:
        """Avoid returning multi-MB bodies for kept tests (whether stored or inline)."""
        result: List[TestCase] = []
        for tc, kept in zip(source_tests, kept_flags):
            if kept:
                result.append(TestCase(**_strip_big_public_tests([tc])[0]))
            else:
                result.append(TestCase(**tc))
        return result

    def update_question(self, question_id: str, data: QuestionUpdate) -> Optional[Question]:
        doc = self._find_document(question_id, include_hidden=True)
        if not doc:
            return None

        saved_version = int(doc.get("version") or 1)
        requested_version = data.version
        if requested_version is not None and requested_version != saved_version:
            raise QuestionVersionConflictError("Somebody else changed this question. Please reload it.")

        saved_tests = list(doc.get("testCases") or [])
        saved_schema_raw = doc.get("ioSchema")
        update_data = {
            k: v for k, v in data.model_dump(exclude_unset=True).items() if v is not None and k != "version"
        }

        merged_schema_raw = update_data["ioSchema"] if "ioSchema" in update_data else saved_schema_raw
        merged_schema = IOSchema(**merged_schema_raw) if isinstance(merged_schema_raw, dict) else merged_schema_raw
        schema_changed = "ioSchema" in update_data and update_data["ioSchema"] != saved_schema_raw

        response_tests: Optional[List[Dict[str, Any]]] = None
        response_kept: Optional[List[bool]] = None
        if "testCases" in update_data:
            persisted, merged, kept_flags = self._prepare_update_tests(
                update_data["testCases"], saved_tests, schema_changed, merged_schema
            )
            update_data["testCases"] = persisted
            update_data["testCounts"] = compute_test_counts(persisted)
            response_tests = merged
            response_kept = kept_flags
        elif schema_changed and merged_schema is not None:
            validate_io_schema_and_testcases(merged_schema, load_tests(saved_tests))

        if "executionLimits" in update_data or "languageLimits" in update_data:
            before = dict(doc.get("executionLimits") or {"timeMs": 2000, "memoryMb": 256, "outputKb": 1024})
            after = {**before, **update_data.get("executionLimits", {})}
            update_data["languageLimits"] = edited_limits(doc, before, after, update_data.get("languageLimits", {}))
            if "executionLimits" in update_data:
                update_data["executionLimits"] = after

        update_data["updatedAt"] = datetime.now(timezone.utc).isoformat()
        update_data["version"] = saved_version + 1

        doc_id = str(doc.get("id"))
        coll = self._get_collection()
        if coll is not None:
            query_filter: Dict[str, Any] = {"$or": _id_filter(doc_id)}
            if requested_version is not None:
                query_filter["version"] = requested_version
            res = coll.update_one(query_filter, {"$set": update_data})
            if requested_version is not None and res.matched_count == 0:
                raise QuestionVersionConflictError("Somebody else changed this question. Please reload it.")
        elif doc_id in self._memory_store:
            if requested_version is not None and int(self._memory_store[doc_id].get("version") or 1) != requested_version:
                raise QuestionVersionConflictError("Somebody else changed this question. Please reload it.")
            self._memory_store[doc_id].update(update_data)

        clear_question_cache()
        updated = self.get_question(doc_id, include_tests=False)
        if updated:
            source_tests = response_tests if response_tests is not None else saved_tests
            kept_flags = response_kept if response_kept is not None else [True] * len(source_tests)
            updated.testCases = self._build_update_response_tests(source_tests, kept_flags)
        return updated

    def delete_question(self, question_id: str) -> bool:
        existing = self.get_question(question_id, include_tests=False)
        if not existing:
            return False

        coll = self._get_collection()
        if coll is not None:
            result = coll.delete_one({"$or": _id_filter(existing.id)})
            if result.deleted_count > 0:
                clear_question_cache()
                return True
            return False

        if existing.id in self._memory_store:
            del self._memory_store[existing.id]
            clear_question_cache()
            return True
        return False
