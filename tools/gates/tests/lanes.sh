#!/usr/bin/env bash
# Self-test for the CI lanes (TEST-OPT A1, lib.sh in_lane): with cargo, pnpm, gitleaks and just
# stubbed, each GATES_LANE runs exactly its part of G0, G1 and G4; a Playwright shard leaves one
# renamed blob report; the e2e-report lane merges them, counts the tests and refuses a missing
# shard; and with no lane (local runs) everything runs as before.
# Run: bash tools/gates/tests/lanes.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE" && git rev-parse --show-toplevel)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
BIN="$SCRATCH/bin"; mkdir -p "$BIN" "$SCRATCH/target/nextest/default"
export STUB_LOG="$SCRATCH/calls.log" STUB_TARGET="$SCRATCH/target"

# One stub for every tool: it logs its command line and fakes just enough output.
cat >"$BIN/stub" <<'EOF'
#!/usr/bin/env bash
tool=$(basename "$0"); echo "$tool $*" >>"$STUB_LOG"
case "$tool $*" in
  "cargo metadata"*) printf '{"target_directory":"%s","workspace_root":"/","workspace_members":[],"packages":[]}\n' "$STUB_TARGET" ;;
  "cargo nextest list"*) echo "jade-core security::stub_test" ;;
  "cargo nextest run"*)
    echo "Summary [ 1.000s] 9000 tests run: 9000 passed, 0 skipped"
    cat >"$STUB_TARGET/nextest/default/junit.xml" <<'XML'
<testsuites><testsuite name="jade-core"><testcase name="security::stub_test" classname="jade-core"/></testsuite></testsuites>
XML
    ;;
  "pnpm -C app exec vitest"*)
    for a in "$@"; do case "$a" in --outputFile=*) echo '{"numTotalTests": 9000}' >"${a#--outputFile=}" ;; esac; done ;;
  "pnpm -C app exec playwright test"*--reporter=blob*)
    mkdir -p "$PLAYWRIGHT_BLOB_OUTPUT_DIR" && : >"$PLAYWRIGHT_BLOB_OUTPUT_DIR/report.zip" ;;
  "pnpm -C app exec playwright test"* | "pnpm -C app exec playwright merge-reports"*)
    echo '{"stats":{"expected":9000,"unexpected":0,"flaky":0},"suites":[]}' >"$PLAYWRIGHT_JSON_OUTPUT_NAME" ;;
esac
exit 0
EOF
chmod +x "$BIN/stub"
for t in cargo pnpm gitleaks just; do ln -s stub "$BIN/$t"; done
export PATH="$BIN:$PATH"

PATHS_BOTH="crates/core/src/lib.rs app/src/main.tsx"
# gate <lane> <gates> [env...]: runs run.sh at merge level; prints its output, logs calls.
gate() {
  local lane="$1" only="$2"; shift 2
  : >"$STUB_LOG"
  (cd "$ROOT" && env GATES_LANE="$lane" GATE_LOGDIR="$SCRATCH/logs" CARGO_TARGET_DIR="$STUB_TARGET" "$@" \
    bash tools/gates/run.sh --level merge --only "$only" --paths "$PATHS_BOTH" 2>&1) || true
}
ran() { grep -qF -- "$1" "$STUB_LOG"; }
must() { ran "$2" || { echo "FAIL: $1: '$2' did not run" >&2; cat "$STUB_LOG" >&2; exit 1; }; }
mustnt() { ! ran "$2" || { echo "FAIL: $1: '$2' ran" >&2; cat "$STUB_LOG" >&2; exit 1; }; }
says() { grep -qF -- "$2" <<<"$3" || { echo "FAIL: $1: output lacks '$2':" >&2; echo "$3" >&2; exit 1; }; }

out=$(gate rust-lint G0)
says "rust-lint G0" "G0 PASS" "$out"
must "rust-lint" "cargo clippy --workspace"; mustnt "rust-lint" "pnpm -C app lint"; mustnt "rust-lint" "pnpm -C app typecheck"

out=$(gate app G0)
says "app G0" "G0 PASS" "$out"
must "app" "pnpm -C app lint"; must "app" "pnpm -C app typecheck"; mustnt "app" "cargo clippy"

out=$(gate rust-test G1,G4)
says "rust-test G1" "G1 PASS — rust 9000" "$out"; says "rust-test G4" "G4 PASS" "$out"
must "rust-test" "cargo nextest run --workspace"; must "rust-test" "cargo nextest list"
mustnt "rust-test" "exec vitest"; mustnt "rust-test" "playwright"; mustnt "rust-test" "cargo deny"; mustnt "rust-test" "gitleaks"

out=$(gate app G1)
says "app G1" "G1 PASS — vitest 9000" "$out"
must "app" "exec vitest run"; mustnt "app" "cargo nextest"; mustnt "app" "playwright"

out=$(gate e2e G1 GATES_PW_SHARD=2/3)
says "e2e G1" "e2e shard 2/3" "$out"
must "e2e" "playwright test --test-list $SCRATCH/logs/shard-files.txt --reporter=blob"; mustnt "e2e" "exec vitest"; mustnt "e2e" "cargo nextest"
# The three shards' file lists cover every spec file exactly once (tools/ci/e2e-shards.py).
all_specs=$(cd "$ROOT/app/e2e" && find . -name '*.spec.ts' -type f -not -path './__screenshots__/*' | sed 's|^\./||' | sort)
shards=$(for i in 1 2 3; do python3 -I "$ROOT/tools/ci/e2e-shards.py" "$i" 3; done | sort)
[ "$all_specs" = "$shards" ] || { echo "FAIL: shard file lists differ from the spec files:" >&2; diff <(echo "$all_specs") <(echo "$shards") >&2; exit 1; }
[ -f "$SCRATCH/logs/blob/shard-2-of-3-1.zip" ] || { echo "FAIL: shard blob not renamed: $(ls "$SCRATCH/logs/blob")" >&2; exit 1; }
out=$(gate e2e G1 GATES_PW_SHARD=two)
says "bad shard spec" "G1 FAIL" "$out"

mkdir -p "$SCRATCH/blobs" && : >"$SCRATCH/blobs/a.zip" && : >"$SCRATCH/blobs/b.zip"
out=$(gate e2e-report G1 GATES_PW_BLOBS="$SCRATCH/blobs" GATES_PW_SHARDS=3)
says "a missing shard" "expected 3 shard reports" "$out"
: >"$SCRATCH/blobs/c.zip"
out=$(gate e2e-report G1 GATES_PW_BLOBS="$SCRATCH/blobs" GATES_PW_SHARDS=3)
says "e2e-report G1" "G1 PASS — e2e 9000 (3 shards merged)" "$out"
must "e2e-report" "playwright merge-reports --reporter=json"; mustnt "e2e-report" "playwright test"
grep -qx "playwright=1" "$SCRATCH/logs/g1-run.env" || { echo "FAIL: e2e-report did not record playwright=1 for G6" >&2; exit 1; }
out=$(gate e2e-report G1 GATES_PW_BLOBS="$SCRATCH/nowhere")
says "no blob directory" "G1 FAIL" "$out"

out=$(gate policy G4)
says "policy G4" "G4 PASS" "$out"
must "policy" "cargo deny check"; must "policy" "pnpm -C app audit"; must "policy" "gitleaks git"; mustnt "policy" "cargo nextest"

# No lane: everything, the Playwright run as one JSON report (local runs, the master's merge gate).
out=$(gate all G0,G1)
says "all G1" "rust 9000 vitest 9000 e2e 9000" "$out"
must "all" "cargo clippy"; must "all" "pnpm -C app lint"; must "all" "playwright test --reporter=json"; mustnt "all" "--reporter=blob"
echo "lanes self-test: ok"
