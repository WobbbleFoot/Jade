#!/usr/bin/env bash
# Self-test for tools/agent-target.sh (TOOLING-2): slot claims, reuse after a worktree is gone,
# refusals, and the size caps. Uses a throwaway repo and target base; touches nothing else.
# Run: bash tools/gates/tests/agent_target.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../agent-target.sh"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
export ATHENA_TARGET_BASE="$SCRATCH/base"
fail() { echo "FAIL: $*" >&2; exit 1; }
target_of() { sed -n 's/^target-dir = "\(.*\)"$/\1/p' "$1/.cargo/config.toml"; }

git init -q "$SCRATCH/repo"
git -C "$SCRATCH/repo" -c user.name=t -c user.email=t@localhost commit -q --allow-empty -m base
for w in wt1 wt2 wt3 wt4; do git -C "$SCRATCH/repo" worktree add -q "$SCRATCH/$w"; done

# The main checkout is refused and left untouched.
set +e; (cd "$SCRATCH/repo" && bash "$SCRIPT" ui-study >/dev/null 2>&1); rc=$?; set -e
[ "$rc" -eq 3 ] || fail "main checkout: exit $rc, wanted 3"
[ ! -e "$SCRATCH/repo/.cargo" ] || fail "main checkout: .cargo was written"

# Bad names are refused.
set +e; (cd "$SCRATCH/wt1" && bash "$SCRIPT" "Bad/Name" >/dev/null 2>&1); rc=$?; set -e
[ "$rc" -eq 2 ] || fail "bad name: exit $rc, wanted 2"

# First worktree gets the base slot; running again keeps it.
(cd "$SCRATCH/wt1" && bash "$SCRIPT" ui-study >/dev/null)
[ "$(target_of "$SCRATCH/wt1")" = "$ATHENA_TARGET_BASE/ui-study" ] || fail "wt1 slot: $(target_of "$SCRATCH/wt1")"
(cd "$SCRATCH/wt1" && bash "$SCRIPT" ui-study >/dev/null)
[ "$(target_of "$SCRATCH/wt1")" = "$ATHENA_TARGET_BASE/ui-study" ] || fail "wt1 rerun changed slot"

# A second live worktree of the same agent gets its own slot.
(cd "$SCRATCH/wt2" && bash "$SCRIPT" ui-study >/dev/null)
[ "$(target_of "$SCRATCH/wt2")" = "$ATHENA_TARGET_BASE/ui-study-2" ] || fail "wt2 slot: $(target_of "$SCRATCH/wt2")"

# Once wt1 is gone, its slot (and what was built there) goes to the next worktree.
mkdir -p "$ATHENA_TARGET_BASE/ui-study/debug" && echo built >"$ATHENA_TARGET_BASE/ui-study/debug/marker"
git -C "$SCRATCH/repo" worktree remove --force "$SCRATCH/wt1"
(cd "$SCRATCH/wt3" && bash "$SCRIPT" ui-study >/dev/null)
[ "$(target_of "$SCRATCH/wt3")" = "$ATHENA_TARGET_BASE/ui-study" ] || fail "wt3 did not reuse the freed slot"
[ -e "$ATHENA_TARGET_BASE/ui-study/debug/marker" ] || fail "reused slot lost its build"

# A config the script did not write is never overwritten.
mkdir -p "$SCRATCH/wt4/.cargo" && echo '[build]' >"$SCRATCH/wt4/.cargo/config.toml"
set +e; (cd "$SCRATCH/wt4" && bash "$SCRIPT" ui-study >/dev/null 2>&1); rc=$?; set -e
[ "$rc" -eq 3 ] || fail "foreign config: exit $rc, wanted 3"
[ "$(cat "$SCRATCH/wt4/.cargo/config.toml")" = "[build]" ] || fail "foreign config was changed"
rm -rf "$SCRATCH/wt4/.cargo"

# Per-slot cap: an oversized slot starts empty.
(cd "$SCRATCH/wt3" && ATHENA_TARGET_MAX_GB=0 bash "$SCRIPT" ui-study >/dev/null)
[ ! -e "$ATHENA_TARGET_BASE/ui-study/debug/marker" ] || fail "per-slot cap did not empty the slot"

# Total cap: unused slots go (oldest claim first); slots held by live worktrees stay.
mkdir -p "$ATHENA_TARGET_BASE/old-agent/debug" && echo x >"$ATHENA_TARGET_BASE/old-agent/debug/f"
echo "$SCRATCH/gone" >"$ATHENA_TARGET_BASE/old-agent.owner"
(cd "$SCRATCH/wt4" && ATHENA_TARGET_TOTAL_GB=0 bash "$SCRIPT" scheduler >/dev/null)
[ ! -e "$ATHENA_TARGET_BASE/old-agent" ] || fail "total cap kept an unused slot"
[ -e "$ATHENA_TARGET_BASE/ui-study-2.owner" ] || fail "total cap deleted a slot held by live wt2"
[ "$(target_of "$SCRATCH/wt4")" = "$ATHENA_TARGET_BASE/scheduler" ] || fail "wt4 slot: $(target_of "$SCRATCH/wt4")"

echo "agent_target: OK"
