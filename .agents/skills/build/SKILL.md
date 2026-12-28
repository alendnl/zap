---
name: build
description: >-
  Workflow for changing ZAP's code: building features, fixing bugs, refactoring, optimizing,
  or editing the API, judge, website, tests, infrastructure or pipeline. Use it whenever the user
  asks to implement, add, fix, change, refactor, optimize or extend ZAP code, even if they do not
  say "build". For a bug whose cause is unknown, start with `diagnosing-bugs`. For the state of the
  live platform (logs, database, queue, deploys), use `project-operations`.
---

# Build

Take a request to a checked change. The rules are in `AGENTS.md` and `context/`; this skill is the order of work.

## 1. Choose the size

| Size | When | Do |
|---|---|---|
| **Small** | One place. No change to an API, a stored shape, the submission flow or the cloud | Steps 2, 4, 5, 6. Read only the files you change and their tests |
| **Normal** | Several files, a new endpoint or page, new behaviour | All steps |
| **Risky** | A stored shape, an API that others call, the submission flow, the judge, hidden tests, contest marks, scaling, the pipeline | All steps. **Tell the user the plan and the risk before you edit** |

If a small change turns out bigger, move up a size.

## 2. Look first

1. Find the code and its tests. [System design](../../../docs/architecture/system-design.md) shows where things are, and which places must change together.
2. Read the document of that part, from the [index](../../../docs/README.md).
3. For normal and risky: read [the invariants checklist](references/zap-invariants.md).
4. Find who uses what you change: callers, the website's types, tests, the other engine.

You are done looking when you can say which files change, who is affected, and how you will prove it works.

## 3. Decide, ask or push back

- **The code or documents answer it**: decide, and go on.
- **Two readings lead to different work, or it cannot be undone**: ask one question with 2 to 4 choices, your pick first.
- **It breaks an invariant**: do not edit. Answer in this form, and wait:

  ```text
  PRINCIPLE CONCERN: which rule breaks
  OBSERVATION:       where, in this request
  RISK:              what can go wrong, and for whom
  SUGGESTION:        a safer way to the same goal
  ```

  If the user still wants it, build it and leave a comment `TRADEOFF: <why>`. The [hard rules](../../../AGENTS.md#hard-rules) need a clear yes to that exact risk.

## 4. Build

- Follow [code standards](../../../context/03-code-standards.md). Change only what the request needs.
- **Bug**: first a test that fails because of the bug, then the fix.
- **Feature**: tests for the result, the edges and the failure. Test what comes out, not which functions were called.
- **Stored data**: only add fields, with a default. Old records and an old website must keep working.
- **API and website together**: they go live at different moments, so each must work with the old version of the other.

Other skills for a part of the work: `design-taste-frontend` for how a page looks, `codebase-design` for the shape of a module, `zap-question-author` for questions.

## 5. Check

While you work, run the one test file you need. After the last edit, run:

```bash
bash .agents/skills/build/scripts/verify_build.sh
```

It finds the changed parts and checks them at the same time. `--all` checks everything, `--help` lists the rest.

Three things it does not prove:

- **How a page behaves.** After a visible change, look at it with `universal-website-operator`, or say that you did not.
- **The sandbox and the comparison of both engines.** They need Docker and run in the pipeline. After a change to `ZAP-JUDGE/internal/sandbox`, `language` or `harness`, run them as [the judge's README](../../../ZAP-JUDGE/README.md#tests) says, or say that you did not.
- **The live quiz as a whole.** Most of its tests need a real Redis and MongoDB. After a change to `ZAP-QUIZ`, run them as [its README](../../../ZAP-QUIZ/README.md#tests) says.

**After 2 to 3 failed attempts at the same problem, stop.** Tell the user the error, what you tried, and your best guess. Never weaken a test to make it pass.

## 6. Finish

1. Keep the documents true ([hard rule 7](../../../AGENTS.md#hard-rules)): search them for what you changed, correct what is wrong, add what is missing, else change nothing. A decision that is hard to undo: an ADR in [the tracker](../../../context/06-progress-tracker.md).
2. Tell the user, in short: what changed, what you ran and its result, and what you did not check.
3. Commit or push only when the user asks. A push to `main` goes live.
