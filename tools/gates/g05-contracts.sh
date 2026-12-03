#!/usr/bin/env bash
# G5 Contracts: bindings regenerate without diff; public API snapshot unchanged unless an
# approved CCR is referenced (--ccr); OpChanges invariants (after P01.10).
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
notes=()
# G1 ran a -p subset (lib.sh g1_subset; merge level: an input-only change, quick level: the
# touched crates and their dependents): check the tests in that run (TEST-OPT-1ab-FOLLOW 3).
sub=$(g1_subset) || sub=""
if g1_ran nextest || [[ " $sub " == *" jade-app "* ]]; then
  # Replaces the old CI "bindings drift" job: the test compares a fresh export with the file.
  out=$(junit_passed 'test(bindings_are_up_to_date)' "$sub") || { echo "$out"; fail "bindings.ts is stale — master runs \`just bindings\`"; }
  notes+=("bindings (G1's ${sub:+-p }run)")
else
  run_logged g5-bindings cargo nextest run -p jade-app -E 'test(bindings_are_up_to_date)' || fail "bindings.ts is stale — master runs \`just bindings\`"
  notes+=("bindings")
fi
python3 -I tools/gates/public_api.py >"$LOGDIR/public-api.txt"
if ! diff -u docs/contracts/public-api.txt "$LOGDIR/public-api.txt" >"$LOGDIR/public-api.diff"; then
  if [ -n "${GATE_CCR:-}" ]; then
    echo "Public API changed under ${GATE_CCR} (diff: $LOGDIR/public-api.diff); master updates the snapshot at merge."
    notes+=("api changed under ${GATE_CCR}")
  else
    head -n 40 "$LOGDIR/public-api.diff"
    fail "public API changed without an approved CCR (see target/gates/public-api.diff)"
  fi
else
  notes+=("api unchanged")
fi
if step_merged P01.10; then
  n=$(nextest_count "${sub:---workspace}" 'test(/op_changes_invariant/)') || fail "cargo nextest list (OpChanges invariants) failed"
  if [ "$n" -eq 0 ]; then
    # A -p run may hold none of them (they live in jade-core, a UI change runs jade-app): they
    # must still exist, which the sources show without building the workspace (round 1 SHOULD 3).
    if [ -z "$sub" ] || ! grep -rqs --include='*.rs' 'op_changes_invariant' crates app/src-tauri; then
      fail "P01.10 merged but no op_changes_invariant tests exist"
    fi
  elif [ -n "$sub" ] || g1_ran nextest; then
    out=$(junit_passed 'test(/op_changes_invariant/)' "$sub") || { echo "$out"; fail "OpChanges invariants (in G1's ${sub:+-p }run)"; }
  else
    run_logged g5-opchanges cargo nextest run --workspace -E 'test(/op_changes_invariant/)' || fail "OpChanges invariants"
  fi
  if [ -n "$sub" ]; then notes+=("opchanges $n (G1's -p run)"); else notes+=("opchanges $n"); fi
fi
pass "${notes[*]}"
