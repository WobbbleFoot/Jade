#!/usr/bin/env bash
# DISK-GUARD (R55, owner-approved 2026-12-04): keep /home from filling with Rust build output.
#
#   tools/disk-guard.sh status        free GB on /home and /tmp, the 10 biggest target dirs
#   tools/disk-guard.sh ensure <GB>   exit 1 when /home has less than <GB> free
#   tools/disk-guard.sh reclaim       delete idle build output (below) and keep a 4 G ballast file
#   tools/disk-guard.sh watch [GB]    df only (cheap, for a 2-min timer): under GB (default 10)
#                                     free, run reclaim, and warn on the desktop if still under
#
# reclaim deletes only build output:
#   a. target/ of .claude/worktrees/agent-a* worktrees idle for 60 min (no file change outside
#      target/ and node_modules/, and no process running inside the worktree);
#   b. ~/.cache/jade-target/<slot> and its .owner when the owner worktree is gone or idle for 2 h;
#   c. .claude/integ/target over 15 G when nothing runs in .claude/integ (criterion/ is kept).
# It never touches apple-designer*, assistant-*, helper-*, test-opt*, repo-rename-*, the main checkout,
# node_modules, or anything outside those target dirs. Self-test: tools/disk-guard.test.sh.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=${DG_REPO:-$(dirname "$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)")}
worktrees=${DG_WORKTREES:-$repo/.claude/worktrees}
integ=${DG_INTEG:-$repo/.claude/integ}
slots=${DG_SLOTS:-${JADE_TARGET_BASE:-$HOME/.cache/jade-target}}
ballast=${DG_BALLAST:-$HOME/.cache/jade-ballast}
ballast_mb=${DG_BALLAST_MB:-4096}
fs=${DG_FS:-/home}
idle_min=${DG_IDLE_MIN:-60}
slot_idle_min=${DG_SLOT_IDLE_MIN:-120}
integ_max_gb=${DG_INTEG_MAX_GB:-15}

free_gb() { if [ -n "${DG_FREE_GB:-}" ]; then echo "$DG_FREE_GB"; else df -P -BG "${1:-$fs}" | awk 'NR==2 {print $4+0}'; fi; }
kb() { du -sk "$1" 2>/dev/null | cut -f1; }
excluded() { case $(basename "$1") in apple-designer* | assistant-* | helper-* | test-opt* | repo-rename-*) return 0 ;; esac; return 1; }
busy() { # a process (cargo, a gate, a dev server) has its cwd inside $1
  local p c
  for p in /proc/[0-9]*; do
    c=$(readlink "$p/cwd" 2>/dev/null) || continue
    case "$c/" in "$1"/*) return 0 ;; esac
  done
  return 1
}
idle() { # $1 worktree, $2 minutes: no change outside target/ and node_modules/, nothing running
  [ -d "$1" ] || return 0
  busy "$1" && return 1
  [ -z "$(find "$1" -mindepth 1 \( -path "$1/target" -o -name node_modules -o -name .git \) -prune -o -mmin "-$2" -print -quit 2>/dev/null)" ]
}
freed=0
remove() { # $1: a build-output path; anything else is refused
  case "$1" in
    "$worktrees"/agent-a*/target | "$slots"/?* | "$integ"/target/?*) ;;
    *) echo "disk-guard: refusing to delete $1" >&2; return 1 ;;
  esac
  local k; k=$(kb "$1"); freed=$((freed + ${k:-0}))
  echo "disk-guard: deleting $1 ($((${k:-0} / 1024)) MB)"
  rm -rf "$1"
}

reclaim() {
  if [ "$(free_gb)" -lt 5 ] && [ -e "$ballast" ]; then
    echo "disk-guard: under 5 G free; deleting ballast $ballast"; rm -f "$ballast"
  fi
  local w s o
  for w in "$worktrees"/agent-a*/; do
    w=${w%/}
    if [ -d "$w/target" ] && idle "$w" "$idle_min"; then remove "$w/target"; fi
  done
  if [ -d "$slots" ]; then
    exec 9>"$slots/.lock"; flock 9 # never race an agent-target.sh claim
    for o in "$slots"/*.owner; do
      [ -e "$o" ] || continue
      s=${o%.owner}; w=$(cat "$o" 2>/dev/null || true)
      if [ -n "$w" ] && excluded "$w"; then continue; fi
      if [ -z "$w" ] || [ ! -d "$w" ] || idle "$w" "$slot_idle_min"; then
        if [ -e "$s" ]; then remove "$s"; fi
        rm -f "$o"
      fi
    done
    exec 9>&-
  fi
  if [ -d "$integ/target" ] && [ "$(kb "$integ/target")" -gt $((integ_max_gb * 1024 * 1024)) ] && ! busy "$integ"; then
    for s in "$integ"/target/*; do
      if [ -e "$s" ] && [ "$(basename "$s")" != criterion ]; then remove "$s"; fi
    done
  fi
  echo "disk-guard: freed $((freed / 1024)) MB; $(free_gb) G free on $fs"
  if [ "$(free_gb)" -gt 30 ] && [ ! -e "$ballast" ]; then
    mkdir -p "$(dirname "$ballast")"
    fallocate -l "${ballast_mb}M" "$ballast" && echo "disk-guard: ballast $ballast (${ballast_mb} MB) in place"
  fi
}

notify() { # desktop warning; DG_NOTIFY_LOG (tests) collects it instead
  if [ -n "${DG_NOTIFY_LOG:-}" ]; then echo "$*" >>"$DG_NOTIFY_LOG"
  elif command -v notify-send >/dev/null; then notify-send -u critical "Disk almost full" "$*" || true
  fi
}

case ${1:-} in
  status)
    echo "free: $(free_gb) G on $fs, $(free_gb /tmp) G on /tmp"
    for d in "$repo/target" "$integ/target" "$worktrees"/*/target "$slots"/*/; do if [ -d "$d" ]; then du -sh "${d%/}" 2>/dev/null || true; fi; done |
      sort -rh | head -10 ;;
  ensure)
    [[ "${2:-}" =~ ^[0-9]+$ ]] || { echo "usage: disk-guard.sh ensure <GB>" >&2; exit 2; }
    f=$(free_gb)
    [ "$f" -ge "$2" ] || { echo "disk-guard: only $f G free on $fs, need $2 G; run tools/disk-guard.sh reclaim" >&2; exit 1; } ;;
  reclaim) reclaim ;;
  watch)
    min=${2:-10}
    [[ "$min" =~ ^[0-9]+$ ]] || { echo "usage: disk-guard.sh watch [GB]" >&2; exit 2; }
    [ "$(free_gb)" -lt "$min" ] || exit 0
    reclaim
    f=$(free_gb)
    if [ "$f" -lt "$min" ]; then notify "Only $f G free on $fs after disk-guard reclaim. Run tools/disk-guard.sh status."; fi ;;
  *) echo "usage: tools/disk-guard.sh status | ensure <GB> | reclaim | watch [GB]" >&2; exit 2 ;;
esac
