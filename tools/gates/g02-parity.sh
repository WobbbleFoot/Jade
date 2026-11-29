#!/usr/bin/env bash
# G2 Parity: replay every Anki parity fixture through athena-core (P05.06b); RULE tests run in G1.
# Never skips silently: every fixture kind is reported as REPLAYED, PENDING <step> (feature not
# on main yet) or MISMATCH noted in OPEN_QUESTIONS. Fails on an unnoted mismatch, a failing
# replay or a missing summary line.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
core_changed || [ "$LEVEL" = checkpoint ] || skip "no core paths changed"
SUMMARY="$ROOT/target/parity/summary"
replay_ok=1
if g1_ran nextest; then
  # G1 just replayed the fixtures (the testkit `parity` binary is part of --workspace; G1 cleared
  # the summary first): check its JUnit report instead of replaying again (CI-SPEED).
  if out=$(junit_passed 'binary_id(athena-testkit::parity)'); then
    echo "  parity replay: $out tests passed in G1's run (not re-run)"
  else
    echo "$out"; replay_ok=0
  fi
else
  rm -rf "$SUMMARY"
  run_logged g2-parity just parity || replay_ok=0
fi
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
# Export parity (P08.04, PARITY-EXPORT): real `anki` must import Athena's .apkg exports. Runs only
# when the python `anki` package is importable; otherwise skipped WITH a logged reason (never
# silent). Any mismatch fails the gate.
export_note="export check SKIPPED (python anki not importable)"
if python3 -I -c 'from anki.collection import Collection' >/dev/null 2>&1; then
  EXPORT_DIR="$ROOT/target/export"
  rm -rf "$EXPORT_DIR"
  mkdir -p "$EXPORT_DIR"
  ATHENA_EXPORT_DIR="$EXPORT_DIR" run_logged g2-export-gen \
    cargo nextest run -p athena-core exports_for_the_anki_cross_check scratch_deck_exports \
    || fail "export generation failed (see target/gates/g2-export-gen.log)"
  python3 -I "$ROOT/tools/parity/check_export.py" "$EXPORT_DIR" \
    "$ROOT/crates/testkit/fixtures/parity/packages.json" >"$LOGDIR/g2-export-check.log" 2>&1 \
    || { tail -n 40 "$LOGDIR/g2-export-check.log" >&2; fail "real Anki import of Athena exports mismatched (see target/gates/g2-export-check.log)"; }
  if ! grep -q "athena-scratch-latest.apkg: OK" "$LOGDIR/g2-export-check.log" \
    || ! grep -q "athena-scratch-legacy.apkg: OK" "$LOGDIR/g2-export-check.log"; then
    fail "scratch export check did not report OK for both formats (see target/gates/g2-export-check.log)"
  fi
  export_note="export check OK (latest+legacy, scratch deck)"
elif [ -n "${GATES_REQUIRE_EXPORT_CHECK:-}" ]; then
  # CI sets this: a missing package must not quietly drop the "real Anki opens our exports" check.
  fail "export check required but python 'anki' is not importable (pip install -r tools/parity/requirements.txt)"
else
  echo "  G2 export check SKIPPED: python 'anki' package is not importable (pip install -r tools/parity/requirements.txt)"
fi
replayed=$(grep -l " REPLAYED " "$SUMMARY"/*.txt | wc -l)
pending=$(grep -l " PENDING " "$SUMMARY"/*.txt | wc -l || true)
pass "parity: $replayed kinds replayed, $pending pending; $export_note"
