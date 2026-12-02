#!/usr/bin/env bash
# G1 Tests: nextest, Vitest, Playwright (merge+). Test counts may not drop vs metrics.json and no
# new #[ignore] / .skip / .only beyond the recorded baseline (master approves increases).
# CI-SPEED (owner, 2026-11-29): G1 records what it ran ($LOGDIR/g1-run.env) and keeps nextest's
# JUnit report, so G2–G6 check their tests there instead of running them again. At quick level
# with --paths it runs only the touched crates' tests and `vitest related` (as `just check-fast`).
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
COUNTS="$LOGDIR/counts.env"; : >"$COUNTS"
RAN="$LOGDIR/g1-run.env"; echo "RUN_ID=$RUN_ID" >"$RAN"
summary=()
full=false; [ "$LEVEL" != quick ] && full=true
# Merge level is path-filtered too (owner, 2026-11-28): a Rust-only merge doesn't run Vitest/Playwright and an
# app-only merge doesn't run nextest. Checkpoint level (and an unfiltered run: empty PATHS) still runs everything.
every=false; [ "$LEVEL" = checkpoint ] && every=true
touched=false; [ "$LEVEL" = quick ] && [ -n "$PATHS" ] && touched=true

if $every || rust_changed; then
  # Quick level with --paths: the touched crates and every crate that depends on them (TEST-OPT D).
  pkgs="--workspace"; $touched && pkgs="$(touched_packages)"
  # TEST-OPT C: at quick level, a nextest pass on this exact tree, toolchain and environment (from
  # check-fast or an earlier quick gate) is reused; merge and checkpoint level always run.
  # shellcheck disable=SC2086
  if stamp_begin nextest $pkgs; then
    summary+=("rust ${STAMP_NOTE:+$STAMP_NOTE }(reused)")
  else
    # The parity replay writes its per-kind summary while running; G2 reads this run's copy.
    rm -rf "$ROOT/target/parity/summary"
    # shellcheck disable=SC2086
    run_logged g1-nextest cargo nextest run $pkgs --no-tests=pass --no-fail-fast || fail "cargo nextest"
    rust=$(sed 's/\x1b\[[0-9;]*m//g' "$LOGDIR/g1-nextest.log" | grep -oE '[0-9]+ tests? run' | tail -1 | grep -oE '^[0-9]+' || echo 0)
    echo "RUST_TESTS=$rust" >>"$COUNTS"; summary+=("rust $rust")
    stamp_pass "$rust"
    if [ "$pkgs" = "--workspace" ]; then
      cp "$(cargo_target_dir)/nextest/default/junit.xml" "$LOGDIR/nextest-junit.xml" \
        || fail "nextest JUnit report missing (.config/nextest.toml [profile.default.junit])"
      echo "nextest=1" >>"$RAN"
    fi
  fi
fi
if $every || app_changed; then
  vitest_args=(run)
  if $touched; then
    # Touched sources only, unless a config or manifest changed (then everything); none (e.g. only
    # e2e specs) runs nothing here. Shared with check-fast (lib.sh vitest_selection).
    vitest_selection
    vitest_args=("${VITEST_ARGS[@]}")
  fi
  if [ ${#vitest_args[@]} -gt 0 ]; then
    if stamp_begin vitest "${vitest_args[@]}"; then
      summary+=("vitest ${STAMP_NOTE:+$STAMP_NOTE }(reused)")
    else
      run_logged g1-vitest pnpm -C app exec vitest "${vitest_args[@]}" --reporter=json --outputFile="$LOGDIR/vitest.json" || fail "vitest"
      vitest=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["numTotalTests"])' "$LOGDIR/vitest.json")
      echo "VITEST_TESTS=$vitest" >>"$COUNTS"; summary+=("vitest $vitest")
      stamp_pass "$vitest"
    fi
  fi
fi
if $full && { $every || app_changed; }; then
  PW_PORT=$(python3 -I -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
  export PW_PORT
  PLAYWRIGHT_JSON_OUTPUT_NAME="$LOGDIR/playwright.json" run_logged g1-playwright pnpm -C app exec playwright test --reporter=json $(pw_workers) || fail "playwright"
  e2e=$(python3 -I -c 'import json,sys;s=json.load(open(sys.argv[1]))["stats"];print(s["expected"]+s["unexpected"]+s["flaky"])' "$LOGDIR/playwright.json")
  echo "E2E_TESTS=$e2e" >>"$COUNTS"; summary+=("e2e $e2e")
  echo "playwright=1" >>"$RAN"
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
