#!/usr/bin/env python3
"""After an edit in the submission flow, reminds Claude once per session to update its document."""
import json
import os
import sys
import tempfile

DOCUMENT = "docs/architecture/compiler-request-lifecycle.md"
FLOW = (
    "ZAP-BE/app/submissions/", "ZAP-BE/app/compiler/", "ZAP-BE/app/contests/submits.py",
    "ZAP-BE/executor/tasks/", "ZAP-JUDGE/internal/server/", "ZAP-JUDGE/internal/judge/",
    "ZAP-JUDGE/internal/store/", "ZAP-JUDGE/internal/play/", "ZAP-FE/src/lib/submissionPolling.ts",
    "ZAP-FE/src/lib/contestFinish.ts", "ZAP-FE/src/hooks/useSubmissionPolling.ts",
)

call = json.load(sys.stdin)
path = call.get("tool_input", {}).get("file_path", "")
root = os.environ.get("CLAUDE_PROJECT_DIR", os.getcwd())
if os.path.relpath(path or root, root).startswith(FLOW):
    session = "".join(c for c in call.get("session_id", "") if c.isalnum() or c == "-")
    marker = os.path.join(tempfile.gettempdir(), f"zap-flow-reminder-{session}")
    if not os.path.exists(marker):
        open(marker, "w").close()
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PostToolUse",
            "additionalContext": f"This file is part of the submission flow. If its behaviour changed, "
                                 f"update {DOCUMENT} in the same change (hard rule 7 in AGENTS.md).",
        }}))
