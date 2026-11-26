#!/usr/bin/env bash
# G1 Tests: nextest, Vitest, Playwright (merge+). Test counts may not drop vs metrics.json and no
# new #[ignore] / .skip / .only beyond the recorded baseline (master approves increases).
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
COUNTS="$LOGDIR/counts.env"; : >"$COUNTS"
summary=()
full=false; [ "$LEVEL" != quick ] && full=true
# Merge level is path-filtered too (owner, 2026-11-28): a Rust-only merge doesn't run Vitest/Playwright and an
# app-only merge doesn't run nextest. Checkpoint level (and an unfiltered run: empty PATHS) still runs everything.
every=false; [ "$LEVEL" = checkpoint ] && every=true

if $every || rust_changed; then
  run_logged g1-nextest cargo nextest run --workspace --no-tests=pass --no-fail-fast || fail "cargo nextest"
  rust=$(sed 's/\x1b\[[0-9;]*m//g' "$LOGDIR/g1-nextest.log" | grep -oE '[0-9]+ tests? run' | tail -1 | grep -oE '^[0-9]+' || echo 0)
  echo "RUST_TESTS=$rust" >>"$COUNTS"; summary+=("rust $rust")
fi
if $every || app_changed; then
  run_logged g1-vitest pnpm -C app exec vitest run --reporter=json --outputFile="$LOGDIR/vitest.json" || fail "vitest"
  vitest=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["numTotalTests"])' "$LOGDIR/vitest.json")
  echo "VITEST_TESTS=$vitest" >>"$COUNTS"; summary+=("vitest $vitest")
fi
if $full && { $every || app_changed; }; then
  PW_PORT=$(python3 -I -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
  export PW_PORT
  PLAYWRIGHT_JSON_OUTPUT_NAME="$LOGDIR/playwright.json" run_logged g1-playwright pnpm -C app exec playwright test --reporter=json $(pw_workers) || fail "playwright"
  e2e=$(python3 -I -c 'import json,sys;s=json.load(open(sys.argv[1]))["stats"];print(s["expected"]+s["unexpected"]+s["flaky"])' "$LOGDIR/playwright.json")
  echo "E2E_TESTS=$e2e" >>"$COUNTS"; summary+=("e2e $e2e")

fi
if $full; then
  # Non-regression of test counts (merge+; only for suites that ran this time).
  for pair in "RUST_TESTS:tests.rust" "VITEST_TESTS:tests.vitest" "E2E_TESTS:tests.e2e"; do
    var=${pair%%:*}; key=${pair#*:}
    now=$(grep "^$var=" "$COUNTS" | cut -d= -f2 || true); base=$(metric "$key")
    if [ -n "$base" ] && [ -n "$now" ] && [ "$now" -lt "$base" ]; then fail "$key dropped: $now < baseline $base"; fi
  done
fi

# Skipped/ignored/focused tests may not grow.
ign=$( (grep -rE '#\[ignore' crates app/src-tauri --include='*.rs' 2>/dev/null || true) | wc -l)
skp=$( (grep -rE '\b(it|test|describe)\.(skip|only|todo)\(' app/src app/e2e --include='*.ts' --include='*.tsx' 2>/dev/null || true) | wc -l)
echo "IGNORED_RUST=$ign" >>"$COUNTS"; echo "SKIPPED_TS=$skp" >>"$COUNTS"
bi=$(metric ignored.rust); bs=$(metric ignored.ts)
[ -n "$bi" ] && [ "$ign" -gt "$bi" ] && fail "new #[ignore] tests ($ign > baseline $bi) — needs a master-approved reason"
[ -n "$bs" ] && [ "$skp" -gt "$bs" ] && fail "new .skip/.only/.todo tests ($skp > baseline $bs) — needs a master-approved reason"

[ ${#summary[@]} -eq 0 ] && skip "no Rust or app paths changed"
pass "${summary[*]}"
