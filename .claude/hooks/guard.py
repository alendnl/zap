#!/usr/bin/env python3
"""Stops a few commands that break a hard rule of AGENTS.md, and says what to do instead.

Runs before every Bash and Read call. It catches mistakes, it is not a security wall.
Exit code 0 with no output means "go on as usual".
"""
import json
import os
import re
import shlex
import sys

ZAP_OPS = ".agents/skills/project-operations/scripts/zap-ops"
READERS = {"cat", "less", "more", "head", "tail", "bat", "grep", "egrep", "rg", "sed", "awk",
           "strings", "xxd", "cp", "nl", "sort", "base64"}
WRAPPERS = {"sudo", "env", "time", "command", "nohup", "exec", "then", "do", "else", "if", "!", "{"}
ASSIGNMENT = re.compile(r"^[A-Za-z_]\w*=")


def answer(decision, reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": decision,
        "permissionDecisionReason": reason,
    }}))
    sys.exit(0)


def is_secret_file(word):
    # ZAP-FE/.env.local and .env.example hold no secrets.
    return os.path.basename(word) == ".env"


def split_commands(text):
    """The single commands of a shell line, each as a list of words. Skips heredoc text."""
    text = re.sub(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n.*?\n\s*\2(?=\n|$)", r"\3", text, flags=re.S)
    text = text.replace("\\\n", " ").replace("\n", " ; ")
    lexer = shlex.shlex(text, posix=True, punctuation_chars=";|&()")
    lexer.whitespace_split = True
    lexer.commenters = ""
    try:
        words = list(lexer)
    except ValueError:  # an open quote, for example in a comment
        words = re.sub(r"([;|&()]+)", r" \1 ", text).split()
    command = []
    for word in words:
        if word and set(word) <= set(";|&()"):
            if command:
                yield command
            command = []
        else:
            command.append(word)
    if command:
        yield command


def check_git(args):
    while args and args[0].startswith("-"):
        args = args[2:] if args[0] in ("-C", "-c") else args[1:]
    if not args:
        return
    action, rest = args[0], args[1:]
    if action == "add" and any(is_secret_file(word) for word in rest):
        answer("deny", ".env holds secrets and is never committed.")
    url = next((word for word in rest if "://" in word or "@" in word), "")
    other_repository = url.startswith("https://") and "alendnl/zap" not in url
    remote = action in ("push", "pull", "fetch", "ls-remote") or (action == "remote" and "update" in rest)
    if (remote and not other_repository) or (action == "clone" and "git@github.com" in url):
        answer("deny", "Remote Git goes through HTTPS and the token: "
                       f"{ZAP_OPS} git <push|pull|fetch|exec>. See the hard rules in AGENTS.md.")


def check_bash(text):
    safe_database = False
    for words in split_commands(text):
        while words and (words[0] in WRAPPERS or ASSIGNMENT.match(words[0])):
            safe_database = safe_database or words[0].startswith("MONGODB_URI=")
            words = words[1:]
        if not words:
            continue
        name, args = os.path.basename(words[0]), words[1:]
        if name == "export" and any(word.startswith("MONGODB_URI=") for word in args):
            safe_database = True
        elif name == "git":
            check_git(args)
        elif name == "zap-ops" and args[:1] == ["git"] and "push" in args:
            if any(re.match(r"^(--force|-f$|\+)", word) for word in args):
                answer("ask", "This force push rewrites history on GitHub, and main is live.")
        elif name in READERS and any(is_secret_file(word) for word in args):
            answer("deny", ".env holds secrets. For the names only: cut -d= -f1 .env")
        elif name == "pytest" or (name.startswith("python") and args[:2] == ["-m", "pytest"]):
            if not safe_database:
                answer("deny", "Without MONGODB_URI, tests reach the live database. Put this in front: "
                               "MONGODB_URI=mongodb://localhost:27017 (it means a database in memory).")


def main():
    call = json.load(sys.stdin)
    data = call.get("tool_input", {})
    if call.get("tool_name") == "Read":
        if is_secret_file(data.get("file_path", "")):
            answer("deny", ".env holds secrets. For the names only: cut -d= -f1 .env")
    else:
        check_bash(data.get("command", ""))


main()
