#!/usr/bin/env bash
# Prints the version of the judge in this commit: a hash of ZAP-JUDGE without its *.md files.
# It is the tag of its image, so a push that does not change the judge does not deploy it.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
git ls-tree -r HEAD ZAP-JUDGE/ | grep -v '\.md$' | git hash-object --stdin | cut -c1-12
