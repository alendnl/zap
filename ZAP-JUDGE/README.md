# ZAP judge

The Go service that will run student code. Plan: `docs/architecture/judge-build-plan.md`.
So far it holds the sandbox (task 1) and a health route. Nothing here runs code sent over the network yet.

| Path | What it is |
|---|---|
| `cmd/zap-judge` | The service. `GET /health` |
| `internal/sandbox` | `Sandbox.Run`: one untrusted command with hard limits |
| `cmd/sandbox-suite` | Runs the built-in sandbox tests on request. Only in the `suite` image |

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

## Tests

They need Linux and root, so they run in the `suite` image:

```sh
docker build --target suite -t zap-judge-suite .
docker run --rm --privileged --cpuset-cpus=0 --memory=2g --memory-swap=2g \
  --entrypoint /suite/sandbox.test zap-judge-suite -test.v
```

Add `-e ZAP_SANDBOX_MEMORY=polling` to test the fallback memory method. Run that alone: it also watches the
machine's free memory, so other busy containers can cause a false memory verdict.
`go test ./...` on a Mac runs only the
tests that do not need Linux.
