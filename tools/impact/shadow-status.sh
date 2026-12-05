#!/usr/bin/env bash
# SHADOW-ONLY (owner A-TEST-OPT 3): this tool never skips a test in CI or a gate; see tools/impact/lib.mjs.
# Is the test-impact selection ready for local use? (TEST-OPT B, A-TEST-OPT 3 "local now" L0.1;
# rule approved by the master, LOG 2026-12-03 PLAN-OK.)
#
#   tools/impact/shadow-status.sh [--runs N] [--probe-runs N] [--json <out.json>]
#
# Reads the shadow reports (e2e-impact-shadow.json in the e2e-impact-map artifact) of the newest
# N completed CI runs on main (default 60), newest first, and prints one line per report plus a
# verdict. READY when, counting only the reports after the newest miss:
#   - at least 10 reports that were not skipped,
#   - at least 5 of them with a real pick (not ALL),
#   - at least 1 with a failing test inside a real pick (the selection caught a real failure), or
#     a planted-bug probe (impact-probe.yml) whose verdict is caught: a picked test ran and failed,
#     no unpicked test failed, and the pick was not ALL (option B, owner 2026-12-05; an ALL pick
#     is listed as trivial and never counts).
# Any miss on main resets every count, the probes' too: a probe counts only when its run is newer
# than the newest miss (run ids grow with time). Runs with no artifact (no app change, so no e2e lanes) don't count.
# Exit 0 READY, 3 NOT READY, 1 when the runs can't be listed (never READY then).
# Probe verdicts come from the newest N completed impact-probe runs (default 20), any branch.
# Downloads are cached in ${XDG_CACHE_HOME:-~/.cache}/jade-impact/shadow/<run id>/ and probe-<run id>/.
set -uo pipefail

runs_n=60 probe_n=20 json=""
while [ $# -gt 0 ]; do
  case "$1" in
    --runs) runs_n="$2"; shift 2 ;;
    --probe-runs) probe_n="$2"; shift 2 ;;
    --json) json="$2"; shift 2 ;;
    -h | --help) sed -n 2,21p "$0"; exit 0 ;;
    *) echo "shadow-status: unknown argument $1" >&2; exit 2 ;;
  esac
done

cache="${XDG_CACHE_HOME:-$HOME/.cache}/jade-impact/shadow"
mkdir -p "$cache"
ids=$(gh run list --workflow CI --branch main --limit "$runs_n" --json databaseId,status \
  --jq '.[] | select(.status == "completed") | .databaseId' 2>/dev/null) || {
  echo "shadow-status: cannot list CI runs (gh, network); NOT READY" >&2
  exit 1
}
reports=()
for id in $ids; do
  [ -n "$id" ] || continue
  f="$cache/$id/e2e-impact-shadow.json"
  if [ ! -f "$f" ] && [ ! -f "$cache/$id/none" ]; then
    if ! gh run download "$id" -n e2e-impact-map -D "$cache/$id" >/dev/null 2>&1 || [ ! -f "$f" ]; then
      # No artifact: not an e2e run. A network failure also lands here; that only under-counts.
      mkdir -p "$cache/$id" && : >"$cache/$id/none"
    fi
  fi
  [ -f "$f" ] && reports+=("$id=$f")
done

# Planted-bug probe verdicts (option B). Not listing them only loses that evidence.
probes=()
probe_ids=$(gh run list --workflow "impact probe" --limit "$probe_n" --json databaseId,status \
  --jq '.[] | select(.status == "completed") | .databaseId' 2>/dev/null) || {
  echo "shadow-status: cannot list impact-probe runs; counting main runs only" >&2
  probe_ids=""
}
for id in $probe_ids; do
  [ -n "$id" ] || continue
  d="$cache/probe-$id"
  if [ ! -d "$d" ]; then
    gh run download "$id" -p 'probe-*' -D "$d" >/dev/null 2>&1 || mkdir -p "$d"
  fi
  while IFS= read -r f; do probes+=("$id=$f"); done < <(find "$d" -name probe-result.json | sort)
done

python3 -I - "$json" "${reports[@]}" -- "${probes[@]}" <<'PY'
import json, sys

out, rest = sys.argv[1], sys.argv[2:]
cut = rest.index("--")
entries, probe_entries = rest[:cut], rest[cut + 1:]
RULE = ("READY when: >=10 non-skipped reports after the newest miss, >=5 of them a real pick (not ALL), "
        ">=1 with a failing test inside a real pick (on main, or a planted-bug probe that caught it: "
        "option B); any miss resets every count, probes run before it included")
rows, clean, real, caught, last_miss = [], 0, 0, 0, None
for entry in entries:  # newest first
    run, path = entry.split("=", 1)
    try:
        r = json.load(open(path))
    except (OSError, ValueError):
        rows.append(f"  {run}  unreadable report")
        continue
    if "skipped" in r:
        rows.append(f"  {run}  skipped: {r['skipped']}")
        continue
    missed = r.get("missed") or []
    pick = f"ALL ({r['all']})" if r.get("all") else f"{r.get('selected')} of {r.get('total')}"
    rows.append(f"  {run}  map run {r.get('mapRun')}  pick {pick}  failed {r.get('failedOrFlaky')}  missed {len(missed)}")
    if last_miss is not None:
        continue  # older than the newest miss: shown, not counted
    if missed:
        last_miss = run
        continue
    clean += 1
    if not r.get("all"):
        real += 1
        if (r.get("failedOrFlaky") or 0) > 0:
            caught += 1
probe_rows, probe_caught = [], 0
for entry in probe_entries:
    run, path = entry.split("=", 1)
    try:
        p = json.load(open(path))
    except (OSError, ValueError):
        probe_rows.append(f"  probe {run}  unreadable verdict")
        continue
    pick = f"ALL, trivial ({p.get('all')})" if p.get("all") else f"{p.get('selected')} of {p.get('total')}"
    stale = last_miss is not None and int(run) < int(last_miss)  # ran before the newest miss on main
    counted = p.get("caught") is True and not stale
    probe_caught += counted
    why = f"before the newest miss (run {last_miss})" if stale else p.get("why")
    probe_rows.append(f"  probe {run} {p.get('kind')} {p.get('seed')}  pick {pick}  failed {len(p.get('failed') or [])}  "
                      f"missed {len(p.get('missed') or [])}  {'CAUGHT' if counted else 'not counted'}: {why}")
caught_all = caught + probe_caught
ready = clean >= 10 and real >= 5 and caught_all >= 1
since = f" (run {last_miss})" if last_miss else ""
print(f"e2e impact shadow status, {len(entries)} reports (newest first):")
print("\n".join(rows) if rows else "  none")
print(f"planted-bug probes, {len(probe_entries)} verdicts:")
print("\n".join(probe_rows) if probe_rows else "  none")
print(f"clean reports since the last miss{since}: {clean} of 10; real picks: {real} of 5; "
      f"a failing test inside a real pick: {caught_all} of 1 ({caught} on main, {probe_caught} planted)")
print(RULE)
print("READY" if ready else "NOT READY")
if out:
    json.dump({"ready": ready, "clean": clean, "realPicks": real, "caught": caught_all, "caughtMain": caught,
               "caughtPlanted": probe_caught, "probes": len(probe_entries), "lastMiss": last_miss,
               "reports": len(entries), "rule": RULE}, open(out, "w"), indent=2)
sys.exit(0 if ready else 3)
PY
