#!/usr/bin/env python3
"""Upload validated and timed questions (one object or an array) to the live site as DRAFT,
signed in with the question account (ZAP_QUESTION_EMAIL and ZAP_QUESTION_PASSWORD).
A slug that exists already is left as it is."""
import json
from pathlib import Path
import sys
import urllib.error
import urllib.request

from measure_limits import API_BASE, post, sign_in, sign_out


def hides_solutions(token: str) -> bool:
    """A website from before the Solutions tab would show reference code to students."""
    request = urllib.request.Request(
        f"{API_BASE}/api/v1/questions/none/solutions", headers={"Authorization": f"Bearer {token}"}
    )
    try:
        urllib.request.urlopen(request, timeout=30).close()
    except urllib.error.HTTPError as exc:
        # The new route names the missing question; an old API only says "Not Found".
        return b"Question 'none' not found" in exc.read()
    return True


def main() -> int:
    if len(sys.argv) != 2:
        raise SystemExit("Give the question JSON file.")
    data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    questions = data if isinstance(data, list) else [data]
    unready = [q.get("slug") for q in questions if not q.get("solutions")]
    if unready:
        raise SystemExit(f"No solutions in {unready}. Run measure_limits.py with --write first.")
    token, failed = sign_in(), 0
    try:
        if not hides_solutions(token):
            raise SystemExit("The live API cannot keep solutions from students yet. Deploy it first; nothing was uploaded.")
        for question in questions:
            try:
                with post(f"{API_BASE}/api/v1/questions", {**question, "status": "DRAFT"}, token) as answer:
                    print(f"Created {question['slug']} as DRAFT, id {json.load(answer)['id']}")
            except urllib.error.HTTPError as exc:
                failed += 1
                print(f"{question['slug']}: {exc.code} {exc.read()[:500].decode(errors='replace')}", file=sys.stderr)
    finally:
        sign_out(token)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
