---
trigger: always_on
---

# Architecture rules

Short copy of [`context/02-architecture.md`](../../context/02-architecture.md), which has the reasons. Change that file first.

1. Student code never runs inside `zap-api`. It runs in the sandbox of `ZAP-JUDGE`.
2. For a hidden test, student pages get only id, passed, status and time.
3. The judge gets code, language, limits, schema and tests. No code for single questions, contests or marks in it.
4. Runs and Submits are asynchronous: save, create a job, answer 202, let the page ask. Only the playground is a direct call.
5. One machine claims and judges one submission. A finished submission is never changed.
6. Contest marks come from Submits saved in the database, never from what a page sends.
7. The header `X-ZAP-ENV` chooses the database. The website calls the API only through `ZAP-FE/src/services/`.
8. Saved data only gets new optional fields. Old documents must still load.
9. Lists leave out source code, tests and logs, and have a limit.
10. Documents stay true: after any change, correct what is no longer true and add what is missing, in the same change. Otherwise leave them alone. Always check [the submission flow](../../docs/architecture/compiler-request-lifecycle.md) when it is touched.
11. `ZAP-BE/executor` is only the fallback. It gets no new features, but must give the same results as the judge.
