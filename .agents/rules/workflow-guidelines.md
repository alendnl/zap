---
trigger: always_on
---

# Workflow guidelines

Short copy of [`context/04-workflow-rules.md`](../../context/04-workflow-rules.md). Change that file first.

1. Use the `build` skill to add, fix or change code.
2. Find out yourself what the code can tell you. Ask only if the request is unclear in a way that matters, or the step cannot be undone.
3. If a request breaks a rule, push back before you change code: PRINCIPLE CONCERN, OBSERVATION, RISK, SUGGESTION.
4. Run the checks of every part you changed: [`AGENTS.md`](../../AGENTS.md#check-your-work).
5. After 2 or 3 failed attempts, stop and report what you know.
6. Report what really happened, also what failed or was skipped.
7. Commit or push only when the user asks. A push to `main` deploys to live students.
8. Remote Git only over HTTPS with `.agents/skills/project-operations/scripts/zap-ops git <push|pull|fetch|exec>`. Never SSH, never the OS Keychain.
9. Changes to production data or services need a clear yes from the user for that change.
