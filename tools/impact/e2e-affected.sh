#!/usr/bin/env bash
# SHADOW-ONLY (owner A-TEST-OPT 3): this tool never skips a test in CI or a gate; see tools/impact/lib.mjs.
# Runs only the Playwright tests that the working tree's changes can affect (TEST-OPT B).
# Owner, A-TEST-OPT 3: local use once shadow mode shows zero misses; CI keeps running everything.
#
#   tools/impact/e2e-affected.sh [--map <map.json.gz>] [--dry-run] [--all-ok] [-- <playwright args>]
#
# The map comes from --map, else from the newest CI run on main whose commit is an ancestor of
# HEAD and that uploaded one (cached in ~/.cache/jade-impact/<sha>/). The change is everything
# between the map's commit and the working tree (tools/impact/select.mjs). When the pick is
# "everything" (a manifest or config changed, no map, an unknown app file) it runs nothing and says
# so, unless --all-ok: the full suite belongs in CI.
set -euo pipefail
here=$PWD

map=""; dry=false; all_ok=false; pw_args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --map) map="$2"; shift 2 ;;
    --dry-run) dry=true; shift ;;
    --all-ok) all_ok=true; shift ;;
    --) shift; pw_args=("$@"); break ;;
    -h | --help) sed -n 2,12p "$0"; exit 0 ;;
    *) echo "e2e-affected: unknown argument $1" >&2; exit 2 ;;
  esac
done
# --map is relative to where the script was run, not to the repo root (TEST-OPT-1c-USE finding 12).
case "$map" in "" | /*) ;; *) map="$here/$map" ;; esac
cd "$(git rev-parse --show-toplevel)"

cache="${XDG_CACHE_HOME:-$HOME/.cache}/jade-impact"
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
  $all_ok || { echo "e2e-affected: every test is affected; not running the whole suite here (--all-ok to force). CI runs it."; exit 0; }
  list=()
else
  [ -s "$tmp/tests.txt" ] || { echo "e2e-affected: no e2e test is affected by these changes."; exit 0; }
  list=(--test-list "$tmp/tests.txt")
fi
if $dry; then
  [ ${#list[@]} -gt 0 ] && cat "$tmp/tests.txt"
  exit 0
fi
# shellcheck source=../gates/lib.sh
GATE_LOGDIR="$tmp/logs" source tools/gates/lib.sh
PW_PORT=$(python3 -I -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
export PW_PORT
# shellcheck disable=SC2046
pnpm -C app exec playwright test "${list[@]}" $(pw_workers) "${pw_args[@]}"
