# 03. Code standards

When two rules disagree, choose what makes a mistake cheaper and the code easier to read.

## Everywhere

- **Fail early and say why.** Check input where it enters. An error message says what failed and what to do. No empty `except` or `catch`.
- **Do not trust what comes from outside**, including the website: ids, marks and times can be faked. Limit sizes.
- **Understand code before you remove it.** Look at who uses it and at its Git history.
- **Fix the cause.** Ask why the wrong state was possible.
- **Follow a change to its end.** Check callers, saved data, the other judge and the website.
- **Change only what the task needs.** No clean-up on the side.
- **Rule of Three.** Extract something shared at the third real use, not before. No interface with only one implementation.
- **Simple over clever.** Clear names and early returns.
- **Comments say why**, not what.
- **Log what helps to find a problem**: the operation and the submission id. Never log source code, tests, passwords or tokens.

## Python: `ZAP-BE`

- Types on every function. Pydantic v2 models for requests and responses.
- `router.py` checks and answers, `service.py` holds the rules and the database work. No queries in a router.
- `pymongo` blocks. Routes that use it are plain `def`, so FastAPI runs them in a thread. Use `async def` only if everything inside can be awaited.
- Code for Python 3.11, the version of `Dockerfile.api` and the pipeline.
- Services also work without MongoDB, from memory. Keep both ways working.
- State changes that can race are one database update with the condition in its filter, never a read and then a write.
- Settings go through `app/config.py`, with a safe default.

## TypeScript: `ZAP-FE`

- No `any` in new code. The compiler does not enforce it (`strict` is off).
- Shared types in `src/types/`, calls to the API in `src/services/`, features in `src/features/<name>/`, small shared pieces in `src/components/ui/`.
- Never `fetch` the API from a component: the services set the environment header.
- Logic worth testing goes into plain functions in `src/lib/`. In those tests, imports need the `.ts` ending.
- What a server can push is not polled: see [live quiz](../docs/architecture/live-quiz.md). To poll, wait for the answer before you plan the next request. Stop when the page closes.
- Styles: [05](05-ui-context.md).

## Go: `ZAP-JUDGE`, `ZAP-QUIZ`

- `gofmt` and `go vet` are clean. Pass `context.Context` to everything that waits.
- Every wait has a limit, every process and temporary folder an owner that cleans up.
- What the judge saves must match the old engine as long as that exists: statuses, verdicts, texts and the wrapper code.
- New dependencies only with a strong reason.

## Database

- A new filter or sort on a growing collection needs an index in `ensure_indexes` (`app/db/mongodb.py`). A deploy does not create it, see [API and database](../docs/backend/api-and-database.md#indexes).
- Always a `limit`. Batch with `$in`, never one query for each item.
- Read only the fields you need. Source code and tests are big.

## Tests

- A bug fix comes with a test that fails without it.
- Test what comes out: an answer, a saved document, a state. Not private details or the order of calls.
- Cover the edges: empty, too big, twice, at the same time, too late.
- Tests need no network and no fixed clock. Backend tests use an in-memory database; tests of races need a real MongoDB and are skipped without one.
