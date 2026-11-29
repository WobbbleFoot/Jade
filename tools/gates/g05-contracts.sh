#!/usr/bin/env bash
# G5 Contracts: bindings regenerate without diff; public API snapshot unchanged unless an
# approved CCR is referenced (--ccr); OpChanges invariants (after P01.10).
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
notes=()
if g1_ran nextest; then
  # Replaces the old CI "bindings drift" job: the test compares a fresh export with the file.
  out=$(junit_passed 'test(bindings_are_up_to_date)') || { echo "$out"; fail "bindings.ts is stale — master runs \`just bindings\`"; }
  notes+=("bindings (G1's run)")
else
  run_logged g5-bindings cargo nextest run -p athena-app -E 'test(bindings_are_up_to_date)' || fail "bindings.ts is stale — master runs \`just bindings\`"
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
  n=$(cargo nextest list --workspace -E 'test(/op_changes_invariant/)' --message-format oneline 2>/dev/null | grep -c . || true)
  [ "$n" -eq 0 ] && fail "P01.10 merged but no op_changes_invariant tests exist"
  if g1_ran nextest; then
    out=$(junit_passed 'test(/op_changes_invariant/)') || { echo "$out"; fail "OpChanges invariants (in G1's run)"; }
  else
    run_logged g5-opchanges cargo nextest run --workspace -E 'test(/op_changes_invariant/)' || fail "OpChanges invariants"
  fi
  notes+=("opchanges $n")
fi
pass "${notes[*]}"
