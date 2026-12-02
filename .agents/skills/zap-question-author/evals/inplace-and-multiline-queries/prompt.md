---
tags: [skill-creator, zap-question-author]
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Convert this problem and its test cases into ZAP Question JSON for Admin UI upload. Output only the JSON unless clarification is strictly required.

Title: Range Threshold Counter
Statement:
Given an integer array A of length N and Q queries. Each query has three integers L, R, X (0-indexed inclusive). For each query, return how many elements in A[L..R] are strictly greater than X. Print each query answer on its own line.

Constraints:
- 1 <= N <= 50000
- 1 <= Q <= 50000
- -10^9 <= A[i], X <= 10^9

Test Cases:
Sample:
5 3
10 4 7 2 9
0 4 5
1 3 3
2 4 9
Expected:
3
2
0

Hidden:
4 2
1 1 1 1
0 3 0
0 3 1
Expected:
4
0
