#!/usr/bin/env bash
# G2 Parity: replay Anki parity fixtures (enabled once P05.06b merges); RULE tests run in G1.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
step_merged P05.06b || skip "not yet available — parity replay lands in P05.06b"
core_changed || [ "$LEVEL" = checkpoint ] || skip "no core paths changed"
run_logged g2-parity just parity || fail "parity fixtures mismatch (see target/gates/g2-parity.log)"
pass "parity fixtures replayed"
