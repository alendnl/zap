# Local setup

## What you need

| For | Install |
|---|---|
| Website | Node.js 22 |
| API | Python 3.11 or newer |
| Judge, live quiz | Go (the version in `ZAP-JUDGE/go.mod`), and Docker for the sandbox, Redis and MongoDB |
| Tests of the old executor | `gcc`, `g++`, Java 21 and Node.js |

From the repository root:

```bash
python3 -m venv .venv && .venv/bin/pip install -r ZAP-BE/requirements.txt
```

```bash
npm install
```

## Start it

**API**, at <http://localhost:8000>, with an in-memory database that is empty at each start:

```bash
cd ZAP-BE && ../.venv/bin/uvicorn app.main:app --reload --port 8000
```

> **Start it in `ZAP-BE`, not in the root.** The API reads `.env` from the folder where it starts. The one in the root has the address of the **live** database.

**Website**, at <http://localhost:3000>, with that API:

```bash
NEXT_PUBLIC_API_URL=http://localhost:8000 npm run dev --workspace=ZAP-FE
```

Without the variable it uses the address in `ZAP-FE/.env.local`. Look there first: it may be the live API.

**What works without Google Cloud**: everything except the result of a Run or Submit. The job stays in the API's memory and nobody takes it. The playground works, because a local API runs it itself; it needs the compilers on your machine.

**Judge**: [`ZAP-JUDGE/README.md`](../../ZAP-JUDGE/README.md#local-development-without-google-cloud) shows how to start it and hand it a job. This needs a real MongoDB.

**Live quiz**: [`ZAP-QUIZ/README.md`](../../ZAP-QUIZ/README.md#start-it-locally). It needs a Redis and a real MongoDB, both in Docker. Without it, only the quiz tab shows an error.

## Tests

Everything you changed, at once:

```bash
bash .agents/skills/build/scripts/verify_build.sh
```

`--help` lists the options. One part by hand:

| Part | Command, from the root |
|---|---|
| API | `MONGODB_URI=mongodb://localhost:27017 .venv/bin/pytest -q` |
| One file | the same, with the path, such as `ZAP-BE/tests/test_contests.py` |
| Website | `npm test --workspace=ZAP-FE` and `npm run build --workspace=ZAP-FE` |
| Judge | `cd ZAP-JUDGE && go vet ./... && go test ./...` |
| Live quiz | `cd ZAP-QUIZ && go vet ./... && go test ./...`. With a real Redis and MongoDB: [its README](../../ZAP-QUIZ/README.md#tests) |
| Sandbox | In Docker, see [the judge's README](../../ZAP-JUDGE/README.md#tests) |

- **API tests never reach a real database.** `ZAP-BE/tests/conftest.py` ignores `.env` and forces the address that means "in memory". The one in front of `pytest` is a second protection, and the guard hook of the AI tools asks for it.
- Six API tests need a real MongoDB and are skipped without `ZAP_TEST_MONGODB_URI`. The pipeline runs them.
- Do not run tests of the old executor twice at the same time. They share a temporary folder.
