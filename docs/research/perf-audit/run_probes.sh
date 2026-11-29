#!/usr/bin/env bash
# PERF-AUDIT probe matrix. Usage: run_probes.sh <label> [test-filter...]
set -u
S=${S:-$(mktemp -d)}  # output folder
W=${W:?set W to the worktree root}
BIN=${BIN:?set BIN to the test binary that cargo test --no-run prints}
label=$1; shift
out="$S/probe-$label.txt"
: > "$out"
run() { # flags test [env]
  local flags=$1 test=$2; shift 2
  echo "=== flags=[$flags] test=$test $* load=$(cut -d' ' -f1-3 /proc/loadavg)" >> "$out"
  (cd "$W/crates/core" && timeout 300 env ATHENA_PROTO="$flags" "$@" "$BIN" "$test" --exact --ignored --nocapture --test-threads=1 2>&1 | grep -E "PROBE|^        " >> "$out")
}
for t in "$@"; do
  case $t in
    study)
      for f in "" stmtcache rowsql rowcache gatherstream "stmtcache,rowsql,rowcache,gatherstream" "" "stmtcache,rowsql,rowcache,gatherstream"; do
        run "$f" probe_audit::probe_audit_study_loop
      done ;;
    search)
      for f in "" "stmtcache,rowsql,rowcache"; do run "$f" probe_audit::probe_audit_search; done ;;
    import)
      run "" probe_audit::probe_audit_export_30k
      for f in "" guidmap "guidmap,stmtcache,rowsql,rowcache"; do run "$f" probe_audit::probe_audit_import_30k; done
      for f in guidmap ""; do run "$f" probe_audit::probe_audit_import_30k ATHENA_PROBE_INTO_BIG=1; done ;;
    jobs)
      for f in "" "stmtcache,rowsql,rowcache"; do run "$f" probe_audit::probe_audit_long_jobs; done ;;
  esac
done
echo "done $label" >> "$out"
