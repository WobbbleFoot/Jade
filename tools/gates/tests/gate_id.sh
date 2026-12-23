#!/usr/bin/env bash
# Self-test for lib.sh's GATE_ID default (DISK-GUARD-2): a gate script run on its own (bash
# tools/gates/g08-brand-legal.sh) used to stop at "GATE_ID: unbound variable" in pass/skip/fail.
# Its id now comes from the file name (g08-* → G8, gnn-* → GN); run.sh's GATE_ID still wins.
# Also: lib.sh refuses to run while JADE_WRITE_BINDINGS is set (GATE-LEAN), so no gate can rewrite
# bindings.ts instead of finding it stale.
# Run: bash tools/gates/tests/gate_id.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
export GATE_LOGDIR="$SCRATCH/logs"
fail() { echo "FAIL: $*" >&2; exit 1; }
stub() { printf 'source "%s/../lib.sh"\n%s\n' "$HERE" "$2" >"$SCRATCH/$1"; }
got() { (cd "$HERE" && env -u GATE_ID "$@" 2>&1) || true; }

stub g05-contracts.sh 'pass ok'
[ "$(got bash "$SCRATCH/g05-contracts.sh")" = "G5 PASS — ok" ] || fail "g05 alone: $(got bash "$SCRATCH/g05-contracts.sh")"
stub g08-brand-legal.sh 'fail bad'
[ "$(got bash "$SCRATCH/g08-brand-legal.sh")" = "G8 FAIL — bad" ] || fail "g08 alone: $(got bash "$SCRATCH/g08-brand-legal.sh")"
stub gnn-nightly.sh 'skip'
[ "$(got bash "$SCRATCH/gnn-nightly.sh")" = "GN SKIP (not yet available)" ] || fail "gnn alone: $(got bash "$SCRATCH/gnn-nightly.sh")"
stub helper.sh 'pass'
[ "$(got bash "$SCRATCH/helper.sh")" = "gate PASS" ] || fail "other name: $(got bash "$SCRATCH/helper.sh")"
[ "$(got GATE_ID=G1 bash "$SCRATCH/g05-contracts.sh")" = "G1 PASS — ok" ] || fail "run.sh's GATE_ID did not win"

out=$(got JADE_WRITE_BINDINGS=1 bash "$SCRATCH/g05-contracts.sh")
[[ "$out" == *"JADE_WRITE_BINDINGS is set"* && "$out" != *PASS* ]] || fail "a gate ran with JADE_WRITE_BINDINGS set: $out"

echo "gate_id: OK"
