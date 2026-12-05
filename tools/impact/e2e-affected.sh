#!/usr/bin/env bash
# SHADOW-ONLY (owner A-TEST-OPT 3): this tool never skips a test in CI; a gate uses it only by the
# master-local opt-in GATES_VISUAL=affected in G6 (TEST-OPT L1.4); see tools/impact/lib.mjs.
# Runs only the Playwright tests that the working tree's changes can affect (TEST-OPT B).
# Owner, A-TEST-OPT 3: local use once shadow mode shows zero misses; CI keeps running everything.
#
#   tools/impact/e2e-affected.sh [--map <map.json.gz>] [--dry-run [--list-out <file>]] [--all-ok] [-- <playwright args>]
#
# The map comes from --map, else from the newest CI run on main whose commit is an ancestor of
# HEAD and that uploaded one (cached in ~/.cache/jade-impact/<sha>/). The change is everything
# between the map's commit and the working tree (tools/impact/select.mjs). When the pick is
# "everything" (a manifest or config changed, no map, an unknown app file) it runs nothing and says
# so, unless --all-ok: the full suite belongs in CI.
#
# Trust (TEST-OPT L1.3): it runs only while tools/impact/shadow-status.sh says READY, and refuses
# (exit 3) otherwise, failing closed when the status can't be checked. The verdict is cached for
# JADE_IMPACT_STATUS_TTL seconds (default 3600; 0 checks every time) in
# ~/.cache/jade-impact/status.json. Opt-in: no CI workflow calls it, and of the gates only G6
# with GATES_VISUAL=affected (tools/impact/e2e-affected.test.mjs checks that).
#
# --list-out <file> (with --dry-run; TEST-OPT L1.4): for callers, past the trust check only, writes
# the pick: the --test-list lines, the single line ALL, or an empty file for no test (or no map).
set -euo pipefail
here=$PWD

map=""; dry=false; all_ok=false; list_out=""; pw_args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --map) map="$2"; shift 2 ;;
    --dry-run) dry=true; shift ;;
    --list-out) list_out="$2"; shift 2 ;;
    --all-ok) all_ok=true; shift ;;
    --) shift; pw_args=("$@"); break ;;
    -h | --help) sed -n 2,22p "$0"; exit 0 ;;
    *) echo "e2e-affected: unknown argument $1" >&2; exit 2 ;;
  esac
done
# --map is relative to where the script was run, not to the repo root (TEST-OPT-1c-USE finding 12).
case "$map" in "" | /*) ;; *) map="$here/$map" ;; esac
case "$list_out" in "" | /*) ;; *) list_out="$here/$list_out" ;; esac
if [ -n "$list_out" ] && ! $dry; then echo "e2e-affected: --list-out needs --dry-run" >&2; exit 2; fi
cd "$(git rev-parse --show-toplevel)"

cache="${XDG_CACHE_HOME:-$HOME/.cache}/jade-impact"

# L1.3: only a selection shadow-status trusts (READY) may pick tests here; anything else refuses.
status="$cache/status.json" ttl=${JADE_IMPACT_STATUS_TTL:-3600}
[[ "$ttl" =~ ^[0-9]+$ ]] || ttl=0
if [ "$ttl" -eq 0 ] || [ ! -f "$status" ] || [ $(($(date +%s) - $(stat -c %Y "$status"))) -ge "$ttl" ]; then
  mkdir -p "$cache"
  rm -f "$status"
  rc=0
  tools/impact/shadow-status.sh --json "$status.tmp" >/dev/null 2>&1 || rc=$?
  if { [ "$rc" -ne 0 ] && [ "$rc" -ne 3 ]; } || [ ! -s "$status.tmp" ]; then
    rm -f "$status.tmp"
    echo "e2e-affected: could not check whether the selection is trusted (tools/impact/shadow-status.sh exit $rc: gh, network?); run the e2e specs you touched by name. CI runs everything." >&2
    exit 3
  fi
  mv "$status.tmp" "$status"
fi
verdict=$(python3 -I -c 'import json,sys
d=json.load(open(sys.argv[1]))
c,r,k=d.get("clean"),d.get("realPicks"),d.get("caught")
print(("READY" if d.get("ready") is True else "NOT")+f" clean {c}, real picks {r}, caught {k}")' "$status" 2>/dev/null) || verdict="NOT unreadable $status"
if [ "${verdict%% *}" != READY ]; then
  echo "e2e-affected: the selection is not trusted yet (shadow-status: ${verdict#* }); run the e2e specs you touched by name. CI runs everything." >&2
  exit 3
fi
# Trusted: from here on, --list-out holds the pick (empty until one is made).
if [ -n "$list_out" ]; then : >"$list_out"; fi
if [ -z "$map" ]; then
  runs=$(gh run list --workflow CI --branch main --limit 30 --json databaseId,headSha,status \
    --jq '.[] | select(.status == "completed") | "\(.databaseId) \(.headSha)"' 2>/dev/null) || runs=""
  while read -r id sha; do
    [ -n "$id" ] || continue
    git merge-base --is-ancestor "$sha" HEAD 2>/dev/null || continue
    if [ ! -f "$cache/$sha/e2e-impact-map.json.gz" ]; then
      gh run download "$id" -n e2e-impact-map -D "$cache/$sha" >/dev/null 2>&1 || continue
    fi
    # The map's own commit can differ from the run's headSha (a pull_request run records its merge
    # commit): that one must be an ancestor too (TEST-OPT-1c-USE finding 11).
    mc=$(node tools/impact/select.mjs --map "$cache/$sha/e2e-impact-map.json.gz" --print-commit 2>/dev/null) || continue
    git merge-base --is-ancestor "$mc" HEAD 2>/dev/null || continue
    map="$cache/$sha/e2e-impact-map.json.gz"
    break
  done <<<"$runs"
fi
if [ -z "$map" ] || [ ! -f "$map" ]; then
  echo "e2e-affected: no impact map for an ancestor of HEAD (gh, network, or no recorded main run); CI runs the e2e suite."
  exit 0
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
(cd app && pnpm exec playwright test --list --reporter=json >"$tmp/list.json")
node tools/impact/select.mjs --map "$map" --list "$tmp/list.json" --out "$tmp/tests.txt" --json "$tmp/summary.json" | tee "$tmp/result.txt"
if grep -q '^ALL:' "$tmp/result.txt"; then
  if [ -n "$list_out" ]; then echo ALL >"$list_out"; fi
  $all_ok || { echo "e2e-affected: every test is affected; not running the whole suite here (--all-ok to force). CI runs it."; exit 0; }
  list=()
else
  [ -s "$tmp/tests.txt" ] || { echo "e2e-affected: no e2e test is affected by these changes."; exit 0; }
  list=(--test-list "$tmp/tests.txt")
fi
if $dry; then
  if [ -n "$list_out" ] && [ ${#list[@]} -gt 0 ]; then cp "$tmp/tests.txt" "$list_out"; fi
  [ ${#list[@]} -gt 0 ] && cat "$tmp/tests.txt"
  exit 0
fi
# shellcheck source=../gates/lib.sh
GATE_LOGDIR="$tmp/logs" source tools/gates/lib.sh
PW_PORT=$(python3 -I -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
export PW_PORT
# shellcheck disable=SC2046
pnpm -C app exec playwright test "${list[@]}" $(pw_workers) "${pw_args[@]}"
