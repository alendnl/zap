"""Set `expiresAt` (real BSON Date) on old RUN submissions so MongoDB TTL removes them.

Usage:
    python -m app.submissions.expire_old_runs --dry-run [--env production|qa|all]
    python -m app.submissions.expire_old_runs --apply [--env production|qa|all]

Always includes `mode: "RUN"` in the MongoDB filter so SUBMIT submissions are never touched.
"""
import argparse
import logging
from datetime import datetime, timedelta, timezone
from typing import Dict

from app.db.mongodb import get_database_for_env
from app.submissions.models import SubmissionMode
from app.submissions.service import RUN_TTL

logger = logging.getLogger(__name__)


def _parse_created_at(value: object, fallback: datetime) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return fallback
    return fallback


def expire_old_runs_for_db(db, *, apply: bool = False, now: datetime | None = None) -> Dict[str, int]:
    """Find RUN documents older than 24h without `expiresAt` and optionally mark them."""
    stats = {"matched": 0, "updated": 0}
    if db is None or not hasattr(db, "submissions"):
        return stats

    current_time = now or datetime.now(timezone.utc)
    cutoff_iso = (current_time - RUN_TTL).isoformat()
    query = {
        "mode": SubmissionMode.RUN.value,
        "createdAt": {"$lt": cutoff_iso},
        "$or": [{"expiresAt": {"$exists": False}}, {"expiresAt": None}],
    }
    cursor = db.submissions.find(query, {"_id": 1, "createdAt": 1})
    for doc in cursor:
        stats["matched"] += 1
        if apply:
            created_dt = _parse_created_at(doc.get("createdAt"), current_time - RUN_TTL)
            expires_at = created_dt + RUN_TTL
            res = db.submissions.update_one(
                {"_id": doc["_id"], "mode": SubmissionMode.RUN.value},
                {"$set": {"expiresAt": expires_at}},
            )
            stats["updated"] += res.modified_count
    return stats


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    parser = argparse.ArgumentParser(description="Set expiresAt on old RUN submissions.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true", help="Count matching RUNs without writing.")
    mode.add_argument("--apply", action="store_true", help="Set expiresAt on matching RUNs.")
    parser.add_argument(
        "--env",
        choices=["production", "qa", "all"],
        default="all",
        help="Target environment (default: all).",
    )
    args = parser.parse_args()

    envs = ["production", "qa"] if args.env == "all" else [args.env]
    for env in envs:
        db = get_database_for_env(env)
        stats = expire_old_runs_for_db(db, apply=args.apply)
        action = "Applied" if args.apply else "Dry-run"
        logger.info("[%s] %s: %s", env, action, stats)


if __name__ == "__main__":
    main()
