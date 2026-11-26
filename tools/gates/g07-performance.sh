#!/usr/bin/env bash
# G7 Performance: app bundle size within +20% of baseline; Criterion benches vs baseline once
# crates/core/benches exists (fail at >20% regression); budgets from ARCHITECTURE §7.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
notes=()
if app_changed || [ "$LEVEL" = checkpoint ]; then
  run_logged g7-build pnpm -C app exec vite build --outDir "$LOGDIR/dist" --emptyOutDir || fail "vite build"
  bytes=$(find "$LOGDIR/dist" -type f \( -name '*.js' -o -name '*.css' \) -printf '%s\n' | awk '{s+=$1} END {print s+0}')
  echo "BUNDLE_BYTES=$bytes" >"$LOGDIR/bundle.env"
  base=$(metric bundle.bytes)
  if [ -n "$base" ] && [ "$base" -gt 0 ] && [ "$bytes" -gt $(( base * 120 / 100 )) ]; then
    fail "bundle ${bytes}B > baseline ${base}B +20%"
  fi
  notes+=("bundle ${bytes}B (baseline ${base:-none})")
fi
if [ -d crates/core/benches ] && ls crates/core/benches/*.rs >/dev/null 2>&1; then
  if paths_match '^crates/core/src/(scheduler|search|browser|storage|stats)/' '^crates/core/benches/' || [ "$LEVEL" = checkpoint ]; then
    run_logged g7-bench cargo bench -p athena-core $(for b in crates/core/benches/*.rs; do printf -- "--bench %s " "$(basename "$b" .rs)"; done) -- --baseline main --noplot || fail "benches (no baseline? master: cargo bench -p athena-core --bench <name> -- --save-baseline main)"
    grep -q 'Performance has regressed' "$LOGDIR/g7-bench.log" && fail "benchmark regression (see target/gates/g7-bench.log)"
    notes+=("benches")
  fi
else
  notes+=("benches SKIP(P05.05/P15.01)")
fi
[ ${#notes[@]} -eq 1 ] && [[ "${notes[0]}" == "benches SKIP"* ]] && skip "no perf-relevant paths changed; benches not yet available"
pass "${notes[*]}"
