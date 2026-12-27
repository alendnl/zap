# ZAP judge

The Go service that will run student code. Plan: `docs/architecture/judge-build-plan.md`.
So far it holds the sandbox (task 1), compiling and running the five languages (task 2) and a health route.
Nothing here runs code sent over the network yet.

| Path | What it is |
|---|---|
| `cmd/zap-judge` | The service. `GET /health` |
| `internal/sandbox` | `Sandbox.Run`: one untrusted command with hard limits |
| `internal/language` | `Runner.Prepare` compiles or checks code once, `Program.Run` runs it for one test |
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

## Tests

They need Linux and root, so they run in the `suite` image:

```sh
docker build --target suite -t zap-judge-suite .
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/sandbox.test zap-judge-suite -test.v
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/language.test zap-judge-suite -test.v
```

Add `-e ZAP_SANDBOX_MEMORY=polling` to test the fallback memory method. Run that alone: it also watches the
machine's free memory, so other busy containers can cause a false memory verdict.
`go test ./...` on a Mac runs only the
tests that do not need Linux.
