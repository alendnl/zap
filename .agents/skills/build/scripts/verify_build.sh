#!/usr/bin/env bash
# Checks the parts of ZAP that changed, all at the same time.
# Works with the old bash 3.2 of macOS.
set -uo pipefail

usage() {
    cat <<'TXT'
Usage: verify_build.sh [options]

Without a part, it checks what changed since origin/main, with uncommitted files.

  -b, --backend    API and old executor: pytest
  -f, --frontend   Website: next build and npm test
  -j, --judge      Judge: gofmt, go vet, go test
  -q, --quiz       Live quiz: gofmt, go vet, go test
  -a, --all        All four
  -l, --lint       Also ESLint for the website, or tsc if ESLint is missing
      --fast       Short pytest errors
  -h, --help       This text

Not included: the sandbox tests and the comparison of both engines (they need Docker), and the tests
of the live quiz that need a real Redis and MongoDB (see ZAP-QUIZ/README.md).
TXT
}

BACKEND=false; FRONTEND=false; JUDGE=false; QUIZ=false; LINT=false; CHOSEN=false
TRACEBACK="long"
while [ $# -gt 0 ]; do
    case "$1" in
        -b|--backend)  BACKEND=true; CHOSEN=true ;;
        -f|--frontend) FRONTEND=true; CHOSEN=true ;;
        -j|--judge)    JUDGE=true; CHOSEN=true ;;
        -q|--quiz)     QUIZ=true; CHOSEN=true ;;
        -a|--all)      BACKEND=true; FRONTEND=true; JUDGE=true; QUIZ=true; CHOSEN=true ;;
        -l|--lint)     LINT=true ;;
        --fast)        TRACEBACK="short" ;;
        -h|--help)     usage; exit 0 ;;
        *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
    esac
    shift
done

ROOT="$(git rev-parse --show-toplevel)" || exit 2
cd "$ROOT" || exit 2
# In a Git worktree, .venv and node_modules are in the main folder.
MAIN_ROOT="$(cd "$(dirname "$(git rev-parse --git-common-dir)")" && pwd)"

if [ "$CHOSEN" = false ]; then
    BASE="$(git merge-base HEAD origin/main 2>/dev/null || echo HEAD)"
    while IFS= read -r file; do
        case "$file" in
            *.md|.agents/*|.claude/*|docs/*) ;;
            ZAP-FE/*|package.json|package-lock.json) FRONTEND=true ;;
            # The API's tests read this file too.
            ZAP-JUDGE/internal/judge/testdata/*) JUDGE=true; BACKEND=true ;;
            ZAP-JUDGE/*) JUDGE=true ;;
            ZAP-QUIZ/*) QUIZ=true ;;
            # The API's tests also check the deploy scripts.
            ZAP-BE/*|pytest.ini|infra/*|.github/*) BACKEND=true ;;
        esac
    done < <(git diff --name-only "$BASE"; git ls-files --others --exclude-standard)
fi
[ "$LINT" = true ] && FRONTEND=true

LOGS="$(mktemp -d)"
NAMES=(); PIDS=(); LINKED=false
cleanup() {
    [ ${#PIDS[@]} -gt 0 ] && kill "${PIDS[@]}" 2>/dev/null
    [ "$LINKED" = true ] && [ -L "$ROOT/node_modules" ] && rm -f "$ROOT/node_modules"
    rm -rf "$LOGS"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# start <name> <command...>: runs it in the background, with its own log.
start() {
    local name="$1"; shift
    "$@" >"$LOGS/${#NAMES[@]}" 2>&1 &
    NAMES+=("$name"); PIDS+=("$!")
}
missing() { echo "$1"; return 1; }

no_conflicts() {
    ! git grep --untracked -nE '^(<<<<<<< |>>>>>>> )' -- ':!*.md'
}

go_format() {
    local files; files="$(gofmt -l .)" || return 1
    [ -z "$files" ] || { echo "Run gofmt -w on:"; echo "$files"; return 1; }
}

START=$SECONDS
start "no merge conflicts" no_conflicts

if [ "$BACKEND" = true ]; then
    # "localhost" means a database in memory. Without this, tests read the address
    # of the live database from .env.
    export MONGODB_URI="mongodb://localhost:27017"
    PYTEST=""
    for candidate in "$ROOT/.venv/bin/pytest" "$MAIN_ROOT/.venv/bin/pytest" "$(command -v pytest)"; do
        [ -x "$candidate" ] && { PYTEST="$candidate"; break; }
    done
    if [ -z "$PYTEST" ]; then
        start "API tests" missing "pytest not found. See docs/development/local-setup.md"
    else
        # Tests that run the old engine share /tmp/zap/submissions, so they stay in one group.
        ENGINE=(); A=(); B=(); C=(); n=0
        while IFS= read -r file; do
            if grep -qE 'JudgeEngine|execute_compiler_run|executor\.|app\.compiler' "$file"; then
                ENGINE+=("$file")
            else
                case $((n % 3)) in 0) A+=("$file") ;; 1) B+=("$file") ;; 2) C+=("$file") ;; esac
                n=$((n + 1))
            fi
        done < <(find ZAP-BE/tests -name 'test_*.py' | sort)
        run_tests() { "$PYTEST" -q --tb="$TRACEBACK" -p no:cacheprovider "$@"; }
        [ ${#ENGINE[@]} -gt 0 ] && start "API tests: engine" run_tests "${ENGINE[@]}"
        [ ${#A[@]} -gt 0 ] && start "API tests: group 1" run_tests "${A[@]}"
        [ ${#B[@]} -gt 0 ] && start "API tests: group 2" run_tests "${B[@]}"
        [ ${#C[@]} -gt 0 ] && start "API tests: group 3" run_tests "${C[@]}"
    fi
fi

if [ "$FRONTEND" = true ]; then
    if [ ! -e node_modules ] && [ "$ROOT" != "$MAIN_ROOT" ] && [ -d "$MAIN_ROOT/node_modules" ]; then
        ln -s "$MAIN_ROOT/node_modules" node_modules && LINKED=true
    fi
    if [ ! -e node_modules ]; then
        start "website" missing "node_modules not found. Run: npm install"
    else
        start "website build" npm run build --workspace=ZAP-FE
        start "website tests" npm test --workspace=ZAP-FE
        if [ "$LINT" = true ]; then
            if [ -x node_modules/.bin/eslint ]; then
                start "website lint" npm run lint --workspace=ZAP-FE
            else
                start "website types" node_modules/.bin/tsc -p ZAP-FE/tsconfig.json --noEmit
            fi
        fi
    fi
fi

# go_part <name> <folder>
go_part() {
    if ! command -v go >/dev/null 2>&1; then
        start "$1" missing "go not found. See docs/development/local-setup.md"
        return
    fi
    cd "$2" || exit 2
    start "$1 format" go_format
    start "$1 vet" go vet ./...
    start "$1 tests" go test ./...
    cd "$ROOT" || exit 2
}
[ "$JUDGE" = true ] && go_part "judge" ZAP-JUDGE
[ "$QUIZ" = true ] && go_part "quiz" ZAP-QUIZ

if [ ${#NAMES[@]} -eq 1 ]; then
    echo "No code changed, so no tests run. Use --all to run them anyway."
fi

FAILED=0
i=0
while [ $i -lt ${#NAMES[@]} ]; do
    if wait "${PIDS[$i]}"; then
        echo "ok      ${NAMES[$i]}   $(grep -E '^[0-9]+ passed|^(# |ℹ )pass ' "$LOGS/$i" | tail -1)"
    else
        FAILED=$((FAILED + 1))
        echo "FAILED  ${NAMES[$i]}"
        tail -n 150 "$LOGS/$i" | sed 's/^/    /'
    fi
    i=$((i + 1))
done
PIDS=()

echo
if [ "$FAILED" -eq 0 ]; then
    echo "VERIFICATION SUCCESSFUL in $((SECONDS - START)) s"
else
    echo "VERIFICATION FAILED: $FAILED of ${#NAMES[@]}, in $((SECONDS - START)) s"
    exit 1
fi
