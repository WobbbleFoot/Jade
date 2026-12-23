#!/usr/bin/env bash
# G2 Parity: replay every Anki parity fixture through jade-core (P05.06b); RULE tests run in G1.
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
  if out=$(junit_passed 'binary_id(jade-testkit::parity)'); then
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
# Not `grep | grep -q`: with pipefail an early end of the second one reads as "no mismatch".
if [ -n "$(grep -h "MISMATCH" "$SUMMARY"/*.txt | grep -v "noted in OPEN_QUESTIONS")" ]; then
  fail "unnoted parity mismatch (see target/gates/g2-parity.log)"
fi
[ "$replay_ok" -eq 1 ] || fail "parity fixtures mismatch (see target/gates/g2-parity.log)"
# Export parity (P08.04, PARITY-EXPORT): real `anki` must import Jade's .apkg exports. Runs only
# when the python `anki` package is importable; otherwise skipped WITH a logged reason (never
# silent). Any mismatch fails the gate.
export_note="export check SKIPPED (python anki not importable)"
# The reference is 26.09.4 (tools/parity/requirements.txt pins it in CI). Locally the system
# python's anki can be newer, so prefer JADE_ANKI_PYTHON, then the checkout's unpacked 26.09.4
# runner (.claude/tmp/anki-26.09.4/python, master 2026-12-16), then python3 -I.
anki_py=(python3 -I)
local_runner="$(dirname "$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)")/.claude/tmp/anki-26.09.4/python"
if [ -n "${JADE_ANKI_PYTHON:-}" ]; then
  anki_py=("$JADE_ANKI_PYTHON")
elif [ -x "$local_runner" ]; then
  anki_py=("$local_runner")
fi
if "${anki_py[@]}" -c 'from anki.collection import Collection' >/dev/null 2>&1; then
  anki_version="$("${anki_py[@]}" -c 'import anki.buildinfo as b; print(b.version)' 2>/dev/null | tail -n 1)"
  echo "  G2 export check: real anki $anki_version (${anki_py[*]})"
  EXPORT_DIR="$ROOT/target/export"
  rm -rf "$EXPORT_DIR"
  mkdir -p "$EXPORT_DIR"
  JADE_EXPORT_DIR="$EXPORT_DIR" run_logged g2-export-gen \
    cargo nextest run -p jade-core exports_for_the_anki_cross_check scratch_deck_exports \
    || fail "export generation failed (see target/gates/g2-export-gen.log)"
  "${anki_py[@]}" "$ROOT/tools/parity/check_export.py" "$EXPORT_DIR" \
    "$ROOT/crates/testkit/fixtures/parity/packages.json" >"$LOGDIR/g2-export-check.log" 2>&1 \
    || { tail -n 40 "$LOGDIR/g2-export-check.log" >&2; fail "real Anki import of Jade exports mismatched (see target/gates/g2-export-check.log)"; }
  if ! grep -q "jade-scratch-latest.apkg: OK" "$LOGDIR/g2-export-check.log" \
    || ! grep -q "jade-scratch-legacy.apkg: OK" "$LOGDIR/g2-export-check.log"; then
    fail "scratch export check did not report OK for both formats (see target/gates/g2-export-check.log)"
  fi
  export_note="export check OK (latest+legacy, scratch deck; anki $anki_version)"
elif [ -n "${GATES_REQUIRE_EXPORT_CHECK:-}" ]; then
  # CI sets this: a missing package must not quietly drop the "real Anki opens our exports" check.
  fail "export check required but python 'anki' is not importable (pip install -r tools/parity/requirements.txt)"
else
  echo "  G2 export check SKIPPED: python 'anki' package is not importable (pip install -r tools/parity/requirements.txt)"
fi
replayed=$(grep -l " REPLAYED " "$SUMMARY"/*.txt | wc -l)
pending=$(grep -l " PENDING " "$SUMMARY"/*.txt | wc -l || true)
pass "parity: $replayed kinds replayed, $pending pending; $export_note"
