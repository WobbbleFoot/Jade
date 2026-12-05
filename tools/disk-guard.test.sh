#!/usr/bin/env bash
# Self-test for tools/disk-guard.sh (DISK-GUARD, R55). Builds a fake repo tree under
# ~/.cache/disk-guard-test (never /tmp: it is a small tmpfs) and checks that reclaim deletes only
# idle build output. Run: bash tools/disk-guard.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/disk-guard.sh"
T="$HOME/.cache/disk-guard-test"
rm -rf "$T"
busy_pid=""
cleanup() { if [ -n "$busy_pid" ]; then kill "$busy_pid" 2>/dev/null || true; fi; rm -rf "$T"; }
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
export DG_REPO="$T/repo" DG_WORKTREES="$T/repo/.claude/worktrees" DG_INTEG="$T/repo/.claude/integ" \
  DG_SLOTS="$T/slots" DG_BALLAST="$T/ballast" DG_BALLAST_MB=1 DG_FREE_GB=20
W=$DG_WORKTREES
mk() { mkdir -p "$1" && echo x >"$1/f"; }

mk "$DG_REPO/target/debug"                                     # main checkout: never touched
for w in agent-aold agent-aidle agent-anew agent-ahalf agent-abusy apple-designer apple-designer-njf \
  assistant-jobs helper-jobs test-opt-follow repo-rename-jade; do
  mk "$W/$w/src"; mk "$W/$w/target/debug"; mk "$W/$w/node_modules/pkg"
done
mk "$T/slots/gone"; echo "$T/nowhere" >"$T/slots/gone.owner"          # owner worktree removed
mk "$T/slots/idle"; echo "$W/agent-aidle" >"$T/slots/idle.owner"      # owner idle > 2 h
mk "$T/slots/live"; echo "$W/agent-anew" >"$T/slots/live.owner"       # owner active
mk "$T/slots/designer"; echo "$W/apple-designer" >"$T/slots/designer.owner" # excluded owner
mk "$T/slots/helper"; echo "$W/helper-jobs" >"$T/slots/helper.owner"       # excluded owner (helper role)
mk "$DG_INTEG/target/debug"; mk "$DG_INTEG/target/criterion/bench"
find "$T" -exec touch -h -d '3 hours ago' {} +
echo edit >"$W/agent-anew/src/f"                                        # a fresh source edit
touch -d '30 minutes ago' "$W/agent-ahalf/src/f"                        # inside the 60 min window
(cd "$W/agent-abusy/src" && exec sleep 300) & busy_pid=$!               # a build running inside
sleep 0.2

# Below 15 G integ/target is kept; nothing else depends on it.
out=$(bash "$SCRIPT" reclaim)
gone() { [ ! -e "$1" ] || fail "kept $1"$'\n'"$out"; }
kept() { [ -e "$1" ] || fail "deleted $1"$'\n'"$out"; }
gone "$W/agent-aold/target"; gone "$W/agent-aidle/target"
kept "$W/agent-aold/src/f"; kept "$W/agent-aold/node_modules/pkg/f"
kept "$W/agent-anew/target/debug/f"; kept "$W/agent-ahalf/target/debug/f"; kept "$W/agent-abusy/target/debug/f"
for w in apple-designer apple-designer-njf assistant-jobs helper-jobs test-opt-follow repo-rename-jade; do
  kept "$W/$w/target/debug/f"; kept "$W/$w/node_modules/pkg/f"
done
kept "$DG_REPO/target/debug/f"
gone "$T/slots/gone"; gone "$T/slots/gone.owner"; gone "$T/slots/idle"; gone "$T/slots/idle.owner"
kept "$T/slots/live/f"; kept "$T/slots/live.owner"; kept "$T/slots/designer/f"; kept "$T/slots/designer.owner"
kept "$T/slots/helper/f"; kept "$T/slots/helper.owner"
kept "$DG_INTEG/target/debug/f"
grep -q "deleting $W/agent-aold/target" <<<"$out" || fail "deletion not printed"$'\n'"$out"
grep -q "freed .* MB" <<<"$out" || fail "freed size not printed"$'\n'"$out"
gone "$T/ballast"                                                       # 20 G free: no ballast yet

# Over the cap, integ/target is emptied except criterion/; a run inside integ blocks it.
(cd "$DG_INTEG" && exec sleep 300) & integ_pid=$!
sleep 0.2
DG_INTEG_MAX_GB=0 bash "$SCRIPT" reclaim >/dev/null
kill "$integ_pid"; wait "$integ_pid" 2>/dev/null || true
kept "$DG_INTEG/target/debug/f"
DG_INTEG_MAX_GB=0 bash "$SCRIPT" reclaim >/dev/null
gone "$DG_INTEG/target/debug"; kept "$DG_INTEG/target/criterion/bench/f"

# Ballast: made above 30 G free, deleted first below 5 G.
DG_FREE_GB=50 bash "$SCRIPT" reclaim >/dev/null; kept "$T/ballast"
out=$(DG_FREE_GB=3 bash "$SCRIPT" reclaim); gone "$T/ballast"
grep -q "deleting ballast" <<<"$out" || fail "ballast deletion not printed"

# watch: with room it only reads df; under the floor it reclaims, and warns if still under.
mk "$W/agent-awatch/src"; mk "$W/agent-awatch/target/debug"
find "$W/agent-awatch" -exec touch -h -d '3 hours ago' {} +
export DG_NOTIFY_LOG="$T/notify.log"
out=$(DG_FREE_GB=50 bash "$SCRIPT" watch)
[ -z "$out" ] || fail "watch with room printed: $out"
kept "$W/agent-awatch/target/debug/f"; gone "$T/notify.log"
out=$(DG_FREE_GB=8 bash "$SCRIPT" watch)
gone "$W/agent-awatch/target"
grep -q "Only 8 G free" "$T/notify.log" || fail "watch under 10 G: no warning"
rm -f "$T/notify.log"; mk "$W/agent-awatch/target/debug"; find "$W/agent-awatch" -exec touch -h -d '3 hours ago' {} +
DG_FREE_GB=8 bash "$SCRIPT" watch 5 >/dev/null
kept "$W/agent-awatch/target/debug/f"; gone "$T/notify.log"
set +e; bash "$SCRIPT" watch lots 2>/dev/null; rc=$?; set -e
[ "$rc" -eq 2 ] || fail "watch lots: exit $rc, wanted 2"
unset DG_NOTIFY_LOG

# ensure: real df for 99999 G fails with 1; enough space passes; bad input is a usage error.
set +e
(unset DG_FREE_GB; bash "$SCRIPT" ensure 99999 2>/dev/null); rc=$?
[ "$rc" -eq 1 ] || fail "ensure 99999: exit $rc, wanted 1"
(unset DG_FREE_GB; bash "$SCRIPT" ensure 0); rc=$?
[ "$rc" -eq 0 ] || fail "ensure 0: exit $rc, wanted 0"
bash "$SCRIPT" ensure lots 2>/dev/null; rc=$?
[ "$rc" -eq 2 ] || fail "ensure lots: exit $rc, wanted 2"
set -e
out=$(bash "$SCRIPT" status); grep -q "^free: " <<<"$out" || fail "status has no free line"

echo "disk_guard: OK"
