# The engines that run student code

There are two until task 15 of the [build plan](../architecture/judge-build-plan.md) removes the old one.

| | The judge | The old executor |
|---|---|---|
| Code | `ZAP-JUDGE`, Go | `ZAP-BE/executor`, Python |
| Services | `zap-judge`, `zap-judge-play` | `zap-executor` |
| Used | Always, since 28 December 2026 | Only when the switch is off, and for the playground of a local API |
| Described in | [`ZAP-JUDGE/README.md`](../../ZAP-JUDGE/README.md) | Here |
| Tests | One after another, each in its own sandbox | Several at once, as separate processes of one user |
| Limits | Time, memory, output and processes are enforced | Time and output. **Memory is not enforced** |
| Limits come from | `languageLimits` | `executionLimits` |

**They must give the same results.** The job `judge-comparison` of the pipeline checks the built programs, the matching of answers, saved submissions, big tests and the playground. A change in one that the student can notice needs the same change in the other.

## The wrapper

A student writes only a method or function. The engine builds a complete program around it: read the JSON input, call the method, print the answer. `ioSchema` of the question says how. There is no code for single questions.

Code: `ZAP-JUDGE/internal/harness` and `ZAP-BE/executor/core/harness/`, one file for each language.

## The old executor

| Path in `ZAP-BE/executor` | What it is |
|---|---|
| `tasks/handler.py` | Takes jobs from Cloud Tasks and saves results |
| `judge/judge.py` | Compiles, runs the tests, finds the verdict |
| `core/harness/` | The wrapper and the matching of answers |
| `languages/` | How to compile and run each language |
| `sandbox/sandbox.py` | A temporary folder, a clean environment, time and output limits. No separation between students |
| `compiler_runner.py` | One run for the playground |

Its folder is `/tmp/zap/submissions/<submission id>`. Tests use fixed ids, so two test runs at the same time can delete each other's files.

Do not add features here.
