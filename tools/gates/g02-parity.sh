#!/usr/bin/env bash
# G2 Parity: replay every Anki parity fixture through athena-core (P05.06b); RULE tests run in G1.
# Never skips silently: every fixture kind is reported as REPLAYED, PENDING <step> (feature not
# on main yet) or MISMATCH noted in OPEN_QUESTIONS. Fails on an unnoted mismatch, a failing
# replay or a missing summary line.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
core_changed || [ "$LEVEL" = checkpoint ] || skip "no core paths changed"
SUMMARY="$ROOT/target/parity/summary"
rm -rf "$SUMMARY"
replay_ok=1
run_logged g2-parity just parity || replay_ok=0
missing=()
for fixture in crates/testkit/fixtures/parity/*.json; do
  kind="$(basename "$fixture" .json)"
  if [ -f "$SUMMARY/$kind.txt" ]; then
    echo "  $(cat "$SUMMARY/$kind.txt")"
  else
    echo "  $kind NO SUMMARY"
    missing+=("$kind")
  fi
done
[ "${#missing[@]}" -eq 0 ] || fail "no parity summary for: ${missing[*]} (see target/gates/g2-parity.log)"
if grep -h "MISMATCH" "$SUMMARY"/*.txt | grep -qv "noted in OPEN_QUESTIONS"; then
  fail "unnoted parity mismatch (see target/gates/g2-parity.log)"
fi
[ "$replay_ok" -eq 1 ] || fail "parity fixtures mismatch (see target/gates/g2-parity.log)"
replayed=$(grep -l " REPLAYED " "$SUMMARY"/*.txt | wc -l)
pending=$(grep -l " PENDING " "$SUMMARY"/*.txt | wc -l || true)
pass "parity: $replayed kinds replayed, $pending pending"
