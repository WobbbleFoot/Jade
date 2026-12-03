#!/usr/bin/env bash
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
runs=$(gh run list -R "$GITHUB_REPOSITORY" --workflow CI --branch main --limit 30 --json databaseId,headSha,status \
  --jq '.[] | select(.status == "completed") | "\(.databaseId) \(.headSha)"' 2>/dev/null) || skip "cannot list CI runs"
map="" map_run=""
while read -r id sha; do
  [ -n "$id" ] && [ "$id" != "${GITHUB_RUN_ID:-}" ] && [ "$sha" != "$(git rev-parse HEAD)" ] || continue
  git merge-base --is-ancestor "$sha" HEAD 2>/dev/null || continue
  gh run download "$id" -R "$GITHUB_REPOSITORY" -n e2e-impact-map -D "$tmp/$id" >/dev/null 2>&1 || continue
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
node tools/impact/probe.mjs check "$report" "$list" >"$tmp/check.txt" 2>&1
line=$(python3 -I - "$out" "$map_run" "$tmp/select.json" "$tmp/check.txt" <<'PY'
import json, re, sys
out, map_run, sel_path, check_path = sys.argv[1:]
sel = json.load(open(sel_path))
check = open(check_path).read()
m = re.search(r"(\d+) failed or flaky", check)
s = {
    "mapRun": int(map_run), "mapCommit": sel.get("mapCommit"), "all": sel.get("all"),
    "selected": sel.get("selected"), "total": sel.get("total"),
    "failedOrFlaky": int(m.group(1)) if m else None,
    "missed": re.findall(r"^  MISSED (.*)$", check, re.M),
}
json.dump(s, open(out, "w"), indent=2)
pick = "ALL (%s)" % s["all"] if s["all"] else "%s of %s" % (s["selected"], s["total"])
print("e2e impact shadow (map from run %s): would run %s; %s failed or flaky; %d missed" % (map_run, pick, s["failedOrFlaky"], len(s["missed"])))
PY
)
note "$line"
if grep -q MISSED "$tmp/check.txt"; then
  grep MISSED "$tmp/check.txt" | tee -a "$summary"
  echo "::warning title=e2e impact shadow::the selection missed a failing test (see the job summary)"
fi
exit 0
