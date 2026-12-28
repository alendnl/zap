# Invariants checklist

Go through the rows your change touches. The full rules, with reasons, are in [`context/02-architecture.md`](../../../../context/02-architecture.md#invariants).

| You touch | Check |
|---|---|
| **Running code** | Student code runs only in the sandbox of `ZAP-JUDGE`, never in `zap-api` |
| **The judge** | It knows code, language, limits, schema and tests. No question ids with special rules, no contests |
| **A result or a question sent to a student** | Hidden tests show only pass or fail, status and time. No input, output or error text. Remove them in the database query, not on the page |
| **Limits, wrapper, or matching of answers** | The judge and `ZAP-BE/executor` give the same result, until the old engine is gone |
| **Saving a result** | Jobs can arrive twice. Saving twice must not change a finished result |
| **Polling** | One request at a time, never `setInterval`. Waiting times live in `ZAP-FE/src/lib/submissionPolling.ts` |
| **Run and Submit limits** | The server decides (HTTP 429). The website only shows it |
| **Contest marks** | A late or repeated result never lowers or doubles a mark. The server decides when an attempt ends |
| **Lists** | Pages, a limit, and no heavy fields (code, tests, violation logs). Load those for one record at a time |
| **Stored data and API answers** | Only add, with a default |
| **Calls from the website** | Through `src/services/`, so the address and `X-ZAP-ENV` are right |
| **Tests and load tests** | Never on the live database. Load tests use the lower one (`qa`) |
| **Scaling** | Change `infra/profiles/*.env`, not single commands. All machines together stay under 100 |
| **Admin actions** | Protection is on the server. Hiding a button is not protection. |
