#!/usr/bin/env bash
# G7 Performance: app bundle size within +20% of baseline; Criterion benches vs baseline once
# crates/core/benches exists (fail at >20% regression); budgets from ARCHITECTURE §7.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
notes=()
if app_changed || [ "$LEVEL" = checkpoint ]; then
  run_logged g7-build pnpm -C app exec vite build --outDir "$LOGDIR/dist" --emptyOutDir || fail "vite build"
  read -r startup bytes < <(python3 -I tools/gates/bundle_budget.py "$LOGDIR/dist") || fail "bundle_budget.py"
  printf 'BUNDLE_BYTES=%s\nBUNDLE_STARTUP_BYTES=%s\n' "$bytes" "$startup" >"$LOGDIR/bundle.env"
  # Two budgets (SIZE-1), each +10% over its baseline (owner lock after SIZE-2, 2026-12-01; startup re-locked at 532413 B, A-G7-RELOCK 2026-12-03): startup (entry chunk + its static imports +
  # entry CSS) and total (every .js/.css file).
  # Total baseline re-measured with the real secondary windows included (owner answer A-BUNDLE-REBASE,
  # 2026-11-29; ends the temporary +12% of A-BUNDLE-TEMP). Startup baseline unchanged. A Preact merge
  # re-locks both at +10% of its new numbers.
  for pair in "total:$bytes:bundle.bytes:110" "startup:$startup:bundle.startup_bytes:110"; do
    IFS=: read -r name now key pct <<<"$pair"
    base=$(metric "$key")
    if [ -n "$base" ] && [ "$base" -gt 0 ] && [ "$now" -gt $(( base * pct / 100 )) ]; then
      fail "bundle $name ${now}B > baseline ${base}B +$(( pct - 100 ))%"
    fi
    notes+=("bundle $name ${now}B (baseline ${base:-none})")
  done
fi
if [ -d crates/core/benches ] && ls crates/core/benches/*.rs >/dev/null 2>&1; then
  load=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)
  if python3 -I -c 'import sys; sys.exit(0 if float(sys.argv[1]) > 16 else 1)' "$load" && [ "$LEVEL" != checkpoint ]; then
    # Timings vs a quiet baseline are meaningless on a loaded box (LOG 2026-11-28): defer to the next quiet checkpoint run.
    notes+=("benches SKIP(load ${load} > 16; rerun at checkpoint)")
  elif [ "$LEVEL" = checkpoint ]; then
    # Benches run only at checkpoints on a quiet machine (owner, 2026-11-28): merge-time timings were load noise.
    run_logged g7-bench cargo bench -p jade-core $(for b in crates/core/benches/*.rs; do printf -- "--bench %s " "$(basename "$b" .rs)"; done) -- --baseline main --noplot || fail "benches (no baseline? master: cargo bench -p jade-core --bench <name> -- --save-baseline main)"
    grep -q 'Performance has regressed' "$LOGDIR/g7-bench.log" && fail "benchmark regression (see target/gates/g7-bench.log)"
    notes+=("benches")
  fi
else
  notes+=("benches SKIP(P05.05/P15.01)")
fi
[ ${#notes[@]} -eq 1 ] && [[ "${notes[0]}" == "benches SKIP"* ]] && skip "benches run at checkpoint level only"
pass "${notes[*]}"
