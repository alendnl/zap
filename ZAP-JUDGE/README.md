# ZAP judge

The Go service that will run student code. Plan: `docs/architecture/judge-build-plan.md`.
So far it holds the sandbox (task 1), compiling and running the five languages (task 2), building the program
around a student's function and comparing answers (task 3), judging one submission from the database (task 4),
what happens when something fails (task 5), and the plain compiler (task 6).
The pipeline tests and deploys it, see `docs/infrastructure/cloud-and-pipeline.md`. It is live for everyone since 28 December 2026. The API sends jobs to it when `JUDGE_V2_ENABLED` or `JUDGE_V2_QA_ENABLED` is on (task 10).

| Path | What it is |
|---|---|
| `cmd/zap-judge` | The service: settings, start and stop |
| `internal/server` | The routes, and the check that the caller is Cloud Tasks or the API |
| `internal/play` | One run for the plain compiler: its limits and what the person sees |
| `internal/judge` | One submission from start to finish: `job.go` the order of steps, the tries and what happens on errors, `judge.go` the tests, `result.go` statuses, verdicts and saved texts |
| `internal/store` | Everything done with MongoDB. `claim.go` holds the rules of who may judge a submission |
| `internal/teststore` | Reads big tests from file storage while the code compiles |
| `internal/sandbox` | `Sandbox.Run`: one untrusted command with hard limits |
| `internal/language` | `Runner.Prepare` compiles or checks code once, `Program.Run` runs it for one test |
| `internal/harness` | `Wrap` builds the complete program from the student's code, `Match` compares answers |
| `prepare-languages.sh` | Runs during the image build. Makes the two files that speed up C++ and Java compiling |
| `cmd/sandbox-suite` | Runs the built-in tests on request. Only in the `suite` image |

## The service

| Route | What it does |
|---|---|
| `POST /internal/tasks/execute` | Not in play mode. Judges one submission. The path and body of the first executor: `{"submissionId": "...", "environment": "production"}`; other fields are ignored. Any environment but `qa` means production |
| `POST /internal/compiler/run` | Only in play mode, see [Plain compiler](#plain-compiler) |
| `POST /internal/compiler/batch` | Only in play mode: one program, several inputs, see [Plain compiler](#plain-compiler) |
| `GET /health` | `{"status": "ok", "memoryLimit": "..."}` |

A code of 200 ends the task. After any other code Cloud Tasks calls again: 500 a failed try, a shutdown or file storage down, 409
another machine has the submission, 503 the database is down. Cloud Tasks slows down the whole queue after a 503, so
nothing else uses it. 401 means a wrong caller and 400 no submission id.

| Setting | Default | |
|---|---|---|
| `JUDGE_MODE` | `judge` | `play` for the plain compiler. That needs only this, `PORT` and the settings of the caller check |
| `MONGODB_URI` or `MONGO_URI` | required | |
| `PRODUCTION_DATABASE_NAME`, `QA_DATABASE_NAME` | `zap_platform_prod`, `zap_platform_lower` | |
| `GCP_PROJECT_ID` | none | If set, or on Cloud Run, the caller's token is checked |
| `TASKS_OIDC_AUDIENCE`, `TASKS_SERVICE_ACCOUNT` | none | The token must have this audience and account. Required if it is checked. In play mode the account is `API_SERVICE_ACCOUNT` |
| `JUDGE_LEASE_SECONDS` | `60` | After this time without a sign of life, another machine may take a submission. It is renewed 12 times as often |
| `TEST_STORAGE_BUCKET` | none | Bucket of the big tests |
| `PORT`, `GOMEMLIMIT` | `8080`, `200MiB` | |

### Local development without Google Cloud

Without `GCP_PROJECT_ID` the API keeps its jobs in memory and sends them to nobody, with the switch off and on. So start
the judge at the same MongoDB as the API and give it the job by hand. The API must use a real MongoDB for this. It takes an
address with `localhost` or `127.0.0.1` as "keep everything in memory", so give it `mongodb://0.0.0.0:27017`. In
`ZAP-JUDGE`:

```sh
docker build -t zap-judge .
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g -p 8080:8080 \
  -e MONGODB_URI=mongodb://host.docker.internal:27017 zap-judge
curl localhost:8080/internal/tasks/execute -d '{"submissionId": "<id from the answer of POST /api/v1/submissions>"}'
```

Add `"environment": "qa"` to the job for a submission sent with `X-ZAP-ENV: qa`. The first executor takes the same call.
For the plain compiler, start it as shown [below](#plain-compiler) and give the API `JUDGE_V2_ENABLED=true` and
`JUDGE_PLAY_URL=http://localhost:8081`.

## How a submission is judged

1. **Claim** it: QUEUED becomes RUNNING, in one operation that also returns it.
2. **Read the question** again each time, only the fields and tests needed. Run takes the public tests and the
   student's own input, Submit takes all enabled ones. Limits come from `languageLimits`, then
   `executionLimits`, then the defaults, each one by itself. The API shows them by the same rule
   (`ZAP-BE/app/questions/limits.py`); both are tested with `internal/judge/testdata/limits.json`.
3. **Compile once** while big tests are downloaded.
4. **Run every test**, also after one failed.
5. **Save**, only if it is still RUNNING and still ours, and then count it in the student's activity record.

During steps 2 to 4 the claim is renewed every 5 seconds. That also shows whether the student cancelled, and then
a running compile or test is stopped.

A practice submission costs 6 database operations and one of a contest 3, plus one for each renewal. Most end before
the first one.

- **Verdict** when tests fail in different ways, strongest first: runtime error, memory limit, time limit, output
  limit, wrong answer.
- **Two settings are ignored on purpose:** `PROGRAM` mode and the `LINES` format, as the first executor does by
  mistake. See `copyIgnoredSettings` in `internal/judge/schema.go`.
- **Saved texts:** at most 16,000 characters each, with a note where one was cut. When all texts of a submission pass
  1 MB together, the rest keep 200 characters, except the student's own input and its output. Hidden tests save
  no texts at all. None of this changes whether a test passed.
- **Limits have limits:** memory 16 to 1,536 MB, output at most 16 MB.
- **Log:** one JSON line for each call, with `submissionId`, `try` (real tries, if it took the submission), `retry`
  (the count of Cloud Tasks), `status`, `reason`, and the time of every step under `ms`. No code, no test data.

### When something fails

| Situation | What happens | What the student sees |
|---|---|---|
| Wrong code, a crash, a limit | It is a result, never a failed try | The verdict |
| Question cannot work: not found, no tests, unknown type, more than 15 minutes of tests | Ends at once as `SYSTEM_ERROR` | What is wrong with the question |
| The machine dies or runs out of memory | Counts as a try. Another machine takes over after the lease, about 1 minute | Waits longer |
| Another internal error | Counts as a try, given back at once | "Internal judge error. Trying again." |
| Three tries failed | The next call runs nothing and marks it as failed | "System error, please submit again." |
| The machine is shut down (SIGTERM) | 4 seconds to end, then stopped and given back. Does not count | Waits a little longer |
| Database down before the claim | 503, does not count | Waits until the database is back |
| Database down before the question was read | Tried for 3 minutes, then 503. The count is taken back if the database answers again within 15 seconds | The same |
| File storage down (after 3 requests: no answer, 5xx, 429) | 500, given back at once. Does not count | Waits until storage is back |
| A big test is missing or damaged, or reading it is not allowed | Counts as a try, so it ends after three | "System error, please submit again." |
| Database down during the tests | The tests go on, saving checks again | Nothing |
| Database down when saving | The result is kept and saving is tried for 10 minutes. Then it counts as a failed try | Waits until the database is back |
| Saved, but no answer came | Saving again finds the own result by its `completedAt` | Nothing |
| Saved, but not yet counted in the activity record | The next call finds it finished and only does that | The result |
| The same job twice | One machine judges, the other answers 409 until it is finished, then 200 | Nothing |
| Cancelled | Noticed within about 5 seconds. A late result never replaces it, and it never replaces a result | Cancelled |
| Submission deleted | 200 | - |

- **Why 10 minutes:** while the database is down, no machine can do anything else, so waiting costs only money. All
  limits of one call add up to 29 minutes, and Cloud Tasks waits at most 30.
- **One new field:** `judge: {by, at, tries}`, see `internal/store/claim.go`. `tries` 4 means that the fourth call only
  marked it as failed. Submissions without the field work.
- **With the first executor:** each can take over what the other left. It keeps a submission for 120 seconds without
  renewing, and this judge respects that.
- **Activity record:** counted exactly once, unless the machine dies just after saving and 20 other submissions of the
  same student are counted before the next call. Then it is counted twice.

### Big tests

A test case may have this, with `input` and `expectedOutput` left empty:

```
stored: {object: "<sha256>.json", inputChars: 1200000, expectedOutputChars: 7}
```

The object is `{"input": "...", "expectedOutput": "..."}` in UTF-8, at most 32 MB, in the bucket
`TEST_STORAGE_BUCKET`. The name is the SHA-256 of the bytes of the object, in lower case. The two numbers must be
right (Unicode characters): an object much larger than they say is refused. Four are downloaded at a time, and about 48 MB
are kept in memory. `ZAP-BE/app/questions/stored_tests.py` writes the objects and reads them for the API and the first
executor. For what happens if one cannot be read, see the table above.

## Plain compiler

With `JUDGE_MODE=play` the same container is the service `zap-judge-play`. The API sends it a program and its input
and waits for the output. The code runs as typed: no wrapper, no comparing, no database, nothing saved.

```sh
docker build -t zap-judge .
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g -p 8081:8080 -e JUDGE_MODE=play zap-judge
curl localhost:8081/internal/compiler/run -d '{"language": "python", "sourceCode": "print(input())", "stdin": "hi"}'
```

| Limit | Value | |
|---|---|---|
| Time | 5 s | `timeoutMs` can only make it shorter. Compiling has its own 20 s |
| Memory | 256 MB, Java and JavaScript 512 MB | `memoryMb` can choose 128 to 512 |
| Output | 1 MB each for stdout and stderr | A program that prints more is stopped, and the first 4 KB are shown. At most 64 KB of stderr are shown |
| Source, input | 256 KB, 1 MB | More is a 400 |

- **Statuses** are the four that the website knows: `SUCCESS`, `COMPILE_ERROR`, `RUNTIME_ERROR` and
  `TIME_LIMIT_EXCEEDED`. Going over the memory or output limit is a `RUNTIME_ERROR`, and the first line of `stderr`
  says which limit it was.
- **Errors** are `{"detail": "..."}`: 400 for a request that can never run, 503 when stopped by a shutdown.
- **If the caller disconnects,** the run stops. Cloud Run does not pass this on, so there a run goes on until its limit.
- **SIGTERM:** a run has 4 seconds to end, then it is stopped.
- **Log:** one line `play` for each run, with sizes and times. No code, input or output.
- **Batch** (`/internal/compiler/batch`, `internal/play/batch.go`): the body has `stdins`, 1 to 10 texts, in place of
  `stdin`, and the answer is `{"results": [...]}`, one for each input. It compiles once, starts a new process for each
  input and stops each after at most 3 s, so that a batch ends before Cloud Run's 60 s. A compile error is every
  result. The other limits are those of one run. The API offers it to admins only, as `POST /api/v1/compiler/batch`.

## How a run works

`judge` starts `init` in new user, mount, network, process, IPC and host name namespaces. `init` builds the
file view, starts the program, keeps the clock, and kills everything at the end. When `init` ends, the kernel
kills whatever is left. Both steps are the judge binary started again, so `main` must call
`sandbox.RunChild()` first.

- **Files:** `/usr` and a few entries of `/etc`, read-only. The program is in `/program`, read-only. The
  only writable place is a private work area with a size limit.
- **Compiling** is a normal run with `OutputDir` set. That directory is then `ProgramDir` for each test.
- **User:** no capabilities, `no_new_privs`, and a system call filter. Even root inside the sandbox is a
  user with no rights outside it. The container itself must start as root.
- **Memory:** a control group for all processes and files of the run: v2 in local Docker, v1 on Cloud Run.
  If neither works, `init` adds up memory every 2 ms. At start the judge tries each method with two real
  runs, one of which eats memory, and logs the one that works as `memoryLimit`, with the reasons for
  skipping the others.
- **Processor:** each run is pinned to one processor. Cloud Run shows several but pays for one. Without the
  pin, several processes hitting a v1 memory limit together froze the whole container for up to 14 s.

## Languages

```go
runner := language.NewRunner(box)
go language.Warm("cpp")                          // optional: as soon as the language is known
program, err := runner.Prepare(ctx, "cpp", source) // *language.CompileError if the code is at fault
defer program.Close()
result, err := program.Run(ctx, stdin, language.Limits{Time: time.Second, Memory: 256 << 20})
```

`result.Outcome` is `OK` (exit code 0, the answer may still be wrong), `RuntimeError`, `TimeLimit`,
`MemoryLimit` or `OutputLimit`. Any error other than a `CompileError` is an internal error.

| Language | Compile or check | Run |
|---|---|---|
| `python` | `py_compile` | `python3 solution.py` |
| `node` | `node --check` | `node --max-old-space-size=<limit - 80 MB>` |
| `c` | `gcc -O2 -lm` | the program |
| `cpp` | `g++ -std=c++23 -O3` | the program |
| `java` | `javac` | `java`, heap `<limit - 80 MB>`, see `runJava` for the rest |

- **Compile limits:** 20 s, 1 GB of memory. Going over one is a compile error. The text shows file names
  without directories and is cut at 16 KB.
- **C++ header:** `bits/stdc++.h` is compiled in advance. `g++` uses it only if that is the **first**
  `#include` and the flags are the same in `languages.go` and `prepare-languages.sh`.
- **Memory limit:** usually the sandbox stops the program. A runtime can also give up first, such as Java
  with a full heap. `outcome.go` recognises that, and is not fooled by a program that prints the same words.
- **Python output is buffered,** so a program killed halfway may lose its last lines.

## Building the program and comparing answers

```go
code, err := harness.Wrap("cpp", source, schema)    // schema may be nil; ErrUnsupportedType
program, err := runner.Prepare(ctx, "cpp", code.Source)
text := code.StudentLines(compileError.Error())     // line numbers of the student's own code
out, ok := harness.Output(result.Stdout)            // not ok: not UTF-8, counts as a runtime error
passed := harness.Match(out, harness.Normalize(expected), schema.CompareMode)
```

The program is built for each submission and never stored. The added code is in `internal/harness/templates`.
Marks depend on it, so it is the **same text, byte for byte**, as `prepare_executable_code` in `ZAP-BE`, and
`Match` gives the same verdicts as `outputs_match`. The deliberate differences are:

- **Complete program or function?** Words in comments and strings no longer count, nor parts of longer names:
  `main` in C and C++ (`domain(` did count), `static void main` in Java, `readFileSync` and `process.stdin` in
  Node, `__name__` and `__main__` in Python. Python changes only if the code just defines things, so that it
  printed nothing before.
- **Java:** a commented-out `import java.util` no longer keeps the real imports from being added.
- **Node:** a comment such as `// function for ...` no longer puts a reserved word into the added code.
- **C++:** `bits/stdc++.h` comes first, so that the header compiled in advance is used. If one of the names it
  adds could clash with the student's code (`fastHeaderIsSafe`), the old text is used.
- **`FLOAT_1E6`:** integers too large for a float compare as text. They crashed the judge before.
- **Line numbers** in error messages are the student's own. Places in added code are called `judge wrapper`.

`templates/cpp/new_names.txt` and `new_macros.txt` hold the names that header adds. After a change of the
compiler, make them again with `testdata/cpp_names.sh`.

## Tests

The pipeline runs all of these except the fault tests, which take too long. Run those after a change of retries or saving.

They need Linux and root, so they run in the `suite` image:

```sh
docker build --target suite -t zap-judge-suite .
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/sandbox.test zap-judge-suite -test.v
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/language.test zap-judge-suite -test.v
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/harness.test zap-judge-suite -test.v -test.timeout 60m
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/judge.test zap-judge-suite -test.v
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g -e ZAP_SERVICE_TEST=1 \
  --entrypoint /suite/service.test zap-judge-suite -test.v
```

`judge.test` judges whole submissions with the database in memory. The tests with a real MongoDB, and the
comparison with the first executor, need a throwaway one:

```sh
docker network create judge
docker run -d --rm --name judge-mongo --network judge -p 127.0.0.1:27117:27017 --tmpfs /data/db mongo:8
ZAP_TEST_MONGODB_URI=mongodb://127.0.0.1:27117 go test -race ./internal/store

docker build --target compare -t zap-judge-compare .
docker run --rm --privileged --cpus=4 --memory=4g --network judge -w /tmp -e LANG=C.UTF-8 \
  -e PYTHONDONTWRITEBYTECODE=1 -e MONGODB_URI=mongodb://judge-mongo:27017 \
  -v $PWD/../ZAP-BE:/be:ro -v $PWD/internal/judge/testdata:/td:ro \
  --entrypoint python3 zap-judge-compare /td/side_by_side.py
```

`stored_tests.py` in the same place, started in the same way, saves questions with big tests with `ZAP-BE`, in file
storage and in the database, and compares what both judges save. It imitates Google Cloud Storage in the container, so no
cloud is needed. It also breaks the storage.

The plain compiler is compared in the same way, without a database:

```sh
docker run --rm --privileged --cpus=4 --memory=4g -w /tmp -e LANG=C.UTF-8 -e PYTHONDONTWRITEBYTECODE=1 \
  -v $PWD/../ZAP-BE:/be:ro -v $PWD/internal/play/testdata:/td:ro \
  --entrypoint python3 zap-judge-compare /td/side_by_side.py
```

The fault tests break machines, the network and a database with three members on purpose, also at random. They
check in the log of the database that every submission ends once and with the right result:

```sh
docker build --target faults -t zap-judge-faults .
docker run --rm --privileged --tmpfs /work -e LANG=C.UTF-8 -e PYTHONDONTWRITEBYTECODE=1 -e JUDGE_LEASE_SECONDS=6 -w /tmp \
  -v $PWD/../ZAP-BE:/be:ro -v $PWD/internal/judge/testdata:/td:ro --entrypoint python3 zap-judge-faults \
  /td/faults.py steps database switch soak 180
```

A short lease saves time. Without `JUDGE_LEASE_SECONDS` it is the real one. `-e SEED=7` repeats the choices of a soak.

`side_by_side.py` gives the same submissions to both judges and compares the saved documents field by field. Each
difference is listed there with its reason, and one that is not listed fails.

Add `-e ZAP_SANDBOX_MEMORY=polling` to test the fallback memory method. Run that alone: it also watches the
machine's free memory, so other busy containers can cause a false memory verdict.
`go test ./...` on a Mac runs only the
tests that do not need Linux.

The harness tests compare with recorded results of the Python judge, so they need no Python. To record them
again after a deliberate change in `ZAP-BE`, in `internal/harness/testdata`:

```sh
P=../../../../.venv/bin/python
$P reference.py wrap wrap.jsonl 1 0
$P reference.py table match.json
$P reference.py cases runs.jsonl.gz 50
docker run --rm -e LANG=C.UTF-8 -e ZAP_BE=/be -v $PWD/../../../../ZAP-BE:/be:ro -v $PWD:/td \
  --entrypoint python3 zap-judge-suite /td/reference.py run /td/runs.jsonl.gz
```

A wide comparison uses generated cases, with any seed and count:

```sh
$P reference.py wrap /tmp/wrap.jsonl 7 50000 && ZAP_WRAP_CASES=/tmp/wrap.jsonl go test .. -v -run TestSameProgram
$P reference.py match /tmp/match.jsonl 7 300000 && ZAP_MATCH_CASES=/tmp/match.jsonl go test .. -v -run Wide
```

`ZAP_RUN_CASES` does the same for a file made with `cases` and `run`, inside the image.
