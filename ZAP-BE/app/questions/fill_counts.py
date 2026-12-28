"""Backfill `testCounts: {public, hidden}` (enabled tests only) on existing question documents.

Usage:
    python -m app.questions.fill_counts --dry-run [--env production|qa|all]
    python -m app.questions.fill_counts --apply [--env production|qa|all]

Never modifies `version` or `updatedAt`, and reads only test visibility/enabled flags.
"""
import argparse
import logging
from typing import Dict

from app.db.mongodb import get_database_for_env
from app.questions.service import compute_test_counts

logger = logging.getLogger(__name__)


def fill_counts_for_db(db, *, apply: bool = False) -> Dict[str, int]:
    """Compute and optionally write `testCounts` for every question in `db`."""
    stats = {"scanned": 0, "updated": 0, "unchanged": 0}
    if db is None or not hasattr(db, "questions"):
        return stats

    cursor = db.questions.find(
        {},
        {"_id": 1, "testCounts": 1, "testCases.visibility": 1, "testCases.enabled": 1},
    )
    for doc in cursor:
        stats["scanned"] += 1
        counts = compute_test_counts(doc.get("testCases"))
        if doc.get("testCounts") == counts:
            stats["unchanged"] += 1
            continue
        stats["updated"] += 1
        if apply:
            db.questions.update_one(
                {"_id": doc["_id"]},
                {"$set": {"testCounts": counts}},
            )
    return stats


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    parser = argparse.ArgumentParser(description="Backfill testCounts on questions.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true", help="Show changes without writing.")
    mode.add_argument("--apply", action="store_true", help="Write testCounts to the database.")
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
        stats = fill_counts_for_db(db, apply=args.apply)
        action = "Applied" if args.apply else "Dry-run"
        logger.info("[%s] %s: %s", env, action, stats)


if __name__ == "__main__":
    main()
