# Design 2: two tests at a time (saved for later)

Status: **not in use.** We chose Design 1 (one test after another) on 27 December 2026. Pick this up if students wait too long.

## The idea

One submission still gets one function. The function has 2 CPUs instead of 1. It runs two tests at the same time, so 10 tests take about half as long.

```
Submission -> one function with 2 CPUs
                compile once
                CPU A: test 1, 3, 5, 7, 9
                CPU B: test 2, 4, 6, 8, 10
              -> result
```

## What we did to make it work

1. **Locked each test to its own CPU**, so the two tests do not take turns on one CPU. This works only in Google's second generation environment.
2. **Ran every test in its own process**, so memory from one test never reaches another.
3. **Gave every test its own empty temporary folder**, so it cannot see other files.
4. **Switched off the network** for student code.
5. **Set limits** on memory, number of processes and file size.
6. **Killed everything a test started** when its time ran out.

Design 1 needs steps 2 to 6 as well. Only step 1 and the second CPU are extra.

## What we measured

| | Design 1 | Design 2 |
|---|---|---|
| Typical wait, from real submissions | 2.3 s | 1.5 s |
| Slowest 1 in 20 wait more than | 6.0 s | 3.6 s |
| Cost for 10,000 Submits | about ₹79 | about ₹123 |
| Speed of each single test | normal | 8 to 13% slower |

## When to switch

- Many students wait more than 5 seconds, or
- new, heavier tests make the wait much longer.

## How to switch

Build the runner with a setting for how many tests run at once. Then change it from 1 to 2 and give the function 2 CPUs.

## Still to do first

- One memory limit for a whole test, not for each process. It worked only when the container ran as root.
- Check the time limits again, because each test runs a little slower.

Working test code: `experiments/judge-spike/designs/worker.py`. Full results: sections 16 to 19 of the research (kept outside the repository).
