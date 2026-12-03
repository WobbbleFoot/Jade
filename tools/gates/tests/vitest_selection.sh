#!/usr/bin/env bash
# Self-test for quick-level Vitest selection (lib.sh vitest_selection, shared by check-fast and the
# quick gate's G1). `vitest related` follows imports only, so a test that reads the tree through
# node:fs (a whole-tree scan such as design/no-raw-values.test.ts) is never related to the file it
# checks. TEST-OPT-1ab-FOLLOW 1: every such scan runs on any app change. Its miss let BATCH-30 turn
# main red (a fixture with raw colours, fixed de3a45b6, 2026-12-03).
# Uses a scratch app tree, then checks the real one.
# Run: bash tools/gates/tests/vitest_selection.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB="$HERE/../lib.sh"
REAL="$(cd "$HERE" && git rev-parse --show-toplevel)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
WS="$SCRATCH/ws"

mkdir -p "$WS/app/src/design" "$WS/app/src/feature" "$WS/app/e2e" "$WS/docs"
printf 'export const a = 1;\n' >"$WS/app/src/feature/a.ts"
printf 'import { a } from "./a";\ntest("a", () => expect(a).toBe(1));\n' >"$WS/app/src/feature/a.test.ts"
printf 'import { readdirSync } from "node:fs";\ntest("scan", () => readdirSync("src"));\n' >"$WS/app/src/design/scan.test.ts"
printf 'const m = import.meta.glob("../**/*.ts");\ntest("glob", () => m);\n' >"$WS/app/src/design/glob.test.tsx"
git -C "$WS" init -q

sel() { # root, paths -> VITEST_ARGS, space-separated
  local root="$1"; shift
  (cd "$root" && GATE_LEVEL=quick GATE_PATHS="$*" GATE_LOGDIR="$SCRATCH/logs" \
    bash -c 'source "$1"; vitest_selection; echo "${VITEST_ARGS[*]}"' _ "$LIB")
}
expect() { # description, expected, actual
  [ "$2" = "$3" ] || { echo "FAIL: $1: wanted '$2', got '$3'" >&2; exit 1; }
}
has() { # description, needle, haystack
  case " $3 " in *" $2 "*) ;; *) echo "FAIL: $1: '$2' not in '$3'" >&2; exit 1 ;; esac
}

expect "a source file: its related tests plus every fs scan" \
  "related src/feature/a.ts src/design/scan.test.ts --run --passWithNoTests" "$(sel "$WS" app/src/feature/a.ts)"
expect "only an e2e spec: the fs scans still run" \
  "related src/design/scan.test.ts --run --passWithNoTests" "$(sel "$WS" app/e2e/x.spec.ts)"
expect "a deleted source: no related file, the scans still run" \
  "related src/design/scan.test.ts --run --passWithNoTests" "$(sel "$WS" app/src/feature/gone.ts)"
expect "a config file: everything" "run" "$(sel "$WS" app/src/feature/a.ts app/vitest.config.ts)"
expect "no app path: Vitest does not run" "" "$(sel "$WS" docs/x.md)"

# The real tree: the BATCH-30 change (a new fixture file) selects the scans it can break.
real="$(sel "$REAL" app/src/features/editor/engine/__fixtures__/display-corpus.ts)"
for scan in src/design/no-raw-values.test.ts src/design/motion-rules.test.ts src/i18n/hardcoded.test.ts \
  src/i18n/startup.test.ts src/card-frame/no-ipc.test.ts; do
  has "real tree, fixture change selects $scan" "$scan" "$real"
done

echo "vitest_selection: all cases pass"
