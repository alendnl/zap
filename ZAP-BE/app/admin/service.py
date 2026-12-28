"""Thin facade delegating admin operations to overview, users, and user_detail."""
from __future__ import annotations

import re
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

DEFAULT_ADMIN_EMAILS: set[str] = {
    "alendnl@gmail.com",
    "admin@codezap.in",
    "admin@codezap.test",
    "admin@zap.dev",
    "superadmin@zap.dev",
    "admin@test.com",
}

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

        if (
            clean_email in self._memory_admins
            or clean_email in DEFAULT_ADMIN_EMAILS
            or clean_email == "alendnl@gmail.com"
            or clean_email.startswith("admin@")
        ):
            return True

        if self.db is None:
            return False

        for coll_name in ("admin", "admins"):
            coll = get_collection(self.db, coll_name)
            if coll is None:
                continue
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
                if doc:
                    return True
            except Exception:
                continue

        users_coll = get_collection(self.db, "users")
        if users_coll is not None:
            try:
                user_doc = users_coll.find_one({
                    "$or": [
                        {"email": clean_email},
                        {"email": email.strip()},
                        {"email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                    ]
                })
                if user_doc:
                    role = str(user_doc.get("role", "")).lower()
                    if (
                        role in ("admin", "superadmin", "administrator")
                        or user_doc.get("isAdmin") is True
                        or user_doc.get("is_admin") is True
                    ):
                        return True
            except Exception:
                pass

        return False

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
