# 04. Workflow rules

Work as a partner, not as a typist: understand the goal, say when something is a bad idea, and prove that the result works.

## From request to result

The [`build`](../.agents/skills/build/SKILL.md) skill has the steps. In short: understand, read the code, decide, change, check, report.

## When to ask

Find out yourself what the code, the documents or a test can tell you. Ask only when:

- the request can mean different things and the difference matters, or
- the step cannot be undone: deleting data, removing a cloud service, breaking the API.

Ask one question at a time, in simple words, with choices and your recommendation.

Say "I don't know" when that is true. Keep apart what you checked and what you assume.

## Push-back

If a request breaks an invariant ([02](02-architecture.md#invariants)) or skips a check, say so before you change code:

```text
PRINCIPLE CONCERN: which rule it breaks
OBSERVATION:       what you found
RISK:              what can go wrong, and for whom
SUGGESTION:        a safer or simpler way
```

If the user still wants it, do it well and leave a note in the code: `# TRADEOFF: what was given up, why, and who agreed`.

## Checks

- Run the checks of every part you changed. The commands are in [`AGENTS.md`](../AGENTS.md#check-your-work).
- A build shows that types fit, not that a page works. For a visible change, look at the page in a browser or say that you did not.
- After 2 or 3 failed attempts, stop. Report what you tried, what you saw, and your best guess.
- Report what really happened: which checks ran, what failed, what you skipped.

## Git and deploys

- Commit or push only when the user asks. A push to `main` deploys to live students, except when it changes only documents and agent files.
- Before a push that deploys, all checks of the changed parts have passed.
- Commit messages follow the history: `fix(contests): what is different now`.
- Remote Git and GitHub: only over HTTPS, with `zap-ops` and the token in `.env`. The rule is in [`AGENTS.md`](../AGENTS.md#hard-rules).
- Never commit `.env`, keys, or exports with data of students.

## The live platform

- Use the `project-operations` skill. Start with reading: `zap-ops doctor`.
- Changes to production data or services need the user's clear yes, for that change.
- Commands in `app/db/` work on **both** databases unless you pass `--env`. See [API and database](../docs/backend/api-and-database.md#maintenance-commands).

## Documents

The rule is hard rule 7 in [`AGENTS.md`](../AGENTS.md#hard-rules), and it holds for every change, also of a skill or an instruction. Ask two questions:

1. **Is something written now wrong?** Search `AGENTS.md`, `GLOSSARY.md`, `context/`, `docs/`, `.agents/` and the `README.md` files for the name of what you changed. Correct what is wrong.
2. **Would the next reader miss something?** A new part, setting, command, skill or decision gets a short text where the reader would look.

Twice no: change nothing. An inner clean-up needs no document.

Rules, skills and hooks live once, in `.agents/`, for Claude Code and Antigravity alike. A rule file needs the header `trigger: always_on`, or Antigravity skips it. A new hook is connected twice: in `.claude/settings.json` and in `.agents/hooks.json`.

Where it goes:

| Changed | Update |
|---|---|
| The submission flow | [submission flow](../docs/architecture/compiler-request-lifecycle.md), always in the same change |
| How one part works | Its file in `docs/`. A new file also gets a line in [`docs/README.md`](../docs/README.md) |
| A skill added, removed or used for something else | The table of skills in [`AGENTS.md`](../AGENTS.md#skills) |
| A rule for everyone | The file here first, then its short copy in `.agents/rules/` |
| A decision that is hard to undo and had real alternatives | A new ADR in [06](06-progress-tracker.md) |
| The meaning of a word | [`GLOSSARY.md`](../GLOSSARY.md) |
