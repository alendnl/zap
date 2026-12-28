#!/usr/bin/env python3
"""After an edit, reminds Claude of hard rule 7 (documents stay true) and names the documents to check.

There is no list to maintain. It searches the documents for the changed file, then for its folder,
then for the folder above, and names the first ones it finds. Once per document and session.
"""
import os
import re
import subprocess
import tempfile

from agent import ROOT, Call

TESTS = re.compile(r"(^|/)(tests?|testdata|evals|__tests__)/|_test\.go$|\.test\.[jt]sx?$")
# Not kept up to date on purpose (records), or not about this project.
SKIPPED = re.compile(r"^docs/architecture/judge-|/evals/|^\.agents/skills/[^/]+/(?!SKILL\.md)")
MOST = 5


def project_files(root):
    out = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=root,
                         capture_output=True, text=True, timeout=5).stdout
    return out.splitlines()


def mentions(root, documents, names):
    # The name as a whole: "ZAP-BE/app" is not found in "ZAP-BE/app/main.py".
    pattern = re.compile(r"(?<![\w./-])(" + "|".join(map(re.escape, names)) + r")(?!/?[\w-])")
    found = []
    for document in documents:
        try:
            with open(os.path.join(root, document), encoding="utf-8") as file:
                text = re.sub(r"(\.\./)+", "", file.read())
        except (OSError, UnicodeDecodeError):
            continue
        hits = len(pattern.findall(text))
        if hits:
            found.append((-hits, document))
    return [document for _, document in sorted(found)][:MOST]


def documents_for(root, path):
    files = project_files(root)
    documents = [f for f in files if f.endswith(".md") and f != path and not SKIPPED.search(f)]
    level = path
    while level:
        names = [level]
        if level.count("/") > 1:
            names.append(level.split("/", 1)[1])  # documents often leave out ZAP-BE/ and the like
        base = os.path.basename(path)
        if level == path and sum(os.path.basename(f) == base for f in files) <= 1:
            names.append(base)
        found = mentions(root, documents, names)
        if found:
            return found
        level = os.path.dirname(level)
    return []


def project_path(file_path):
    """The path inside the project, or "" for a file that no document needs to describe."""
    path = os.path.relpath(os.path.realpath(file_path or ROOT), ROOT)
    if path == "." or path.startswith("..") or TESTS.search(path):
        return ""
    ignored = subprocess.run(["git", "check-ignore", "-q", path], cwd=ROOT, timeout=5).returncode == 0
    return "" if ignored else path


def reminder(path, seen_file):
    """The text for this edit, or "" if all its documents were named before in this session."""
    try:
        with open(seen_file) as file:
            seen = set(file.read().splitlines())
    except FileNotFoundError:
        seen = set()
    found = documents_for(ROOT, path)
    new = [document for document in found or ["(none)"] if document not in seen]
    if not new:
        return ""
    with open(seen_file, "a") as file:
        file.write("".join(document + "\n" for document in new))
    where = f"These mention {path} or its folder: {', '.join(new)}." if found else (
        f"No document mentions {path} or its folder. If this is a new part, it may need a place in one.")
    return (f"Documents stay true (hard rule 7 in AGENTS.md). {where} Before you finish, correct what is no "
            "longer true, and add what the next reader needs. If nothing is wrong or missing, change nothing.")


def main():
    call = Call()
    session = "".join(c for c in call.session if c.isalnum() or c == "-")
    seen_file = os.path.join(tempfile.gettempdir(), f"zap-docs-reminder-{session}")
    waiting_file = seen_file + "-waiting"

    if call.event == "PreInvocation":  # Antigravity, before each model call: hand over what waits
        try:
            with open(waiting_file) as file:
                text = file.read().strip()
            os.remove(waiting_file)
        except FileNotFoundError:
            text = ""
        call.tell(text) if text else call.nothing()

    path = project_path(call.path)
    text = reminder(path, seen_file) if path else ""
    if not text:
        call.nothing()
    if not call.antigravity:
        call.tell(text)
    with open(waiting_file, "a") as file:
        file.write(text + "\n")
    call.nothing()


main()
