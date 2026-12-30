"""Thin facade delegating admin operations to overview, users, and user_detail."""
from __future__ import annotations

import re
import time
from threading import Lock
from typing import Optional

from app.admin.models import (
    AdminOverviewResponse,
    AdminUsersResponse,
    UserDetailActivityResponse,
)
from app.admin.overview import (
    clear_admin_caches,
    clear_admin_question_map,
    get_cached_overview,
    get_collection,
)
from app.admin.user_detail import get_user_details as _get_user_details
from app.admin.users import get_users_dashboard as _get_users_dashboard

DEFAULT_ADMIN_EMAILS: set[str] = set()

# Nearly every request asks who is an admin, so the answer is remembered. A change in the
# `admin` collection counts within this time.
ADMIN_CHECK_TTL_SECONDS = 3600.0
ADMIN_CHECK_MAX_ENTRIES = 5000
_admin_check_lock = Lock()
_admin_check_cache: dict[tuple[str, int, str], tuple[float, bool]] = {}


def clear_admin_check_cache() -> None:
    with _admin_check_lock:
        _admin_check_cache.clear()

__all__ = [
    "AdminService",
    "DEFAULT_ADMIN_EMAILS",
    "clear_admin_caches",
    "clear_admin_question_map",
]


class AdminService:
    def __init__(self, db):
        self.db = db
        self._memory_admins: set[str] = set(DEFAULT_ADMIN_EMAILS)

    def add_memory_admin(self, email: str) -> None:
        """Helper for unit tests without mongo collections."""
        if email:
            self._memory_admins.add(email.strip().lower())

    def is_admin(self, email: str) -> bool:
        if not email or not isinstance(email, str):
            return False

        clean_email = email.strip().lower()
        if not clean_email:
            return False

        if clean_email in self._memory_admins:
            return True

        if self.db is None:
            return False

        coll = get_collection(self.db, "admin")
        if coll is None:
            return False

        key = (str(getattr(self.db, "name", "") or ""), id(self.db), clean_email)
        now = time.monotonic()
        with _admin_check_lock:
            entry = _admin_check_cache.get(key)
            if entry is not None and now < entry[0]:
                return entry[1]

        try:
            doc = coll.find_one({
                "$or": [
                    {"email": clean_email},
                    {"email": email.strip()},
                    {"email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                    {"admin_email": clean_email},
                    {"adminEmail": clean_email},
                ]
            })
        except Exception:
            # Not remembered: the next request asks again.
            return False

        with _admin_check_lock:
            if len(_admin_check_cache) >= ADMIN_CHECK_MAX_ENTRIES:
                _admin_check_cache.clear()
            _admin_check_cache[key] = (now + ADMIN_CHECK_TTL_SECONDS, bool(doc))
        return bool(doc)

    def get_overview(self) -> AdminOverviewResponse:
        return get_cached_overview(self.db).overview

    def get_users_dashboard(
        self,
        college: Optional[str] = None,
        search: Optional[str] = None,
        page: Optional[int] = 1,
        limit: Optional[int] = 10,
        sort_by: Optional[str] = "solved_desc",
    ) -> AdminUsersResponse:
        return _get_users_dashboard(
            self.db,
            college=college,
            search=search,
            page=page,
            limit=limit,
            sort_by=sort_by,
        )

    def get_user_details(self, user_id: str) -> Optional[UserDetailActivityResponse]:
        return _get_user_details(self.db, user_id)
