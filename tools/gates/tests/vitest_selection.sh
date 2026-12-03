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
# Reads one file by name, no readdir (round 1 MUST 1: tokens.test.ts reads tokens.css this way).
printf ':root {}\n' >"$WS/app/src/design/tokens.css"
printf 'import { readFileSync } from "node:fs";\ntest("t", () => readFileSync("src/design/tokens.css"));\n' >"$WS/app/src/design/tokens.test.ts"
# Reads a file under app/src-tauri (round 1 MUST 2: plugins/session.test.ts reads plugin_manifest.rs).
mkdir -p "$WS/app/src-tauri/src"
printf 'export {};\n' >"$WS/app/src-tauri/src/sdk.js"
printf 'fn f() {}\n' >"$WS/app/src-tauri/src/other.rs"
printf 'import fs from "fs";\ntest("s", () => fs.readFileSync("src-tauri/src/sdk.js"));\n' >"$WS/app/src/feature/sdk.test.ts"
# Round 2 (b): a dynamic node:fs import, and a readdir call with no node:fs import of its own.
printf 'test("d", async () => (await import("node:fs")).existsSync("x"));\n' >"$WS/app/src/feature/dyn.test.ts"
printf 'import { readdirSync } from "./walker";\ntest("w", () => readdirSync("src"));\n' >"$WS/app/src/design/walk.test.ts"
# Round 2 (c): a src-tauri path built from parts; the test names the file's directory only.
mkdir -p "$WS/app/src-tauri/src/protocols"
printf 'import { readFileSync } from "node:fs";\nimport { join } from "node:path";\ntest("p", () => readFileSync(join("src-tauri", "src", "protocols", "a.js")));\n' >"$WS/app/src/feature/parts.test.ts"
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

FS="src/design/scan.test.ts src/design/tokens.test.ts src/design/walk.test.ts src/feature/dyn.test.ts src/feature/parts.test.ts src/feature/sdk.test.ts"
expect "a source file: its related tests plus every test that imports node:fs" \
  "related src/feature/a.ts $FS --run --passWithNoTests" "$(sel "$WS" app/src/feature/a.ts)"
expect "only an e2e spec: the fs tests still run" \
  "related $FS --run --passWithNoTests" "$(sel "$WS" app/e2e/x.spec.ts)"
expect "a deleted source: no related file, the fs tests still run" \
  "related $FS --run --passWithNoTests" "$(sel "$WS" app/src/feature/gone.ts)"
expect "a stylesheet read by name (readFileSync)" \
  "related src/design/tokens.css $FS --run --passWithNoTests" "$(sel "$WS" app/src/design/tokens.css)"
# app/src-tauri is Rust to app_changed, but a file there that a Vitest test names is a Vitest input.
expect "a src-tauri file a test reads" "related $FS --run --passWithNoTests" "$(sel "$WS" app/src-tauri/src/sdk.js)"
expect "a src-tauri file no test reads" "" "$(sel "$WS" app/src-tauri/src/other.rs)"
tc() { (cd "$1" && GATE_LEVEL=quick GATE_PATHS="$2" GATE_LOGDIR="$SCRATCH/logs" bash -c 'source "$1"; if app_tests_changed; then echo yes; else echo no; fi' _ "$LIB"); }
expect "app_tests_changed: src-tauri file a test reads" yes "$(tc "$WS" app/src-tauri/src/sdk.js)"
expect "app_tests_changed: src-tauri file no test reads" no "$(tc "$WS" app/src-tauri/src/other.rs)"
expect "app_tests_changed: an app source" yes "$(tc "$WS" app/src/feature/a.ts)"
expect "app_tests_changed: a file in a directory a test names" yes "$(tc "$WS" app/src-tauri/src/protocols/new.js)"
expect "app_tests_changed: docs" no "$(tc "$WS" docs/x.md)"
expect "a config file: everything" "run" "$(sel "$WS" app/src/feature/a.ts app/vitest.config.ts)"
expect "no app path: Vitest does not run" "" "$(sel "$WS" docs/x.md)"

# The real tree: the BATCH-30 change (a new fixture file) selects the scans it can break.
real="$(sel "$REAL" app/src/features/editor/engine/__fixtures__/display-corpus.ts)"
for scan in src/design/no-raw-values.test.ts src/design/motion-rules.test.ts src/i18n/hardcoded.test.ts \
  src/i18n/startup.test.ts src/card-frame/no-ipc.test.ts; do
  has "real tree, fixture change selects $scan" "$scan" "$real"
done
# The tokens stylesheets: `vitest related` selects nothing for a .css file (round 1 MUST 1).
real="$(sel "$REAL" app/src/design/tokens.css)"
for t in src/design/tokens.test.ts src/design/accent-distance.test.ts src/design/motion.test.ts \
  src/design/insights/insights-tokens.test.ts; do
  has "real tree, tokens.css selects $t" "$t" "$real"
done
# Files under app/src-tauri that Vitest tests read (round 1 MUST 2).
has "real tree, plugin_sdk.js" src/plugins/sdk-top-level.test.ts "$(sel "$REAL" app/src-tauri/src/protocols/plugin_sdk.js)"
has "real tree, plugin_manifest.rs" src/plugins/session.test.ts "$(sel "$REAL" app/src-tauri/src/protocols/plugin_manifest.rs)"
has "real tree, command-groups.toml" src/App.test.tsx "$(sel "$REAL" app/src-tauri/permissions/command-groups.toml)"
expect "real tree, a Rust file no test reads" "" "$(sel "$REAL" app/src-tauri/src/lib.rs)"

echo "vitest_selection: all cases pass"
