#!/usr/bin/env bash
# SHADOW-ONLY (owner A-TEST-OPT 3): this tool never skips a test in CI or a gate; see tools/impact/lib.mjs.
# Shadow selection report (TEST-OPT B; owner A-TEST-OPT 3: "shadow mode first"). CI only, report
# only: CI still runs every test, and this step never fails the run.
#
#   tools/impact/shadow.sh <merged playwright.json> <out.json> [<playwright --list JSON>]
#
# Takes the newest e2e-impact-map from an earlier CI run on main whose commit is an ancestor of
# HEAD, asks tools/impact/select.mjs which tests this commit's changes could affect, and checks the
# run's real failures against that pick (tools/impact/probe.mjs check). Tests the map has no
# record of (new ones, and the e2e/smooth timing probes, which run without the recorder) are always
# picked: that needs the --list JSON (G1 writes target/gates/playwright-list.json in e2e-report;
# when it is missing, this lists the tests itself, and skips the report if it can't).
# A failure outside the pick is a MISS: the selection would have let a broken test through. Writes { mapRun, mapCommit,
# selected, total, all, failedOrFlaky, missed: [...] } to <out.json> and a line to the job summary.
# Local use (tools/impact/e2e-affected.sh) waits until these reports show zero misses.
set -uo pipefail
report=$1 out=$2 list_json=${3:-}
summary=${GITHUB_STEP_SUMMARY:-/dev/stdout}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
note() { echo "$1"; echo "$1" >>"$summary"; }
skip() {
  note "e2e impact shadow: $1"
  python3 -I -c 'import json,sys;json.dump({"skipped":sys.argv[2]},open(sys.argv[1],"w"))' "$out" "$1"
  exit 0
}

[ -f "$report" ] || skip "no merged Playwright report"
# No test ran (the e2e global setup failed, or every shard was empty): nothing to check, so the run
# is skipped, never counted as clean (TEST-OPT-1c-SETUP (c)).
# A shard whose setup failed leaves no tests, only a top-level `errors` entry, so a merged report
# with errors is incomplete and skipped too (round 1 SHOULD 1). Skipped results are not runs.
errors=$(python3 -I -c 'import json,sys;print(len(json.load(open(sys.argv[1])).get("errors") or []))' "$report" 2>/dev/null) || errors=1
[ "${errors:-1}" -eq 0 ] || skip "the run has top-level errors (a shard's global setup failed?): incomplete"
ran=$(python3 -I -c '
import json, sys
def count(suite):
    runs = sum(1 for spec in suite.get("specs", []) for t in spec.get("tests", []) if t.get("status") != "skipped")
    return runs + sum(count(s) for s in suite.get("suites", []))
print(sum(count(s) for s in json.load(open(sys.argv[1])).get("suites", [])))' "$report" 2>/dev/null) || ran=0
[ "${ran:-0}" -gt 0 ] || skip "no e2e test ran (did the global setup fail?)"
runs=$(gh run list -R "$GITHUB_REPOSITORY" --workflow CI --branch main --limit 30 --json databaseId,headSha,status \
  --jq '.[] | select(.status == "completed") | "\(.databaseId) \(.headSha)"' 2>/dev/null) || skip "cannot list CI runs"
map="" map_run=""
head=$(git rev-parse HEAD)
while read -r id sha; do
  [ -n "$id" ] && [ "$id" != "${GITHUB_RUN_ID:-}" ] && [ "$sha" != "$head" ] || continue
  git merge-base --is-ancestor "$sha" HEAD 2>/dev/null || continue
  gh run download "$id" -R "$GITHUB_REPOSITORY" -n e2e-impact-map -D "$tmp/$id" >/dev/null 2>&1 || continue
  # The map's own commit (its run's GITHUB_SHA) can differ from the run's headSha: a pull_request
  # run records its merge commit. That commit must be an earlier ancestor (TEST-OPT-1c-USE 11).
  mc=$(node tools/impact/select.mjs --map "$tmp/$id/e2e-impact-map.json.gz" --print-commit 2>/dev/null) || continue
  [ "$mc" != "$head" ] && git merge-base --is-ancestor "$mc" HEAD 2>/dev/null || continue
  map="$tmp/$id/e2e-impact-map.json.gz" map_run=$id
  break
done <<<"$runs"
[ -n "$map" ] || skip "no earlier main run with a map that is an ancestor of HEAD"

# G1 writes the list only when its merge got that far; on a run with failures it may not have.
if [ -z "$list_json" ] || [ ! -s "$list_json" ]; then
  list_json="$tmp/list.json"
  PLAYWRIGHT_JSON_OUTPUT_NAME="$list_json" pnpm -C app exec playwright test --list --reporter=json >/dev/null 2>&1 \
    || skip "cannot list the e2e tests (needed to count unrecorded tests as picked)"
fi
list_arg=(--list "$list_json")
node tools/impact/select.mjs --map "$map" "${list_arg[@]}" --out "$tmp/picked.txt" --json "$tmp/select.json" >"$tmp/select.txt" 2>&1 \
  || skip "select.mjs failed: $(tail -1 "$tmp/select.txt")"
if grep -q '^ALL:' "$tmp/select.txt"; then list=ALL; else list="$tmp/picked.txt"; fi
node tools/impact/probe.mjs check "$report" "$list" --json "$tmp/check.json" >"$tmp/check.txt" 2>&1
[ -s "$tmp/check.json" ] || skip "probe.mjs check failed: $(tail -1 "$tmp/check.txt")"
line=$(python3 -I - "$out" "$map_run" "$tmp/select.json" "$tmp/check.json" <<'PY'
import json, sys
out, map_run, sel_path, check_path = sys.argv[1:]
sel = json.load(open(sel_path))
check = json.load(open(check_path))  # probe.mjs check --json (TEST-OPT-1c-USE finding 10)
s = {
    "mapRun": int(map_run), "mapCommit": sel.get("mapCommit"), "all": sel.get("all"),
    "selected": sel.get("selected"), "total": sel.get("total"),
    "failedOrFlaky": check["failedOrFlaky"],
    "missed": check["missed"],
}
json.dump(s, open(out, "w"), indent=2)
pick = "ALL (%s)" % s["all"] if s["all"] else "%s of %s" % (s["selected"], s["total"])
print("e2e impact shadow (map from run %s): would run %s; %s failed or flaky; %d missed" % (map_run, pick, s["failedOrFlaky"], len(s["missed"])))
PY
)
note "$line"
if python3 -I -c 'import json,sys;sys.exit(0 if json.load(open(sys.argv[1]))["missed"] else 1)' "$tmp/check.json"; then
  grep MISSED "$tmp/check.txt" | tee -a "$summary"
  echo "::warning title=e2e impact shadow::the selection missed a failing test (see the job summary)"
fi
exit 0
