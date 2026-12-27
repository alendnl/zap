# ZAP judge

The Go service that will run student code. Plan: `docs/architecture/judge-build-plan.md`.
So far it holds the sandbox (task 1), compiling and running the five languages (task 2), building the program
around a student's function and comparing answers (task 3), and a health route.
Nothing here runs code sent over the network yet.

| Path | What it is |
|---|---|
| `cmd/zap-judge` | The service. `GET /health` |
| `internal/sandbox` | `Sandbox.Run`: one untrusted command with hard limits |
| `internal/language` | `Runner.Prepare` compiles or checks code once, `Program.Run` runs it for one test |
| `internal/harness` | `Wrap` builds the complete program from the student's code, `Match` compares answers |
| `prepare-languages.sh` | Runs during the image build. Makes the two files that speed up C++ and Java compiling |
| `cmd/sandbox-suite` | Runs the built-in tests on request. Only in the `suite` image |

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

They need Linux and root, so they run in the `suite` image:

```sh
docker build --target suite -t zap-judge-suite .
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/sandbox.test zap-judge-suite -test.v
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/language.test zap-judge-suite -test.v
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/harness.test zap-judge-suite -test.v -test.timeout 60m
```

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
