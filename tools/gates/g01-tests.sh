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
# CI lanes (lib.sh in_lane, TEST-OPT A1): rust-test runs nextest, app runs Vitest, each e2e job one
# Playwright shard, and e2e-report merges the shards. Locally (no GATES_LANE) all of it runs.

jade_app_ran=false
if in_lane rust-test && { $every || rust_tests_changed; }; then
  # Quick level with --paths: the touched crates and every crate that depends on them (TEST-OPT D).
  # Merge level: the whole workspace, unless no Rust source changed and only files some crates'
  # tests read did (the app sources for the CSP test): then only those crates (R2.1).
  pkgs="--workspace"
  if $touched; then pkgs="$(touched_packages)"
  elif ! $every && [ -n "$PATHS" ] && ! rust_changed; then pkgs="$(input_readers)"; fi
  # TEST-OPT C: at quick level, a nextest pass on this exact tree, toolchain and environment (from
  # check-fast or an earlier quick gate) is reused; merge and checkpoint level always run.
  # --tests at quick level (GATE-LEAN): every test, but not the programs no test needs (jade-app's
  # examples, and so its rlib). Merge level builds them all and links the real app (below).
  targets=(); [ "$LEVEL" = quick ] && targets=(--tests)
  # shellcheck disable=SC2086
  nextest=(cargo nextest run $pkgs "${targets[@]}" --no-tests=pass --no-fail-fast)
  case " $pkgs " in *" --workspace "* | *" jade-app "*) jade_app_ran=true ;; esac
  if stamp_begin "${nextest[@]}"; then
    summary+=("rust ${STAMP_NOTE:+$STAMP_NOTE }(reused)")
  else
    # The parity replay writes its per-kind summary while running; G2 reads this run's copy.
    rm -rf "$ROOT/target/parity/summary"
    # shellcheck disable=SC2086
    run_logged g1-nextest "${nextest[@]}" || fail "cargo nextest"
    rust=$(sed 's/\x1b\[[0-9;]*m//g' "$LOGDIR/g1-nextest.log" | grep -oE '[0-9]+ tests? run' | tail -1 | grep -oE '^[0-9]+' || echo 0)
    summary+=("rust $rust")
    stamp_pass "$rust"
    if [ "$pkgs" = "--workspace" ]; then
      # Only a whole-workspace run is comparable with the tests.rust baseline (a -p run is a subset).
      echo "RUST_TESTS=$rust" >>"$COUNTS"
      cp "$(nextest_junit)" "$LOGDIR/nextest-junit.xml" \
        || fail "nextest JUnit report missing (.config/nextest.toml [profile.default.junit])"
      echo "nextest=1" >>"$RAN"
    else
      # A subset: G4 and G5 check their tagged tests in it (lib.sh g1_subset; TEST-OPT-1ab-FOLLOW 3).
      cp "$(nextest_junit)" "$LOGDIR/nextest-junit-subset.xml" \
        || fail "nextest JUnit report missing (.config/nextest.toml [profile.default.junit])"
      echo "nextest_pkgs=$pkgs" >>"$RAN"
    fi
  fi
  # The real app must build and link (its [[bin]] has test = false, so nextest never builds it).
  # --examples keeps the dev-dependencies' features on: the link is then the only new unit.
  if $full && $jade_app_ran; then
    # shellcheck disable=SC2086
    run_logged g1-app-link cargo build $pkgs --bin jade-app --examples || fail "the real app does not build and link"
  fi
fi
# Whole-tree Rust scans (TEST-OPT-1ab-FOLLOW 1; LOG 2026-12-03 DECISION TEST-OPT-1ab-FOLLOW): jade-app's CSP
# tests read all of app/src, so any change can break them, but building jade-app's tests is heavy.
# At quick level they run only with GATES_SCANS=all (the master's integration gate), and a skip
# says so on the result line. Merge and checkpoint level run them inside nextest whenever app
# sources change (rdeps.py EXTERNAL_INPUTS). Self-test: tools/gates/tests/lanes.sh.
scan_note=""
if [ "$LEVEL" = quick ] && in_lane rust-test; then
  case "${GATES_SCANS:-}" in
    "" | all) ;;
    *) fail "GATES_SCANS must be 'all' or unset, got '$GATES_SCANS'" ;;
  esac
  if $jade_app_ran; then
    # Checked first: the scans ran inside nextest, with or without GATES_SCANS (round 1 SHOULD 8).
    scan_note="scans: in the nextest run"
  elif [ -z "${GATES_SCANS:-}" ]; then
    scan_note="scans: skipped (GATES_SCANS unset)"
  else
        scans=(cargo nextest run -p jade-app --tests --no-tests=fail --no-fail-fast
          -E 'test(frontend_source_makes_no_outbound_requests) | test(only_tests_use_fixture_folders)')
        run_logged g1-scans "${scans[@]}" || fail "whole-tree scans (app/src-tauri/src/protocols/csp.rs)"
        n=$(sed 's/\x1b\[[0-9;]*m//g' "$LOGDIR/g1-scans.log" | grep -oE '[0-9]+ tests? run' | tail -1 | grep -oE '^[0-9]+' || echo 0)
        [ "$n" -ge 2 ] || fail "whole-tree scans: expected the 2 csp.rs scans, $n ran (renamed?)"
        scan_note="scans $n"
  fi
fi
# app_tests_changed: an app change, or a file under app/src-tauri a Vitest test reads (round 1 MUST 2).
if in_lane app && { $every || app_tests_changed; }; then
  vitest_args=(run)
  if $touched; then
    # Touched sources only, unless a config or manifest changed (then everything); none (e.g. only
    # e2e specs) runs nothing here. Shared with check-fast (lib.sh vitest_selection).
    vitest_selection
    vitest_args=("${VITEST_ARGS[@]}")
  fi
  if [ ${#vitest_args[@]} -gt 0 ]; then
    # The same command as check-fast's (its stamp key): text output plus the JSON report.
    vitest=(pnpm -C app exec vitest "${vitest_args[@]}" --reporter=default --reporter=json --outputFile.json="$LOGDIR/vitest.json")
    if stamp_begin "${vitest[@]}"; then
      summary+=("vitest ${STAMP_NOTE:+$STAMP_NOTE }(reused)")
    else
      # The log is too long to show whole: name every failed test, so one CI run tells all.
      run_logged g1-vitest "${vitest[@]}" || { python3 -I tools/gates/vitest_failures.py "$LOGDIR/vitest.json" >&2; fail "vitest"; }
      vitest=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["numTotalTests"])' "$LOGDIR/vitest.json")
      echo "VITEST_TESTS=$vitest" >>"$COUNTS"; summary+=("vitest $vitest")
      stamp_pass "$vitest"
    fi
  fi
fi
if $full && in_lane e2e && { $every || app_changed; }; then
  PW_PORT=$(python3 -I -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
  export PW_PORT
  if [ -n "${GATES_PW_SHARD:-}" ]; then
    # One CI shard (TEST-OPT A1): a blob report, merged and counted by the e2e-report job. The file
    # is renamed after its shard so the merge never overwrites one shard's report with another's.
    [[ "$GATES_PW_SHARD" =~ ^([0-9]+)/([0-9]+)$ ]] || fail "GATES_PW_SHARD must be i/n, got '$GATES_PW_SHARD'"
    shard_i=${BASH_REMATCH[1]} shard_n=${BASH_REMATCH[2]}
    rm -rf "$LOGDIR/blob"
    mkdir -p "$LOGDIR/blob"
    # Balanced by file (tools/ci/e2e-shards.py: measured per-file times, exact file names through
    # --test-list) over every file Playwright itself lists, whatever its name pattern. All or
    # nothing: if the split fails the shard fails (no per-shard fallback, which could run a file
    # twice or never). An empty shard is valid: it leaves a marker instead of a blob report.
    run_logged g1-playwright-list env PLAYWRIGHT_JSON_OUTPUT_NAME="$LOGDIR/playwright-list.json" \
      pnpm -C app exec playwright test --list --reporter=json || fail "playwright --list"
    python3 -I tools/ci/e2e-shards.py --list "$LOGDIR/playwright-list.json" "$shard_i" "$shard_n" >"$LOGDIR/shard-files.txt" \
      || fail "tools/ci/e2e-shards.py could not split the e2e files"
    if [ -s "$LOGDIR/shard-files.txt" ]; then
      echo "  shard $GATES_PW_SHARD: $(wc -l <"$LOGDIR/shard-files.txt") files (tools/ci/e2e-shards.py)"
      # shellcheck disable=SC2046
      pw_rc=0
      PLAYWRIGHT_BLOB_OUTPUT_DIR="$LOGDIR/blob" run_logged g1-playwright pnpm -C app exec playwright test \
        --test-list "$LOGDIR/shard-files.txt" --reporter=blob $(pw_workers) || pw_rc=$?
      # Rename first, so a failed shard's report still uploads under its own name and merges.
      k=0
      for zip in "$LOGDIR"/blob/*.zip; do
        [ -e "$zip" ] || fail "playwright shard $GATES_PW_SHARD wrote no blob report"
        k=$((k + 1)); mv "$zip" "$LOGDIR/blob/shard-$shard_i-of-$shard_n-$k.zip"
      done
      [ "$pw_rc" -eq 0 ] || fail "playwright (shard $GATES_PW_SHARD)"
    else
      echo "  shard $GATES_PW_SHARD: no files (fewer files than shards)"
      : >"$LOGDIR/blob/shard-$shard_i-of-$shard_n.empty"
    fi
    summary+=("e2e shard $GATES_PW_SHARD")
  else
    # shellcheck disable=SC2046
    PLAYWRIGHT_JSON_OUTPUT_NAME="$LOGDIR/playwright.json" run_logged g1-playwright pnpm -C app exec playwright test --reporter=json $(pw_workers) || fail "playwright"
    e2e=$(python3 -I -c 'import json,sys;s=json.load(open(sys.argv[1]))["stats"];print(s["expected"]+s["unexpected"]+s["flaky"])' "$LOGDIR/playwright.json")
    echo "E2E_TESTS=$e2e" >>"$COUNTS"; summary+=("e2e $e2e")
    echo "playwright=1" >>"$RAN"
  fi
fi
if $full && [ "${GATES_LANE:-}" = e2e-report ] && { $every || app_changed; }; then
  # CI (TEST-OPT A1): merge the shards' blob reports (GATES_PW_BLOBS) into the one JSON report the
  # count check below, G6 and the CI summary read. Every shard must be there (GATES_PW_SHARDS).
  blobs="${GATES_PW_BLOBS:-}"
  [ -n "$blobs" ] && [ -d "$blobs" ] || fail "GATES_PW_BLOBS is not a directory: '$blobs'"
  zips=$(find "$blobs" -maxdepth 1 -name '*.zip' | wc -l)
  empty=$(find "$blobs" -maxdepth 1 -name '*.empty' | wc -l)
  [ "$zips" -gt 0 ] || fail "no Playwright blob reports in $blobs"
  if [ -n "${GATES_PW_SHARDS:-}" ] && [ $((zips + empty)) -ne "$GATES_PW_SHARDS" ]; then
    fail "expected $GATES_PW_SHARDS shard reports in $blobs, found $zips (and $empty empty shards)"
  fi
  find "$blobs" -maxdepth 1 -name '*.empty' -delete
  PLAYWRIGHT_JSON_OUTPUT_NAME="$LOGDIR/playwright.json" run_logged g1-playwright-merge \
    pnpm -C app exec playwright merge-reports --reporter=json "$(realpath "$blobs")" || fail "playwright merge-reports"
  read -r e2e bad < <(python3 -I -c 'import json,sys;s=json.load(open(sys.argv[1]))["stats"];print(s["expected"]+s["unexpected"]+s["flaky"], s["unexpected"])' "$LOGDIR/playwright.json") \
    || fail "merged Playwright report unreadable"
  [ "$bad" -eq 0 ] || fail "playwright: $bad unexpected results across the shards"
  [ "$e2e" -gt 0 ] || fail "playwright: the merged report has no tests"
  # Every file Playwright lists ran in some shard, and nothing else did (master review R1.1: a file
  # no shard took would otherwise drop out while CI stays green).
  run_logged g1-playwright-list env PLAYWRIGHT_JSON_OUTPUT_NAME="$LOGDIR/playwright-list.json" \
    pnpm -C app exec playwright test --list --reporter=json || fail "playwright --list"
  python3 -I tools/ci/e2e-shards.py --compare "$LOGDIR/playwright-list.json" "$LOGDIR/playwright.json" >"$LOGDIR/e2e-files.txt" 2>&1 \
    || fail "the merged report's files differ from playwright --list: $(tr '\n' ' ' <"$LOGDIR/e2e-files.txt")"
  echo "E2E_TESTS=$e2e" >>"$COUNTS"; summary+=("e2e $e2e ($zips shards merged)")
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

# Skipped/ignored/focused tests may not grow. In CI the rust-test job (it always runs) checks this.
if in_lane rust-test; then
  ign=$( (grep -rE '#\[ignore' crates app/src-tauri --include='*.rs' 2>/dev/null || true) | wc -l)
  skp=$( (grep -rE '\b(it|test|describe)\.(skip|only|todo)\(' app/src app/e2e --include='*.ts' --include='*.tsx' 2>/dev/null || true) | wc -l)
  echo "IGNORED_RUST=$ign" >>"$COUNTS"; echo "SKIPPED_TS=$skp" >>"$COUNTS"
  bi=$(metric ignored.rust); bs=$(metric ignored.ts)
  [ -n "$bi" ] && [ "$ign" -gt "$bi" ] && fail "new #[ignore] tests ($ign > baseline $bi) — needs a master-approved reason"
  [ -n "$bs" ] && [ "$skp" -gt "$bs" ] && fail "new .skip/.only/.todo tests ($skp > baseline $bs) — needs a master-approved reason"
fi

# Scans that ran count as a result; a skip or "in the nextest run" is only a note on the line.
case "$scan_note" in "scans "[0-9]*) summary+=("$scan_note"); scan_note="" ;; esac
[ ${#summary[@]} -eq 0 ] && skip "no Rust or app paths changed${scan_note:+; $scan_note}"
pass "${summary[*]}${scan_note:+ ($scan_note)}"
