#!/usr/bin/env bash
# Self-test for lib.sh nextest_junit (GATE-JUNIT-TARGETDIR): G1 must find nextest's JUnit report
# where nextest writes it. nextest keeps it under its store dir (.config/nextest.toml [store] dir),
# which is relative to the workspace root and does not follow cargo's target dir; an agent
# worktree (tools/agent-target.sh) or CARGO_TARGET_DIR moves only the target dir.
# Uses a throwaway one-test crate with the repo's nextest config; touches nothing else. Without
# cargo-nextest (the CI lint lane) only the path check runs.
# Run: bash tools/gates/tests/nextest_junit.sh
set -euo pipefail
unset CARGO_TARGET_DIR GATE_NEXTEST_STORE

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE" && git rev-parse --show-toplevel)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

WS="$SCRATCH/ws"
mkdir -p "$WS/src" "$WS/.config" "$WS/.cargo"
git init -q "$WS"
# The repo's nextest config without its per-test overrides (their filters name the repo's crates,
# which this crate isn't, and nextest refuses a filter that matches no package).
awk '/^\[/ { skip = ($0 == "[[profile.default.overrides]]") } !skip' \
  "$REPO/.config/nextest.toml" >"$WS/.config/nextest.toml"
printf '[package]\nname = "junit-probe"\nversion = "0.1.0"\nedition = "2021"\n\n[workspace]\n' >"$WS/Cargo.toml"
printf '#[test]\nfn probe() {}\n' >"$WS/src/lib.rs"
# What an agent worktree looks like after tools/agent-target.sh: the target dir is elsewhere.
printf '[build]\ntarget-dir = "%s"\n' "$SCRATCH/agent-slot" >"$WS/.cargo/config.toml"

junit() { (cd "$WS" && GATE_LOGDIR="$SCRATCH/logs" source "$HERE/../lib.sh" && nextest_junit); }

# 1. Against a real nextest run: the report is where G1 looks, for both ways of moving the target.
want="$WS/target/nextest/default/junit.xml"
if cargo nextest --version >/dev/null 2>&1; then
  run() { (cd "$WS" && env "$@" cargo nextest run --no-tests=fail >"$SCRATCH/run.log" 2>&1) || { cat "$SCRATCH/run.log" >&2; fail "nextest run ($*)"; }; }
  rm -rf "$WS/target"; run JUNIT_PROBE=agent-slot
  [ -f "$(junit)" ] || fail "agent target dir: no report at $(junit); nextest wrote: $(find "$SCRATCH" -name junit.xml)"
  rm -rf "$WS/target"; run CARGO_TARGET_DIR="$SCRATCH/env-target"
  [ -f "$(CARGO_TARGET_DIR="$SCRATCH/env-target" junit)" ] \
    || fail "CARGO_TARGET_DIR: no report at $(CARGO_TARGET_DIR="$SCRATCH/env-target" junit); nextest wrote: $(find "$SCRATCH" -name junit.xml)"
  real="real nextest run + path"
else
  real="path only: cargo-nextest not installed, real run skipped"
fi

# 2. Also without nextest (the CI lint lane): the report path is under the workspace's store
# dir, whatever the target dir is.
[ "$(junit)" = "$want" ] || fail "agent target dir: G1 looks for $(junit), nextest writes $want"
got=$(CARGO_TARGET_DIR="$SCRATCH/env-target" junit)
[ "$got" = "$want" ] || fail "CARGO_TARGET_DIR: G1 looks for $got, nextest writes $want"
echo "nextest_junit: all checks passed ($real)"
