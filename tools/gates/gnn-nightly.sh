#!/usr/bin/env bash
# Nightly extras (checkpoint level): cargo fuzz (10 min/target), cargo mutants on scheduler/ and
# search/ (survivors reported), full parity regeneration diff.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
notes=()
if [ -d crates/core/fuzz ] && command -v cargo-fuzz >/dev/null; then
  for t in $(cargo fuzz list --fuzz-dir crates/core/fuzz); do
    run_logged "gn-fuzz-$t" cargo +nightly fuzz run --fuzz-dir crates/core/fuzz "$t" -- -max_total_time=600 || fail "fuzz target $t crashed"
  done
  notes+=("fuzz")
fi
if command -v cargo-mutants >/dev/null && step_merged P03.05; then
  cargo mutants -p athena-core -f 'crates/core/src/scheduler/**' -f 'crates/core/src/search/**' --no-shuffle >"$LOGDIR/gn-mutants.log" 2>&1 || true
  notes+=("mutants: $(grep -cE '^MISSED' "$LOGDIR/gn-mutants.log" || echo 0) survivors")
fi
if step_merged P05.06a && [ -x tools/parity/regenerate.sh ]; then
  run_logged gn-parity-regen tools/parity/regenerate.sh --check || fail "parity regeneration differs from committed fixtures"
  notes+=("parity regen")
fi
[ ${#notes[@]} -eq 0 ] && skip "not yet available — fuzz (P15.02), mutants (P03.05+), parity regen (P05.06a)"
pass "${notes[*]}"
