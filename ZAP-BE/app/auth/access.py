from __future__ import annotations

import time
from collections import OrderedDict
from datetime import datetime, timezone
from threading import Lock
from typing import Optional

from fastapi import Depends, HTTPException, Request, status

from app.auth.models import StudentProfile
from app.auth.service import _MEMORY_SESSIONS, hash_token
from app.db.mongodb import get_database, get_request_environment

SESSION_CACHE_TTL_SECONDS = 3600.0
SESSION_CACHE_MAX_ENTRIES = 5000

SIGN_IN_DETAIL = "Please sign in again."

AUTH_USER_PROJECTION = {
    "_id": 1,
    "id": 1,
    "name": 1,
    "email": 1,
    "studentId": 1,
    "collegeName": 1,
    "passingYear": 1,
}

# Thread-safe LRU-bounded cache: (env, token_hash) -> (cache_expires_monotonic, session_expires_at, user_dict)
_cache_lock = Lock()
_session_cache: OrderedDict[tuple[str, str], tuple[float, datetime, dict]] = OrderedDict()


def _as_utc(value: object) -> Optional[datetime]:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def extract_bearer_token(request: Request) -> Optional[str]:
    header = request.headers.get("Authorization")
    if not header:
        return None
    parts = header.split()
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


def evict_session(token: str) -> None:
    token_h = hash_token(token)
    with _cache_lock:
        keys = [k for k in _session_cache if k[1] == token_h]
        for key in keys:
            _session_cache.pop(key, None)


def evict_user_sessions(user_id: str) -> None:
    target = str(user_id or "")
    if not target:
        return
    with _cache_lock:
        keys = [k for k, entry in _session_cache.items() if str(entry[2].get("id") or "") == target]
        for key in keys:
            _session_cache.pop(key, None)


def clear_session_cache() -> None:
    with _cache_lock:
        _session_cache.clear()
    _MEMORY_SESSIONS.clear()


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=SIGN_IN_DETAIL,
        headers={"WWW-Authenticate": "Bearer"},
    )


def _get_cached(env: str, token_h: str) -> Optional[dict]:
    key = (env, token_h)
    now_mono = time.monotonic()
    now_utc = datetime.now(timezone.utc)
    with _cache_lock:
        entry = _session_cache.get(key)
        if entry is None:
            return None
        cache_until, session_expires, user_dict = entry
        if now_mono >= cache_until or now_utc >= session_expires:
            _session_cache.pop(key, None)
            return None
        _session_cache.move_to_end(key)
        return user_dict


def _set_cached(env: str, token_h: str, session_expires: datetime, user_dict: dict) -> None:
    key = (env, token_h)
    cache_until = time.monotonic() + SESSION_CACHE_TTL_SECONDS
    with _cache_lock:
        _session_cache[key] = (cache_until, session_expires, user_dict)
        _session_cache.move_to_end(key)
        while len(_session_cache) > SESSION_CACHE_MAX_ENTRIES:
            _session_cache.popitem(last=False)


def _profile_from_auth_dict(doc: dict) -> StudentProfile:
    return StudentProfile(
        id=str(doc.get("id") or ""),
        name=str(doc.get("name") or ""),
        email=str(doc.get("email") or ""),
        studentId=str(doc.get("studentId") or ""),
        collegeName=str(doc.get("collegeName") or ""),
        passingYear=doc.get("passingYear"),
    )


def current_user(request: Request, db=Depends(get_database)) -> StudentProfile:
    token = extract_bearer_token(request)
    if not token:
        raise _unauthorized()

    env = get_request_environment(request)
    token_h = hash_token(token)

    cached = _get_cached(env, token_h)
    if cached is not None:
        return _profile_from_auth_dict(cached)

    session_doc = None
    if db is not None and hasattr(db, "sessions"):
        session_doc = db.sessions.find_one(
            {"_id": token_h},
            {"_id": 0, "userId": 1, "expiresAt": 1},
        )
    else:
        session_doc = _MEMORY_SESSIONS.get(token_h)

    if not session_doc:
        raise _unauthorized()

    expires_at = _as_utc(session_doc.get("expiresAt"))
    if expires_at is None or datetime.now(timezone.utc) >= expires_at:
        if db is not None and hasattr(db, "sessions"):
            db.sessions.delete_one({"_id": token_h})
        _MEMORY_SESSIONS.pop(token_h, None)
        raise _unauthorized()

    user_id = session_doc.get("userId")
    if not user_id or db is None or not hasattr(db, "users"):
        raise _unauthorized()

    user_doc = db.users.find_one(
        {"$or": [{"id": user_id}, {"_id": user_id}]},
        AUTH_USER_PROJECTION,
    )
    if not user_doc:
        raise _unauthorized()
    user_id_value = str(user_doc.get("id") or user_doc.get("_id") or "")
    if not user_id_value or not user_doc.get("email"):
        raise _unauthorized()
    normalized_doc = dict(user_doc)
    normalized_doc["id"] = user_id_value
    normalized_doc.pop("_id", None)

    _set_cached(env, token_h, expires_at, normalized_doc)
    return _profile_from_auth_dict(normalized_doc)


def require_admin(
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
) -> StudentProfile:
    from app.admin.router import is_authorized_admin
    from app.admin.service import AdminService

    if not is_authorized_admin(AdminService(db), user.email):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Admin access required.",
        )
    return user


def user_matches_identifier(user: StudentProfile, identifier: str) -> bool:
    raw = (identifier or "").strip()
    if not raw:
        return False
    # Do not match studentId: it is not unique in users (duplicate studentIds exist in prod).
    return (
        raw == user.id
        or raw.lower() == user.email.lower()
    )
