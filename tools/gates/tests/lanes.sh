#!/usr/bin/env bash
# Self-test for the CI lanes (TEST-OPT A1, lib.sh in_lane): with cargo, pnpm, gitleaks and just
# stubbed, each GATES_LANE runs exactly its part of G0, G1 and G4, and an unknown lane fails; a
# Playwright shard runs its share of the files Playwright lists (any name pattern) and leaves one
# renamed blob report, or a marker when it has no files; a failed split fails the shard; the
# e2e-report lane merges them, counts the tests, refuses a missing shard and a file set that
# differs from `playwright --list`; and with no lane (local runs) everything runs as before.
# Run: bash tools/gates/tests/lanes.sh
set -euo pipefail
# The cases set GATES_SCANS themselves; the caller's value (the master's integration gate runs with
# GATES_SCANS=all) must not leak into the cases that test it unset.
unset GATES_SCANS

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE" && git rev-parse --show-toplevel)"
# The free-disk check (DISK-GUARD-2) is not what this test checks; tests/disk_min.sh covers it.
export JADE_DISK_MIN_GB=0
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
BIN="$SCRATCH/bin"; mkdir -p "$BIN" "$SCRATCH/target/nextest/default"
export STUB_LOG="$SCRATCH/calls.log" STUB_TARGET="$SCRATCH/target"
# G1 reads the stubbed nextest's report here, not the worktree's real one (lib.sh nextest_junit).
export GATE_NEXTEST_STORE="$STUB_TARGET/nextest"

# One stub for every tool: it logs its command line and fakes just enough output.
cat >"$BIN/stub" <<'EOF'
#!/usr/bin/env bash
tool=$(basename "$0"); echo "$tool $*" >>"$STUB_LOG"
case "$tool $*" in
  "cargo metadata"*) printf '{"target_directory":"%s","workspace_root":"/","workspace_members":["app","core"],"packages":[{"id":"app","name":"jade-app","manifest_path":"/app/src-tauri/Cargo.toml","dependencies":[{"name":"jade-core","path":"/crates/core"}]},{"id":"core","name":"jade-core","manifest_path":"/crates/core/Cargo.toml","dependencies":[]}]}\n' "$STUB_TARGET" ;;
  "cargo nextest list"*)
    [ -n "${STUB_LIST_FAIL:-}" ] && { echo "error: could not compile" >&2; exit 101; }
    # STUB_LIST_EMPTY=<text>: a filterset containing <text> matches no test.
    case "$*" in *"${STUB_LIST_EMPTY:-@none@}"*) ;; *) echo "jade-core security::stub_test" ;; esac ;;
  "cargo nextest run"*)
    # A -p run is a subset: it prints fewer tests than the tests.rust baseline, so a -p count that
    # reached the count check would fail it (TEST-OPT-1ab-FOLLOW 2). -E is the csp.rs scan run.
    case " $* " in *" -E "*) n=${STUB_SCAN_N-2} ;; *" -p "*) n=12 ;; *) n=9000 ;; esac
    echo "Summary [ 1.000s] $n tests run: $n passed, 0 skipped"
    cat >"$STUB_TARGET/nextest/default/junit.xml" <<'XML'
<testsuites><testsuite name="jade-core"><testcase name="security::stub_test" classname="jade-core"/></testsuite></testsuites>
XML
    ;;
  "pnpm -C app exec vitest"*)
    for a in "$@"; do case "$a" in --outputFile.json=*) echo '{"numTotalTests": 9000}' >"${a#--outputFile.json=}" ;; esac; done ;;
  "pnpm -C app exec playwright test --list"*)
    python3 -I -c 'import json,sys;json.dump({"suites":[{"title":f,"file":f,"specs":[{"title":"t","file":f,"tests":[{}]}]} for f in sys.argv[2:]]},open(sys.argv[1],"w"))' \
      "$PLAYWRIGHT_JSON_OUTPUT_NAME" ${STUB_FILES-a.spec.ts b/c.spec.ts d.test.ts e.spec.tsx f.spec.mjs} ;;
  "pnpm -C app exec playwright merge-reports"*)
    python3 -I -c 'import json,sys;json.dump({"stats":{"expected":9000,"unexpected":0,"flaky":0},"suites":[{"title":f,"file":f,"specs":[{"title":"t","file":f,"tests":[{}]}]} for f in sys.argv[2:]]},open(sys.argv[1],"w"))' \
      "$PLAYWRIGHT_JSON_OUTPUT_NAME" ${STUB_REPORT_FILES-${STUB_FILES-a.spec.ts b/c.spec.ts d.test.ts e.spec.tsx f.spec.mjs}} ;;
  "pnpm -C app exec playwright test"*--reporter=blob*)
    mkdir -p "$PLAYWRIGHT_BLOB_OUTPUT_DIR" && : >"$PLAYWRIGHT_BLOB_OUTPUT_DIR/report.zip" ;;
  "pnpm -C app exec playwright test"*)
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
    bash tools/gates/run.sh --level "${TEST_LEVEL:-merge}" --only "$only" --paths "${TEST_PATHS:-$PATHS_BOTH}" 2>&1) || true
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
# Round 1 SHOULD 7: a deleted test file still runs the scan-selection self-test; round 2 (d): so
# do a stylesheet and a file under app/src-tauri.
for p in app/src/design/gone.test.ts app/src/design/tokens.css app/src-tauri/src/protocols/plugin_sdk.js; do
  out=$(TEST_PATHS="$p" gate app G0)
  says "G0 scan-selection self-test for $p" "scans" "$out"
done

out=$(gate rust-test G1,G4)
says "rust-test G1" "G1 PASS — rust 9000" "$out"; says "rust-test G4" "G4 PASS" "$out"
must "rust-test" "cargo nextest run --workspace"; must "rust-test" "cargo nextest list"
# GATE-LEAN: only quick level narrows nextest to --tests; merge level also links the real app.
mustnt "rust-test" "--tests"; must "rust-test" "cargo build --workspace --bin jade-app --examples"
mustnt "rust-test" "exec vitest"; mustnt "rust-test" "playwright"; mustnt "rust-test" "cargo deny"; mustnt "rust-test" "gitleaks"

# An app-only change (R2.1): CI's merge gate runs only the crate whose tests read the app sources
# (the CSP scan), not the workspace; the quick gate runs no Rust at all.
out=$(TEST_PATHS="app/src/main.tsx" gate rust-test G1)
must "app-only merge" "cargo nextest run -p jade-app"; mustnt "app-only merge" "cargo nextest run --workspace"
# The -p run's smaller count is not compared with the workspace baseline (only --workspace runs
# write RUST_TESTS), so it neither fails the count check nor lands in counts.env.
says "app-only merge" "G1 PASS — rust 12" "$out"
must "app-only merge" "cargo build -p jade-app --bin jade-app --examples"
! grep -q '^RUST_TESTS=' "$SCRATCH/logs/counts.env" || { echo "FAIL: a -p run wrote RUST_TESTS" >&2; exit 1; }
out=$(TEST_PATHS="app/src/main.tsx" TEST_LEVEL=quick gate rust-test G1 GATES_NO_REUSE=1)
mustnt "app-only quick" "cargo nextest"
says "app-only quick, scans off" "scans: skipped (GATES_SCANS unset)" "$out"

# Whole-tree Rust scans at quick level (TEST-OPT-1ab-FOLLOW 1): only with GATES_SCANS=all, as one
# filtered jade-app run that must run both csp.rs scans, or inside a nextest run that has jade-app.
out=$(TEST_PATHS="app/src/main.tsx" TEST_LEVEL=quick gate rust-test G1 GATES_NO_REUSE=1 GATES_SCANS=all)
must "scans on" "cargo nextest run -p jade-app --tests --no-tests=fail --no-fail-fast -E test(frontend_source_makes_no_outbound_requests) | test(only_tests_use_fixture_folders)"
says "scans on" "G1 PASS — scans 2" "$out"
out=$(TEST_PATHS="docs/x.md" TEST_LEVEL=quick gate rust-test G1 GATES_NO_REUSE=1 GATES_SCANS=all)
says "scans on, docs-only change" "G1 PASS — scans 2" "$out"
out=$(TEST_PATHS="docs/x.md" TEST_LEVEL=quick gate rust-test G1 GATES_NO_REUSE=1)
says "scans off, docs-only change" "G1 SKIP (no Rust or app paths changed; scans: skipped (GATES_SCANS unset))" "$out"
out=$(TEST_PATHS="crates/core/src/lib.rs" TEST_LEVEL=quick gate rust-test G1 GATES_NO_REUSE=1 GATES_SCANS=all)
says "scans inside a workspace run" "(scans: in the nextest run)" "$out"; mustnt "scans inside a workspace run" " -E "
# Round 1 SHOULD 8: the scans ran inside nextest even without GATES_SCANS; no "skipped" then.
out=$(TEST_PATHS="crates/core/src/lib.rs" TEST_LEVEL=quick gate rust-test G1 GATES_NO_REUSE=1)
says "scans inside a workspace run, unset" "(scans: in the nextest run)" "$out"
# GATE-LEAN: the quick gate's nextest command, word for word check-fast's (they share a stamp).
quick=$(grep "^cargo nextest run" "$STUB_LOG")
[[ "$quick" == "cargo nextest run "*" --tests --no-tests=pass --no-fail-fast" ]] || { echo "FAIL: quick nextest: $quick" >&2; exit 1; }
mustnt "quick level" "cargo build"
# shellcheck disable=SC2016 # the literal text of check-fast.sh
grep -qF 'cargo nextest run $pkgs --tests --no-tests=pass --no-fail-fast' "$ROOT/tools/check-fast.sh" \
  || { echo "FAIL: check-fast's nextest command is not the quick gate's" >&2; exit 1; }
out=$(TEST_PATHS="app/src/main.tsx" TEST_LEVEL=quick gate rust-test G1 GATES_NO_REUSE=1 GATES_SCANS=all STUB_SCAN_N=1)
says "a scan renamed away" "G1 FAIL — whole-tree scans: expected the 2 csp.rs scans, 1 ran" "$out"
out=$(TEST_PATHS="app/src/main.tsx" TEST_LEVEL=quick gate rust-test G1 GATES_NO_REUSE=1 GATES_SCANS=yes)
says "GATES_SCANS typo" "G1 FAIL — GATES_SCANS must be 'all' or unset" "$out"

# An input-only merge (TEST-OPT-1ab-FOLLOW 3): G1 runs only the crates that read the changed
# files, and G4/G5 check their tagged tests in that run instead of listing and running the whole
# workspace (which would build every crate's tests for a UI change).
out=$(TEST_PATHS="app/src/main.tsx" gate rust-test G1,G4,G5)
says "input-only G4" "G4 PASS" "$out"; says "input-only G5" "G5 PASS" "$out"
mustnt "input-only G4/G5" "cargo nextest run --workspace"; mustnt "input-only G4/G5" "cargo nextest list --workspace"
must "input-only G4/G5" "cargo nextest list -p jade-app"
says "input-only G4" "security tests (G1's -p run)" "$out"
says "input-only G5" "bindings (G1's -p run)" "$out"; says "input-only G5" "(G1's -p run)" "$out"
mustnt "input-only G5" "nextest run -p jade-app -E test(bindings_are_up_to_date)"
# Round 1 SHOULD 3: in a -p run that holds none of them (jade-app; they live in jade-core), zero
# OpChanges tests is fine only while the sources still define some; SHOULD 4: a failed list fails.
out=$(TEST_PATHS="app/src/main.tsx" gate rust-test G1,G4,G5 STUB_LIST_EMPTY=op_changes_invariant)
says "-p run without OpChanges tests" "G5 PASS" "$out"; says "-p run without OpChanges tests" "opchanges 0" "$out"
out=$(TEST_PATHS="app/src/main.tsx" gate rust-test G1,G4,G5 STUB_LIST_FAIL=1)
says "list fails, G4" "G4 FAIL — cargo nextest list" "$out"; says "list fails, G5" "G5 FAIL" "$out"
out=$(gate rust-test G1,G4 STUB_LIST_FAIL=1)
says "list fails, whole workspace" "G4 FAIL — cargo nextest list" "$out"

# A file under app/src-tauri that a Vitest test reads (plugins/sdk-top-level.test.ts reads
# plugin_sdk.js) runs Vitest; a Rust file no test reads does not (round 1 MUST 2).
out=$(TEST_PATHS="app/src-tauri/src/protocols/plugin_sdk.js" gate app G1)
says "src-tauri Vitest input" "G1 PASS — vitest 9000" "$out"; must "src-tauri Vitest input" "exec vitest run"
out=$(TEST_PATHS="app/src-tauri/src/lib.rs" gate app G1)
mustnt "src-tauri Rust file" "exec vitest"

out=$(gate app G1)
says "app G1" "G1 PASS — vitest 9000" "$out"
must "app" "exec vitest run"; mustnt "app" "cargo nextest"; mustnt "app" "playwright"

out=$(gate e2e G1 GATES_PW_SHARD=2/3)
says "e2e G1" "e2e shard 2/3" "$out"
must "e2e" "playwright test --list --reporter=json"
must "e2e" "playwright test --test-list $SCRATCH/logs/shard-files.txt --reporter=blob"; mustnt "e2e" "exec vitest"; mustnt "e2e" "cargo nextest"
[ -f "$SCRATCH/logs/blob/shard-2-of-3-1.zip" ] || { echo "FAIL: shard blob not renamed: $(ls "$SCRATCH/logs/blob")" >&2; exit 1; }
# The shards' file lists cover every file Playwright lists exactly once, whatever its name pattern
# (tools/ci/e2e-shards.py; master review R1.1: *.test.ts, *.spec.tsx, .mjs too).
listed="a.spec.ts b/c.spec.ts d.test.ts e.spec.tsx f.spec.mjs"
shards=$(for i in 1 2 3; do python3 -I "$ROOT/tools/ci/e2e-shards.py" --list "$SCRATCH/logs/playwright-list.json" "$i" 3; done | sort)
[ "$(tr ' ' '\n' <<<"$listed" | sort)" = "$shards" ] || { echo "FAIL: shard lists differ from playwright --list:" >&2; echo "$shards" >&2; exit 1; }
# Fewer files than shards: the empty shard runs nothing and leaves a marker, not a blob.
out=$(gate e2e G1 GATES_PW_SHARD=3/3 STUB_FILES="a.spec.ts b.spec.ts")
says "empty shard" "G1 PASS" "$out"; mustnt "empty shard" "--reporter=blob"
[ -f "$SCRATCH/logs/blob/shard-3-of-3.empty" ] || { echo "FAIL: empty shard left no marker: $(ls "$SCRATCH/logs/blob")" >&2; exit 1; }
# All or nothing: when the split fails (here: no files listed) the shard fails; no --shard fallback.
out=$(gate e2e G1 GATES_PW_SHARD=1/3 STUB_FILES="")
says "split fails" "G1 FAIL" "$out"; mustnt "split fails" "--shard="; mustnt "split fails" "--reporter=blob"
out=$(gate e2e G1 GATES_PW_SHARD=two)
says "bad shard spec" "G1 FAIL" "$out"

mkdir -p "$SCRATCH/blobs" && : >"$SCRATCH/blobs/a.zip" && : >"$SCRATCH/blobs/b.zip"
out=$(gate e2e-report G1 GATES_PW_BLOBS="$SCRATCH/blobs" GATES_PW_SHARDS=3)
says "a missing shard" "expected 3 shard reports" "$out"
: >"$SCRATCH/blobs/shard-3-of-3.empty"
out=$(gate e2e-report G1 GATES_PW_BLOBS="$SCRATCH/blobs" GATES_PW_SHARDS=3)
says "an empty shard counts as reported" "G1 PASS" "$out"
[ ! -e "$SCRATCH/blobs/shard-3-of-3.empty" ] || { echo "FAIL: the empty-shard marker went into the merge" >&2; exit 1; }
: >"$SCRATCH/blobs/c.zip"
out=$(gate e2e-report G1 GATES_PW_BLOBS="$SCRATCH/blobs" GATES_PW_SHARDS=3)
says "e2e-report G1" "G1 PASS — e2e 9000 (3 shards merged)" "$out"
must "e2e-report" "playwright merge-reports --reporter=json"; must "e2e-report" "playwright test --list"
mustnt "e2e-report" "--reporter=blob"
grep -qx "playwright=1" "$SCRATCH/logs/g1-run.env" || { echo "FAIL: e2e-report did not record playwright=1 for G6" >&2; exit 1; }
out=$(gate e2e-report G1 GATES_PW_BLOBS="$SCRATCH/blobs" GATES_PW_SHARDS=3 STUB_REPORT_FILES="a.spec.ts b/c.spec.ts d.test.ts e.spec.tsx")
says "a listed file no shard ran" "not run: f.spec.mjs" "$out"; says "a listed file no shard ran" "G1 FAIL" "$out"
out=$(gate e2e-report G1 GATES_PW_BLOBS="$SCRATCH/nowhere")
says "no blob directory" "G1 FAIL" "$out"

# An unknown lane is an error, not a silent pass.
out=$(gate rust-tests G0,G1)
says "unknown lane" "GATES_LANE='rust-tests' is not one of" "$out"
says "unknown lane" "G0 FAIL" "$out"; says "unknown lane" "G1 FAIL" "$out"

out=$(gate policy G4)
says "policy G4" "G4 PASS" "$out"
must "policy" "cargo deny check"; must "policy" "pnpm -C app audit"; must "policy" "gitleaks git"; mustnt "policy" "cargo nextest"

# No lane: everything, the Playwright run as one JSON report (local runs, the master's merge gate).
out=$(gate all G0,G1)
says "all G1" "rust 9000 vitest 9000 e2e 9000" "$out"
must "all" "cargo clippy"; must "all" "pnpm -C app lint"; must "all" "playwright test --reporter=json"; mustnt "all" "--reporter=blob"
# Round 2 (a): "the OpChanges tests still exist" needs a test function, not the name in a comment.
mkdir -p "$SCRATCH/src-only"
printf '//! `op_changes_invariant_*` tests feed gate G5.\n' >"$SCRATCH/src-only/doc.rs"
defines() { (cd "$ROOT" && GATE_LOGDIR="$SCRATCH/logs" bash -c 'source tools/gates/lib.sh; if defines_rust_fn "$1" "$2"; then echo yes; else echo no; fi' _ "$@"); }
[ "$(defines op_changes_invariant "$SCRATCH/src-only")" = no ] || { echo "FAIL: a doc comment counted as a test" >&2; exit 1; }
printf '#[test]\nfn op_changes_invariant_deck_ops() {}\n' >"$SCRATCH/src-only/tests.rs"
[ "$(defines op_changes_invariant "$SCRATCH/src-only")" = yes ] || { echo "FAIL: a test function was not found" >&2; exit 1; }
echo "lanes self-test: ok"
