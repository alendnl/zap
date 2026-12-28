---
trigger: always_on
---

# Coding principles

Short copy of [`context/03-code-standards.md`](../../context/03-code-standards.md), which also has the rules for Python, TypeScript, Go and the database. Change that file first.

1. When two rules disagree, choose what makes a mistake cheaper and the code easier to read.
2. Check input where it enters. Say what failed and what to do. No empty `except` or `catch`.
3. Do not trust ids, marks or times that a page sends.
4. Understand code before you remove it. Fix the cause, not the sign.
5. Follow a change to its end: callers, saved data, the other judge, the website.
6. Change only what the task needs.
7. Rule of Three: extract something shared at the third real use.
8. Clear names, early returns, comments that say why.
9. Never log source code, tests, passwords or tokens. Never write a secret into a file that Git tracks.
10. State that can race changes in one database update with the condition in its filter.
11. Every query has a limit, every call that waits has a timeout.
12. A bug fix comes with a test that fails without it. Test what comes out, not private details.
