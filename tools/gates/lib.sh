#!/usr/bin/env bash
# Shared helpers for gate scripts (P00.06). Sourced, not executed. Master-owned.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
METRICS="$ROOT/docs/orchestration/metrics.json"
PROGRESS="$ROOT/docs/PROGRESS.md"
LEVEL="${GATE_LEVEL:-quick}"
PATHS="${GATE_PATHS:-}"   # space-separated changed paths; empty = everything
LOGDIR="${GATE_LOGDIR:-$ROOT/target/gates}"
mkdir -p "$LOGDIR"
RUN_ID="${GATE_RUN_ID:-}"   # one id per run.sh invocation (CI-SPEED: later gates reuse G1's results)

# Cargo's target dir (TOOLING-2): CARGO_TARGET_DIR, else an agent worktree's .cargo/config.toml
# target-dir (tools/agent-target.sh), else $ROOT/target (CI and the main checkout). Gate logs stay
# in $LOGDIR, inside the worktree.
cargo_target_dir() {
  local d
  d=$(cd "$ROOT" && cargo metadata --no-deps --offline --format-version 1 2>/dev/null \
    | python3 -I -c 'import json, sys; print(json.load(sys.stdin)["target_directory"])') || d=""
  echo "${d:-$ROOT/target}"
}

# True if G1 ran suite $1 (nextest | playwright) successfully in this run.sh invocation.
g1_ran() {
  local f="$LOGDIR/g1-run.env"
  [ -n "$RUN_ID" ] && [ -f "$f" ] && grep -qx "RUN_ID=$RUN_ID" "$f" && grep -qx "$1=1" "$f"
}

# Checks, without re-running them, that every test matching the nextest filterset $1 passed in
# G1's JUnit report of this invocation (owner CI speed policy, 2026-11-29). Prints the count on
# success; on failure prints what is missing or failed and returns 1. An empty match fails too.
junit_passed() {
  local list="$LOGDIR/junit-list-${GATE_ID:-gate}.txt"
  # --color never: CI sets CARGO_TERM_COLOR=always, and coloured names never match the report.
  if ! cargo nextest list --workspace -E "$1" --message-format oneline --color never >"$list" 2>"$list.err"; then
    cat "$list.err"
    return 1
  fi
  python3 -I "$ROOT/tools/gates/junit_check.py" "$LOGDIR/nextest-junit.xml" "$list"
}

# nextest package arguments for the touched crates: "-p a -p b", or "--workspace" when a
# workspace-wide file changed or no --paths were given (quick level, `just check-fast`).
touched_packages() {
  [ -z "$PATHS" ] && { echo "--workspace"; return; }
  local p pkgs=()
  for p in $PATHS; do
    case "${p%/}" in
      Cargo.toml | Cargo.lock | rust-toolchain.toml | clippy.toml | rustfmt.toml | deny.toml | .config | .config/*)
        echo "--workspace"; return ;;
      crates/core | crates/core/*) pkgs+=(athena-core) ;;
      crates/testkit | crates/testkit/*) pkgs+=(athena-testkit) ;;
      crates/sync-types | crates/sync-types/*) pkgs+=(athena-sync-types) ;;
      crates/sync-server | crates/sync-server/*) pkgs+=(athena-sync-server) ;;
      crates/cli | crates/cli/*) pkgs+=(athena-cli) ;;
      app/src-tauri | app/src-tauri/*) pkgs+=(athena-app) ;;
    esac
  done
  [ ${#pkgs[@]} -eq 0 ] && { echo "--workspace"; return; }
  printf -- '-p %s ' $(printf '%s\n' "${pkgs[@]}" | sort -u)
}

# True if step $1 is ticked in PROGRESS.md (a gate that depends on it becomes active).
step_merged() { grep -qE "^\| \[x\] \| $1 \|" "$PROGRESS"; }

# True if any changed path matches one of the given regexes (or no --paths given).
paths_match() {
  [ -z "$PATHS" ] && return 0
  local p re
  # Normalise: a bare directory (crates/core) must match patterns written as crates/core/.
  for p in $PATHS; do p="${p%/}/"; [ -f "${p%/}" ] && p="${p%/}"; for re in "$@"; do [[ "$p" =~ $re ]] && return 0; done; done
  return 1
}

rust_changed() { paths_match '^crates/' '^app/src-tauri/' '^Cargo\.(toml|lock)$' '\.rs$' '^(clippy|rustfmt|deny)\.toml$'; }
# `app/src-tauri/` is Rust (owner, 2026-11-30): backend-only changes skip the UI suites. Its
# tauri.conf.json (CSP) and capabilities/ still count as app changes, since they affect what the
# webview can load. Generated bindings live under app/src, so contract changes still run the UI.
app_changed() {
  [ -z "$PATHS" ] && return 0
  local p
  for p in $PATHS; do
    p="${p%/}"
    case "$p" in
      app/src-tauri/tauri.conf.json | app/src-tauri/capabilities | app/src-tauri/capabilities/*) return 0 ;;
      app/src-tauri | app/src-tauri/*) ;;
      app | app/*) return 0 ;;
    esac
  done
  return 1
}
core_changed() { paths_match '^crates/core/' '^crates/testkit/' '^Cargo\.lock$'; }

# Runs a command quietly; on failure prints the log (all of it up to 400 lines, else the first
# failing test's output in full plus the last 40 lines). Usage: run_logged name cmd...
run_logged() {
  local name="$1"; shift
  local log="$LOGDIR/$name.log"
  if "$@" >"$log" 2>&1; then return 0; fi
  if [ "$(wc -l <"$log")" -le 400 ]; then
    echo "---- $name failed (full log: $log) ----" >&2
    cat "$log" >&2
  else
    echo "---- $name failed (first failure + last 40 lines of $log) ----" >&2
    # nextest prints each failure as "FAIL ..." then its STDOUT/STDERR (panic message included).
    awk '/^ *(FAIL|--- STD(OUT|ERR))/ {on=1} on {print; if (++n>=400) exit}' "$log" >&2
    echo "---- tail ----" >&2
    tail -n 40 "$log" >&2
  fi
  return 1
}

# Reads a number from metrics.json by jq-like dotted path (python, no jq dependency).
metric() {
  python3 -I -c 'import json,sys
d=json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."): d=d.get(k,{}) if isinstance(d,dict) else {}
print(d if isinstance(d,(int,float)) else "")' "$METRICS" "$1"
}

# Result helpers: print the one-line summary and exit with the right code.
pass() { echo "$GATE_ID PASS${1:+ — $1}"; exit 0; }
skip() { echo "$GATE_ID SKIP (${1:-not yet available})"; exit 0; }
fail() { echo "$GATE_ID FAIL — $1"; exit 1; }

# Playwright worker count: 1 when the machine is loaded (many agents building), else default.
# LOG 2026-11-26: page.goto timeouts under load avg > 16 were the main source of flaky G1/G6 failures.
pw_workers() {
  local load; load=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)
  python3 -I -c 'import sys; print("--workers=1" if float(sys.argv[1]) > 16 else "")' "$load"
}

# True when a failed `pnpm audit` log shows only a network failure: a network error code and no
# advisory. An advisory's own text may say "network" or "fetch failed", so the bare words never
# count, and any severity line or advisory table row means the audit ran (fails closed).
audit_offline() { # log file
  local log="$1"
  grep -qE 'ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN' "$log" || return 1
  grep -qiE '(^|[^a-z])(low|moderate|high|critical)([^a-z]|$).*│|vulnerabilit(y|ies) found|^Severity:' "$log" && return 1
  return 0
}
