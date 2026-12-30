from typing import Optional, Any
import os
from fastapi import Request
from app.config import get_settings


class DatabaseManager:
    """Caches one client/db per environment name."""
    clients: dict[str, Any] = {}
    dbs: dict[str, Any] = {}


db_manager = DatabaseManager()


def get_request_environment(request: Optional[Request] = None) -> str:
    """Read the environment from the X-ZAP-ENV header, defaulting to the
    configured default environment."""
    settings = get_settings()
    if request is None:
        requested_env = settings.DEFAULT_ENVIRONMENT
    else:
        requested_env = request.headers.get("X-ZAP-ENV", settings.DEFAULT_ENVIRONMENT)
    return "qa" if requested_env == "qa" else "production"


import logging

logger = logging.getLogger(__name__)


def ensure_indexes(db) -> None:
    """Ensure indexes on collections for fast queries, filtering, and data integrity."""
    if db is None:
        return
    try:
        # submissions indexes (5 total incl. _id_):
        if hasattr(db, "submissions"):
            db.submissions.create_index([("userId", 1), ("questionId", 1), ("createdAt", -1)])
            db.submissions.create_index([("contestId", 1), ("userId", 1), ("createdAt", -1)], sparse=True)
            db.submissions.create_index([("userEmail", 1), ("createdAt", -1)], sparse=True)
            db.submissions.create_index([("expiresAt", 1)], expireAfterSeconds=0)
        # user_activities indexes:
        if hasattr(db, "user_activities"):
            db.user_activities.create_index([("userId", 1)], unique=True)
        # users indexes:
        if hasattr(db, "users"):
            db.users.create_index([("id", 1)], unique=True, sparse=True)
            db.users.create_index([("email", 1)], unique=True)
            db.users.create_index([("studentId", 1)])
        # sessions indexes:
        if hasattr(db, "sessions"):
            db.sessions.create_index([("expiresAt", 1)], expireAfterSeconds=0)
            db.sessions.create_index([("userId", 1)])
        # password_resets indexes (TTL removes expired codes eventually; code also checks expiresAt):
        if hasattr(db, "password_resets"):
            db.password_resets.create_index([("expiresAt", 1)], expireAfterSeconds=0)
        # catalog indexes:
        if hasattr(db, "catalog"):
            db.catalog.create_index([("key", 1)], unique=True)
        # questions indexes:
        if hasattr(db, "questions"):
            db.questions.create_index([("id", 1)], unique=True, sparse=True)
            db.questions.create_index([("slug", 1)], unique=True)
            db.questions.create_index([("status", 1)])
        # mcq_questions indexes:
        if hasattr(db, "mcq_questions"):
            db.mcq_questions.create_index([("slug", 1)], unique=True, sparse=True)
            db.mcq_questions.create_index([("category", 1)])
            db.mcq_questions.create_index([("difficulty", 1)])
            db.mcq_questions.create_index([("status", 1)])
            db.mcq_questions.create_index([("createdAt", -1)])
        # contests indexes:
        if hasattr(db, "contests"):
            db.contests.create_index([("id", 1)], unique=True, sparse=True)
            db.contests.create_index([("slug", 1)], unique=True, sparse=True)
            db.contests.create_index([("status", 1)])
            db.contests.create_index([("createdAt", -1)])
        # contest_submissions indexes:
        if hasattr(db, "contest_submissions"):
            db.contest_submissions.create_index([("contestId", 1), ("studentId", 1)])
            db.contest_submissions.create_index([("contestId", 1), ("studentEmail", 1)], sparse=True)
            db.contest_submissions.create_index([("submittedAt", -1)])
        # contest_papers indexes:
        if hasattr(db, "contest_papers"):
            db.contest_papers.create_index([("contestId", 1)])
        # attendance_sessions indexes:
        if hasattr(db, "attendance_sessions"):
            db.attendance_sessions.create_index([("id", 1)], unique=True)
            db.attendance_sessions.create_index([("status", 1), ("createdAt", -1)])
            db.attendance_sessions.create_index([("classBatch", 1), ("subject", 1), ("sessionDate", -1)])
        # attendance_records indexes:
        if hasattr(db, "attendance_records"):
            db.attendance_records.create_index([("sessionId", 1), ("email", 1)], unique=True)
            db.attendance_records.create_index([("email", 1), ("markedAt", -1)])
            db.attendance_records.create_index([("sessionId", 1), ("fcfsRank", 1)])
            db.attendance_records.create_index([("subject", 1), ("sessionDate", -1)])
        # attendance_attempt_logs indexes:
        if hasattr(db, "attendance_attempt_logs"):
            db.attendance_attempt_logs.create_index([("sessionId", 1), ("attemptedAt", -1)])
        # attendance_challenges indexes:
        if hasattr(db, "attendance_challenges"):
            db.attendance_challenges.create_index([("id", 1)], unique=True)
            db.attendance_challenges.create_index([("sessionId", 1), ("email", 1)])
    except Exception as exc:
        logger.warning(f"Index creation warning: {exc}")


# The free database allows about 500 connections for everything together (the driver's own
# default is 100 for each instance). Requests beyond this wait their turn for a moment.
MAX_CONNECTIONS_PER_INSTANCE = 20


def get_database_for_env(env: str):
    """Return the MongoDB database for the given environment, creating and
    caching it on first use."""
    if env in db_manager.dbs:
        return db_manager.dbs[env]

    settings = get_settings()
    env_cfg = settings.get_environment_config(env)

    # Production must use the configured Atlas database. Do not silently fall
    # back to an in-memory database when a remote URI is configured.
    if settings.MONGODB_URI.startswith(("mongodb://", "mongodb+srv://")) and not settings.MONGODB_URI.startswith(
        ("mongodb://localhost", "mongodb://127.0.0.1")
    ):
        from pymongo import MongoClient

        client = MongoClient(
            settings.MONGODB_URI,
            serverSelectionTimeoutMS=10000,
            maxPoolSize=MAX_CONNECTIONS_PER_INSTANCE,
            retryReads=True,
            retryWrites=True,
        )
        db_manager.clients[env] = client
        db = client[env_cfg.database_name]
        # Avoid blocking Cloud Run cold starts on ~28 index round-trips; run via CLI/deploy hook instead.
        if os.getenv("RUN_INDEX_SYNC_ON_STARTUP", "").lower() in ("1", "true", "yes"):
            ensure_indexes(db)
        db_manager.dbs[env] = db
        return db_manager.dbs[env]

    # Keep the dependency-free in-memory fallback for local development and
    # tests when no remote MongoDB URI is configured.
    try:
        import mongomock
        mock_client = mongomock.MongoClient()
        db_manager.clients[env] = mock_client
        db = mock_client[env_cfg.database_name]
        ensure_indexes(db)
        db_manager.dbs[env] = db
        return db_manager.dbs[env]
    except Exception:
        return None


def get_database(request: Request = None):
    """FastAPI dependency: returns the database for the request's environment
    (X-ZAP-ENV header, defaulting to DEFAULT_ENVIRONMENT)."""
    return get_database_for_env(get_request_environment(request))


def clear_database_cache(env: Optional[str] = None) -> None:
    """Close and remove cached database clients and handles.

    With no environment, clears every cached environment.
    """
    environments = [env] if env is not None else list(db_manager.clients.keys())
    for cached_env in environments:
        client = db_manager.clients.pop(cached_env, None)
        if client is not None:
            close = getattr(client, "close", None)
            if close:
                close()
        db_manager.dbs.pop(cached_env, None)


def set_test_database(mock_db: Any, env: Optional[str] = None):
    """Set a custom database instance for unit and integration testing.

    The environment defaults to the configured default environment.
    """
    env = env or get_settings().DEFAULT_ENVIRONMENT
    if db_manager.clients.get(env) is not None and mock_db is None:
        close = getattr(db_manager.clients[env], "close", None)
        if close:
            close()
        db_manager.clients.pop(env, None)
    db_manager.dbs[env] = mock_db
