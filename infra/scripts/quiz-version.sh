#!/usr/bin/env bash
# Prints the version of the live quiz in this commit: a hash of ZAP-QUIZ without its *.md files.
# It is the tag of its image, so a push that does not change the quiz does not deploy it.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
git ls-tree -r HEAD ZAP-QUIZ/ | grep -v '\.md$' | git hash-object --stdin | cut -c1-12
