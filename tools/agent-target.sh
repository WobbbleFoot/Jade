#!/usr/bin/env bash
# TOOLING-2 (owner, 2026-11-30): point this agent worktree's cargo builds at a persistent
# per-agent target dir, so a new dispatch reuses the agent's last build instead of compiling from
# scratch (measured: core test build 477 s CPU in a fresh target, 110 s reusing a warm one after a
# one-line core change; cargo's fingerprints don't depend on the worktree path).
#
#   tools/agent-target.sh <agent>     # once, in the agent worktree, before any cargo command
#
# It writes an untracked .cargo/config.toml at the worktree root (hidden by `/.cargo/` in
# .git/info/exclude). Cargo merges it with the repo root's machine-local config, so only
# target-dir changes; the wrapper, mold, jobs and profiles still come from the root file.
#
# Slots: <agent>, then <agent>-2 and <agent>-3 while another live worktree holds the first (a
# parked PARTIAL plus a fix agent). Two worktrees never share a target dir, so neither replaces
# test binaries the other is running or overwrites its nextest JUnit report. A slot is free once
# its owner worktree is gone. With no free slot the worktree keeps its own target/, and only
# while /home has 20 G free (tools/disk-guard.sh ensure; exit 4 otherwise, DISK-GUARD).
# Disk: a slot over JADE_TARGET_MAX_GB (default 8) starts empty; while all slots together exceed
# JADE_TARGET_TOTAL_GB (default 40), free slots are deleted, least recently claimed first.
set -euo pipefail

agent=${1:-}
[[ "$agent" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "usage: tools/agent-target.sh <agent> (lowercase name)" >&2; exit 2; }

root=$(git rev-parse --show-toplevel)
# The main checkout's .cargo/config.toml is the machine-local config itself: never touch it.
if [ "$(git rev-parse --path-format=absolute --git-dir)" = "$(git rev-parse --path-format=absolute --git-common-dir)" ]; then
  echo "agent-target: $root is the main checkout, not an agent worktree; nothing written" >&2
  exit 3
fi
cfg="$root/.cargo/config.toml"
marker="# Written by tools/agent-target.sh"
if [ -e "$cfg" ] && ! grep -qF "$marker" "$cfg"; then
  echo "agent-target: $cfg exists and was not written by this script; nothing changed" >&2
  exit 3
fi

base=${JADE_TARGET_BASE:-$HOME/.cache/jade-target}
max_kb=$((${JADE_TARGET_MAX_GB:-8} * 1024 * 1024))
total_kb=$((${JADE_TARGET_TOTAL_GB:-40} * 1024 * 1024))
mkdir -p "$base"
exec 9>"$base/.lock"
flock 9 # one claim at a time

owner_of() { cat "$1.owner" 2>/dev/null || true; }
claimable() { local o; o=$(owner_of "$1"); [ -z "$o" ] || [ "$o" = "$root" ] || [ ! -d "$o" ]; }
unused() { local o; o=$(owner_of "$1"); [ -z "$o" ] || [ ! -d "$o" ]; }

slot=""
for s in "$base/$agent" "$base/$agent-2" "$base/$agent-3"; do
  if claimable "$s"; then slot=$s; break; fi
done
if [ -z "$slot" ]; then
  echo "agent-target: WARNING every $agent slot is held by a live worktree; $root keeps its own target/ (uncapped)" >&2
  # DISK-GUARD (R55): a private target/ is ~6 G per agent; stop before it fills /home.
  if ! bash "$(dirname "${BASH_SOURCE[0]}")/disk-guard.sh" ensure "${JADE_PRIVATE_TARGET_MIN_GB:-20}"; then
    echo "agent-target: not enough free disk for a private target/; run tools/disk-guard.sh reclaim, or ask the master" >&2
    exit 4
  fi
  exit 0
fi
echo "$root" >"$slot.owner"

if [ -d "$slot" ] && [ "$(du -sk "$slot" | cut -f1)" -gt "$max_kb" ]; then
  echo "agent-target: $slot is over ${JADE_TARGET_MAX_GB:-8} GB; starting it empty"
  rm -rf "$slot"
fi
while [ "$(du -sk "$base" | cut -f1)" -gt "$total_kb" ]; do
  victim=""
  while IFS= read -r f; do # newest claim first, so the last unused one is the oldest
    d=${f%.owner}
    [ "$d" = "$slot" ] && continue
    if unused "$d"; then victim=$d; fi
  done < <(ls -t "$base"/*.owner 2>/dev/null)
  [ -n "$victim" ] || break
  echo "agent-target: all slots over ${JADE_TARGET_TOTAL_GB:-40} GB; deleting unused $victim"
  rm -rf "$victim" "$victim.owner"
done

mkdir -p "$root/.cargo"
cat >"$cfg" <<EOF
$marker (TOOLING-2). Untracked: /.cargo/ is in .git/info/exclude.
# Cargo merges this with the repo root's machine-local config; only target-dir changes here.
[build]
target-dir = "$slot"
EOF
echo "agent-target: $root builds into $slot"
