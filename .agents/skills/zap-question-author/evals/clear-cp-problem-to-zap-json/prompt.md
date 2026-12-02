---
tags: [skill-creator, zap-question-author]
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Convert this problem into ZAP Question JSON so I can paste it in the Admin UI. Do not ask me anything unless absolutely necessary; output only the valid JSON.

Title: Warehouse Package Pairing
Statement:
A warehouse has N packages with integer weights W[0..N-1]. You want to ship two distinct packages together in a single crate whose weight capacity is at most LIMIT. Count how many unordered pairs (i, j) with 0 <= i < j < N have W[i] + W[j] <= LIMIT.

Input Format:
Line 1: N LIMIT
Line 2: N space-separated integers W[0..N-1]

Output Format:
Print one integer: the count of valid pairs.

Constraints:
- 1 <= N <= 100000
- 1 <= LIMIT <= 10^12
- 1 <= W[i] <= 10^12
- The answer fits in a signed 64-bit integer.

Test Cases:
1. Input:
4 10
3 7 2 8
Expected: 4

2. Input:
5 5
1 2 3 4 5
Expected: 4

3. Input:
3 1000000000000
500000000000 500000000000 500000000001
Expected: 1
