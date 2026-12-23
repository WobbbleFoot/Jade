#!/usr/bin/env bash
# Shared helpers for gate scripts (P00.06). Sourced, not executed. Master-owned.
set -euo pipefail

# `just bindings` sets this to make the bindings drift test write app/src/ipc/bindings.ts. Set during
# a check, the test would repair the file it must judge, so no gate (nor check-fast) runs with it.
# The test itself refuses too when CI or GATE_ID is set. Self-test: tests/gate_id.sh.
if [ -n "${JADE_WRITE_BINDINGS:-}" ]; then
  echo "JADE_WRITE_BINDINGS is set: a check must never write bindings.ts. Unset it (only \`just bindings\` sets it)." >&2
  exit 2
fi

ROOT="$(git rev-parse --show-toplevel)"
METRICS="$ROOT/docs/orchestration/metrics.json"
PROGRESS="$ROOT/docs/PROGRESS.md"
LEVEL="${GATE_LEVEL:-quick}"
PATHS="${GATE_PATHS:-}"   # space-separated changed paths; empty = everything
LOGDIR="${GATE_LOGDIR:-$ROOT/target/gates}"
mkdir -p "$LOGDIR"
RUN_ID="${GATE_RUN_ID:-}"   # one id per run.sh invocation (CI-SPEED: later gates reuse G1's results)
GATES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"   # this file's directory (helpers next to it)
# run.sh sets GATE_ID; a gate script run on its own takes it from its file name (g08-* → G8,
# gnn-* → GN), so pass/skip/fail don't stop at "GATE_ID: unbound variable" (DISK-GUARD-2).
if [ -z "${GATE_ID:-}" ]; then
  case "$(basename "$0")" in
    g0[0-9]-*) GATE_ID="G$(basename "$0" | cut -c3)" ;;
    gnn-*) GATE_ID=GN ;;
    *) GATE_ID=gate ;;
  esac
fi

# Where nextest writes its JUnit report (GATE-JUNIT-TARGETDIR): <store dir>/default/junit.xml.
# The store dir is .config/nextest.toml's [store] dir, relative to the workspace root ($ROOT). It
# does not follow cargo's target dir: with tools/agent-target.sh or CARGO_TARGET_DIR the report
# still lands in the worktree's own target/. GATE_NEXTEST_STORE replaces the store dir for the
# gate self-tests' stubbed nextest only (tests/lanes.sh). Self-test: tests/nextest_junit.sh.
nextest_junit() {
  local store="${GATE_NEXTEST_STORE:-}"
  if [ -z "$store" ]; then
    store=$(python3 -I -c 'import sys, tomllib; print(tomllib.load(open(sys.argv[1], "rb")).get("store", {}).get("dir", "target/nextest"))' \
      "$ROOT/.config/nextest.toml") || return 1
  fi
  case "$store" in /*) ;; *) store="$ROOT/$store" ;; esac
  echo "$store/default/junit.xml"
}

# True if G1 ran suite $1 (nextest | playwright) successfully in this run.sh invocation.
g1_ran() {
  local f="$LOGDIR/g1-run.env"
  [ -n "$RUN_ID" ] && [ -f "$f" ] && grep -qx "RUN_ID=$RUN_ID" "$f" && grep -qx "$1=1" "$f"
}

# Checks, without re-running them, that every test matching the nextest filterset $1 passed in
# G1's JUnit report of this invocation (owner CI speed policy, 2026-11-29). Prints the count on
# success; on failure prints what is missing or failed and returns 1. An empty match fails too.
# With $2 (G1's packages, from g1_subset) it lists and checks only those crates, in the subset report.
junit_passed() {
  local list="$LOGDIR/junit-list-${GATE_ID:-gate}.txt" pkgs="${2:---workspace}" report="$LOGDIR/nextest-junit.xml"
  [ -n "${2:-}" ] && report="$LOGDIR/nextest-junit-subset.xml"
  # --color never: CI sets CARGO_TERM_COLOR=always, and coloured names never match the report.
  # shellcheck disable=SC2086 # pkgs is "-p a -p b" or --workspace
  if ! cargo nextest list $pkgs -E "$1" --message-format oneline --color never >"$list" 2>"$list.err"; then
    cat "$list.err"
    return 1
  fi
  python3 -I "$ROOT/tools/gates/junit_check.py" "$report" "$list"
}

# True when the Rust sources under the given directories define a function whose name contains $1
# (a test, e.g. op_changes_invariant_deck_ops); a mention in a comment does not count (round 2 (a)).
defines_rust_fn() {
  local name="$1"; shift
  grep -rqsE --include='*.rs' "fn [A-Za-z0-9_]*$name" "$@"
}

# How many tests match the filterset $2 in $1 ("-p a -p b" or --workspace). A failed list is a
# failure, never "0 tests" (round 1 SHOULD 4): it prints the list's stderr tail and returns 1.
nextest_count() {
  local out err="$LOGDIR/nextest-list-${GATE_ID:-gate}.err"
  # shellcheck disable=SC2086 # $1 is "-p a -p b" or --workspace, split into words on purpose
  out=$(cargo nextest list $1 -E "$2" --message-format oneline --color never 2>"$err") || { tail -n 20 "$err" >&2; return 1; }
  if [ -z "$out" ]; then echo 0; else grep -c . <<<"$out"; fi
}

# G1's packages ("-p a -p b") when, in this invocation, it ran nextest on a subset: at merge level
# an input-only change (only files some crates' tests read), at quick level the touched crates and
# their dependents; the crates outside it cannot be affected (rdeps.py). Fails when G1 ran no nextest or the whole workspace (then
# `g1_ran nextest` holds). G4 and G5 check their tagged tests there (TEST-OPT-1ab-FOLLOW 3).
g1_subset() {
  local f="$LOGDIR/g1-run.env" pkgs
  g1_ran nextest && return 1
  [ -n "$RUN_ID" ] && [ -f "$f" ] && grep -qx "RUN_ID=$RUN_ID" "$f" || return 1
  pkgs=$(sed -n 's/^nextest_pkgs=//p' "$f" | tail -1)
  [ -n "$pkgs" ] && echo "$pkgs"
}

# Cargo package arguments for the touched crates (quick level: `just check-fast`, the quick gate's
# clippy and nextest): "-p a -p b", or "--workspace" when a workspace-wide file changed, no
# --paths were given, or no path is in a crate. TEST-OPT D (master-approved 2026-12-02): the
# touched crates plus every workspace crate that depends on one of them (tools/gates/rdeps.py),
# so a jade-core change also checks jade-app, jade-cli, jade-sync-server and jade-testkit before a
# report, not only in CI. Falls back to --workspace if cargo metadata fails (fails closed).
touched_packages() {
  [ -z "$PATHS" ] && { echo "--workspace"; return; }
  local p out
  # Build-wide inputs check the whole workspace (master's condition for D, 2026-12-02): any
  # Cargo.toml (a crate's features and dependencies unify across the build), Cargo.lock, the
  # toolchain file, cargo config, lint and format config, and any build script.
  for p in $PATHS; do
    case "${p%/}" in
      Cargo.toml | */Cargo.toml | Cargo.lock | rust-toolchain | rust-toolchain.toml | .cargo | .cargo/* | */.cargo/* | \
        clippy.toml | .clippy.toml | rustfmt.toml | .rustfmt.toml | deny.toml | .config | .config/* | build.rs | */build.rs)
        echo "--workspace"; return ;;
    esac
  done
  local rc=0
  # shellcheck disable=SC2086 # PATHS is a space-separated list by design
  out=$(cd "$ROOT" && cargo metadata --no-deps --offline --format-version 1 2>/dev/null \
    | python3 -I "$GATES_DIR/rdeps.py" --level quick $PATHS) || rc=$?
  [ "$rc" -eq 0 ] || { rdeps_warn "$rc" "checking the whole workspace"; out=""; }
  echo "${out:---workspace}"
}

# Vitest arguments for the touched paths at quick level, in VITEST_ARGS (check-fast and G1 share
# this, so the quick gate can reuse check-fast's pass): all of Vitest when a manifest or config
# changed, `vitest related` on the touched app/src paths plus every whole-tree scan, or nothing
# (empty array) when no app path changed. Self-test: tools/gates/tests/vitest_selection.sh.
vitest_selection() {
  VITEST_ARGS=()
  local p rel=() cfg=false
  for p in $PATHS; do
    case "$p" in
      app/package.json | app/pnpm-lock.yaml | app/vite*.ts | app/vitest*.ts | app/tsconfig*.json | app/src/test/*) cfg=true ;;
      app/src/*) [ -e "$ROOT/$p" ] && rel+=("${p#app/}") ;;
    esac
  done
  if $cfg; then
    VITEST_ARGS=(run)
  elif app_tests_changed; then
    # `vitest related` follows imports only. A test that reads files through node:fs (a whole-tree
    # scan such as design/no-raw-values, a stylesheet such as tokens.css, a file under
    # app/src-tauri) imports nothing it checks, so it is never related to the file it would catch:
    # every Vitest change runs them all (about 14 small files), found by their node:fs import so a
    # new one joins without a list edit (TEST-OPT-1ab-FOLLOW 1, round 1; the BATCH-30 miss).
    # import.meta.glob scans need nothing here: Vite resolves the glob, so they are related.
    local scans
    mapfile -t scans < <(fs_tests)
    rel+=("${scans[@]}")
    [ ${#rel[@]} -gt 0 ] && VITEST_ARGS=(related "${rel[@]}" --run --passWithNoTests)
  fi
  return 0
}

# App lint and format targets at quick level, shared by check-fast and G0 so the quick gate can
# reuse check-fast's ESLint pass (TEST-OPT C). APP_LINT (ESLint) and APP_FMT (Prettier) hold
# paths relative to app/; APP_LINT_ALL=true means "check everything" (a lint/format config or the
# manifest changed, or a bare "app" path). app/src-tauri/ is Rust and never linted here.
app_lint_selection() {
  APP_LINT=(); APP_FMT=(); APP_LINT_ALL=false
  if paths_match '^app/(package\.json|pnpm-lock\.yaml|eslint\.config\.|eslint-rules/|tsconfig|\.prettier)'; then
    APP_LINT_ALL=true; return
  fi
  local p
  for p in $PATHS; do
    p="${p%/}"
    [ -e "$ROOT/$p" ] || continue # deleted
    case "$p" in
      app) APP_LINT_ALL=true; return ;;
      app/src-tauri | app/src-tauri/*) ;;
      app/*)
        if [ -d "$ROOT/$p" ] || [[ "$p" =~ \.(ts|tsx|js|mjs)$ ]]; then APP_LINT+=("${p#app/}"); fi
        APP_FMT+=("${p#app/}") ;;
    esac
  done
}

# --- Result reuse at quick level (TEST-OPT C, master-approved 2026-12-02) ---
# Agents run `just check-fast` before each commit and the quick gate before a report; both ran the
# same tests again on an unchanged tree. A check that passed at quick level is skipped when it is
# asked again with the same inputs. The key covers:
#   - the working tree's content: the tree git would commit from it (tracked, changed, deleted and
#     untracked-but-not-ignored files, with modes), so tools/gates and tools/check-fast.sh are in
#     it too, and a commit in between doesn't matter (check-fast before a commit, the quick gate
#     after it: same key);
#   - the toolchain: rustc -vV, cargo -V, cargo nextest --version, node -v, pnpm -v;
#   - ignored inputs: every .cargo/config(.toml) cargo reads (the machine-local one included),
#     pnpm's install state (app/node_modules/.modules.yaml) and app/.env* (Vite and Vitest load
#     .env.local and .env.<mode>.local, which git ignores);
#   - build and test environment variables (CARGO*, RUST*, NEXTEST_*, JADE_*, VITE_*, VITEST_*,
#     NODE_*, PW_*, GATES_*, TZ, LANG, LANGUAGE, LC_*, CC, CC_*, CFLAGS*, CXX*);
#   - the exact command, so a check run with weaker flags is never reused for a stronger one.
# Merge and checkpoint level (CI, the master's merge gate) never reuse and never record.
# GATES_NO_REUSE=1 turns it off. Stamps live in $LOGDIR/stamps (the newest 200 are kept).
STAMPS="$LOGDIR/stamps"

reuse_enabled() { [ "$LEVEL" = quick ] && [ "${GATES_NO_REUSE:-}" != 1 ]; }

# Content identity of the working tree: the tree `git add -A` would write, built in a throwaway
# copy of the index (GIT_INDEX_FILE), so the real index is never touched. It writes blob and tree
# objects for changed files (harmless: unreferenced objects are pruned by gc). Fails (no reuse) if
# a file can't be read.
worktree_id() {
  (
    cd "$ROOT" || exit 1
    tmp=$(mktemp "${TMPDIR:-/tmp}/gates-index.XXXXXX") || exit 1
    trap 'rm -f "$tmp"' EXIT
    real=$(git rev-parse --path-format=absolute --git-path index) || exit 1
    # -p keeps the real index's mtime: git re-reads a file whose mtime is not older than the
    # index ("racy git"); a fresh mtime on the copy would let a same-second, same-size edit pass
    # as unchanged and reuse a stamp for different content (TEST-OPT-1c-SETUP).
    if [ -f "$real" ]; then cp -p "$real" "$tmp"; else rm -f "$tmp"; fi
    export GIT_INDEX_FILE="$tmp"
    git --no-optional-locks add -A . >/dev/null 2>&1 || exit 1
    tree=$(git write-tree) || exit 1
    echo "tree $tree"
  )
}

# Toolchain, ignored config and environment, computed once per process.
reuse_context() {
  if [ -z "${_REUSE_CONTEXT:-}" ]; then
    _REUSE_CONTEXT=$(
      cd "$ROOT" || exit 1
      { rustc -vV; cargo -V; cargo nextest --version; node -v; pnpm -v; } 2>&1
      d="$ROOT"
      while :; do
        for f in "$d/.cargo/config.toml" "$d/.cargo/config"; do
          [ -f "$f" ] && echo "cfg $f $(sha256sum <"$f" | cut -d' ' -f1)"
        done
        [ "$d" = / ] && break
        d=$(dirname "$d")
      done
      for f in "${CARGO_HOME:-$HOME/.cargo}/config.toml" "$ROOT/app/node_modules/.modules.yaml" "$ROOT"/app/.env "$ROOT"/app/.env.*; do
        [ -f "$f" ] && echo "file $f $(sha256sum <"$f" | cut -d' ' -f1)"
      done
      { env | grep -E '^(CARGO|RUST|NEXTEST_|JADE_|VITE_|VITEST_|NODE_|PW_|GATES_|TZ=|LANG=|LANGUAGE=|LC_|CC=|CC_|CFLAGS|CXX)' \
        | grep -vE '^(PW_PORT|GATES_NO_REUSE)=' | LC_ALL=C sort; } || true
    ) || return 1
  fi
  printf '%s\n' "$_REUSE_CONTEXT"
}

# stamp_begin <command...>: returns 0 when this exact command passed on exactly these inputs (its
# note in STAMP_NOTE); else returns 1 and remembers the key and tree for stamp_pass.
stamp_begin() {
  STAMP_KEY=""; STAMP_TREE=""; STAMP_NOTE=""
  reuse_enabled || return 1
  local ctx
  STAMP_TREE=$(worktree_id) || { STAMP_TREE=""; return 1; }
  ctx=$(reuse_context) || return 1
  STAMP_KEY=$({ printf '%s\n' "$STAMP_TREE" "$ctx"; printf 'cmd'; printf ' %q' "$@"; echo; } | sha256sum | cut -d' ' -f1)
  if [ -f "$STAMPS/$STAMP_KEY" ]; then
    STAMP_NOTE=$(cat "$STAMPS/$STAMP_KEY")
    touch "$STAMPS/$STAMP_KEY"
    echo "reused: '$*' passed on this exact tree, toolchain and environment (stamp ${STAMP_KEY:0:12}; GATES_NO_REUSE=1 runs it again)" >&2
    return 0
  fi
  return 1
}

# stamp_pass [note]: records a pass for the last stamp_begin, unless the tree changed while the
# check ran (then the pass may not hold for the current files).
stamp_pass() {
  local key="${STAMP_KEY:-}" tree
  STAMP_KEY=""
  [ -n "$key" ] || return 0
  tree=$(worktree_id 2>/dev/null) || return 0
  [ "$tree" = "$STAMP_TREE" ] || return 0
  # A stamp that cannot be written only costs a re-run later: never fail the check over it.
  {
    mkdir -p "$STAMPS" &&
      printf '%s\n' "${1:-}" >"$STAMPS/$key.$$" && mv -f "$STAMPS/$key.$$" "$STAMPS/$key"
    # shellcheck disable=SC2012 # stamp names are hex
    ls -t "$STAMPS" | tail -n +201 | while read -r old; do rm -f "$STAMPS/$old"; done
  } 2>/dev/null || true
  return 0
}

# run_once <log-name|-> <command...>: runs the command (through run_logged, or directly with "-"),
# unless it already passed on these exact inputs. One helper for check-fast and G0, so a check's
# command (its stamp key) is the same in both. Sets REUSED=true when it skipped the run.
run_once() {
  local name="$1"; shift
  REUSED=false
  if stamp_begin "$@"; then REUSED=true; return 0; fi
  if [ "$name" = - ]; then "$@" || return 1; else run_logged "$name" "$@" || return 1; fi
  stamp_pass
}

# CI lanes (TEST-OPT A1, owner A-TEST-OPT 1): CI runs the merge-level gates as parallel jobs, each
# one part of them (.github/workflows/ci.yml). GATES_LANE names the part; unset or "all" (local
# runs, `just gates`, the master's merge gate) runs every part, as before.
#   rust-lint   G0's Rust half (fmt, clippy), the gate self-tests and the rename check
#   rust-test   G1 nextest and the ignore/skip counts, G2, G3, G4's security tests, G5
#   app         G0's app half (ESLint, tsc, Prettier), G1 Vitest, G7
#   e2e         G1 Playwright, one shard (GATES_PW_SHARD=i/n), kept as a blob report
#   e2e-report  G1 merges the shards' blob reports (GATES_PW_BLOBS) into one JSON report, then G6
#   policy      G4 without its tests (deny, pnpm audit, gitleaks, CSP), G8
# An unknown lane name is an error (a typo would otherwise run nothing and pass).
GATES_LANES="all rust-lint rust-test app e2e e2e-report policy"
case " $GATES_LANES " in
  *" ${GATES_LANE:-all} "*) ;;
  *) echo "GATES_LANE='${GATES_LANE}' is not one of: $GATES_LANES" >&2; exit 2 ;;
esac
in_lane() {
  local lane="${GATES_LANE:-all}" x
  [ "$lane" = all ] && return 0
  for x in "$@"; do [ "$lane" = "$x" ] && return 0; done
  return 1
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

rust_changed() { paths_match '^crates/' '^app/src-tauri/' '^Cargo\.(toml|lock)$' '\.rs$' '^\.?(clippy|rustfmt)\.toml$' '^deny\.toml$' '^rust-toolchain(\.toml)?$' '^\.cargo/'; }
# Rust sources, or a file outside the crates that a crate's tests read at this level (rdeps.py
# EXTERNAL_INPUTS: the parity fixtures, the sync protocol and self-hosting docs, the deploy kit,
# the legal texts; at merge level also the app sources the CSP test scans, which a UI commit's
# quick gate leaves to CI). Decides whether nextest runs; fmt and clippy follow rust_changed.
# Fails closed: only rdeps.py's "no" (exit 3) means no; a crash or a missing python3 means yes.
rust_tests_changed() {
  rust_changed && return 0
  [ -z "$PATHS" ] && return 0
  local rc=0
  # shellcheck disable=SC2086 # PATHS is a space-separated list by design
  python3 -I "$GATES_DIR/rdeps.py" --inputs-touched --level "$(rdeps_level)" $PATHS 2>/dev/null || rc=$?
  case "$rc" in 0 | 3) ;; *) rdeps_warn "$rc" "running the tests" ;; esac
  [ "$rc" -ne 3 ]
}
rdeps_level() { if [ "$LEVEL" = quick ]; then echo quick; else echo merge; fi; }
# The crates whose tests read the changed external inputs ("-p jade-app"), for a merge-level change
# that touches no Rust source: their tests run, not the whole workspace. "--workspace" if unsure.
input_readers() {
  local out rc=0
  # shellcheck disable=SC2086 # PATHS is a space-separated list by design
  out=$(cd "$ROOT" && cargo metadata --no-deps --offline --format-version 1 2>/dev/null \
    | python3 -I "$GATES_DIR/rdeps.py" --readers --level "$(rdeps_level)" $PATHS) || rc=$?
  # Exit 3 is the answer "no readers" (round 1 SHOULD 9); the whole workspace runs, no warning.
  case "$rc" in 0) ;; 3) out="" ;; *) rdeps_warn "$rc" "checking the whole workspace"; out="" ;; esac
  echo "${out:---workspace}"
}
# A failed rdeps.py (a crash, no python3) fails closed: more is checked, never less. It still says
# so on stderr, so a broken selection doesn't pass as a quiet "everything" (TEST-OPT-1ab-FOLLOW 4).
rdeps_warn() { # exit code, what happens instead
  echo "warning: rdeps.py exited $1 (only 0, and 3 for \"none\", are answers); $2" >&2
}
# `app/src-tauri/` is Rust (owner, 2026-11-30): backend-only changes skip the UI suites. Its
# tauri.conf.json (CSP) and capabilities/ still count as app changes, since they affect what the
# webview can load. Generated bindings live under app/src, so contract changes still run the UI.
# Every Vitest test that reads files by path, as paths relative to app/ (see vitest_selection):
# it imports node:fs (static, require or dynamic import) or calls readdir (round 2 (b)).
fs_tests() {
  (cd "$ROOT/app" 2>/dev/null && grep -rlE --include='*.test.ts' --include='*.test.tsx' \
    "from [\"'](node:)?fs(/promises)?[\"']|(require|import)\\([\"'](node:)?fs(/promises)?[\"']\\)|readdirSync|readdir\\(" src) \
    | LC_ALL=C sort
}
# A changed file under app/src-tauri that a Vitest test reads by path: Rust to app_changed, but a
# Vitest input (plugins/session.test.ts reads src-tauri/src/protocols/plugin_manifest.rs). Found
# by name: a test from fs_tests that mentions "src-tauri" and either the file's path below it
# (round 1 MUST 2) or its directory, for paths built from parts like join("src-tauri", "src",
# "protocols", name) (round 2 (c)). The directory counts quoted or followed by "/", and not when it
# is just "src": every test names that.
tauri_test_input() {
  local p rel dir t tests pats
  mapfile -t tests < <(fs_tests)
  for p in $PATHS; do
    p="${p%/}"
    case "$p" in app/src-tauri) rel="" ;; app/src-tauri/*) rel="${p#app/src-tauri/}" ;; *) continue ;; esac
    pats=(-e "$rel")
    dir=$(dirname "$rel")
    if [ "$dir" != . ] && [ "$dir" != src ]; then
      for d in "$dir" "${dir##*/}"; do pats+=(-e "\"$d\"" -e "'$d'" -e "$d/"); done
    fi
    for t in "${tests[@]}"; do
      grep -qF "src-tauri" "$ROOT/app/$t" && grep -qF "${pats[@]}" "$ROOT/app/$t" && return 0
    done
  done
  return 1
}
# Vitest has work: an app change, or a file under app/src-tauri that a Vitest test reads.
app_tests_changed() { app_changed || tauri_test_input; }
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
    if grep -qE '^ *(FAIL|--- STD(OUT|ERR))' "$log"; then
      echo "---- $name failed (first failure + last 40 lines of $log) ----" >&2
      # nextest prints each failure as "FAIL ..." then its STDOUT/STDERR (panic message included).
      awk '/^ *(FAIL|--- STD(OUT|ERR))/ {on=1} on {print; if (++n>=400) exit}' "$log" >&2
    else
      # Not nextest (cargo deny, ESLint, tsc...): the first error lines with a little context, so
      # a long report (deny's dependency trees) can't push the error itself out of view.
      echo "---- $name failed (first errors + last 40 lines of $log) ----" >&2
      grep -m 20 -iE -A 6 '(^|[^a-z_])(error|fail(ed|ure)?|panicked)([^a-z]|$)' "$log" | head -n 160 >&2 || true
    fi
    echo "---- tail ----" >&2
    tail -n 40 "$log" >&2
  fi
  return 1
}

# Runs a command as CI's G0 lane would see gh (IMPACT-TESTS-NO-GH): no login (an empty
# GH_CONFIG_DIR, every gh token variable empty) and an empty XDG_CACHE_HOME, so a cached
# shadow-status READY verdict can't help either. Locally gh is logged in, so a test that forgot
# its gh stub passed here and failed on CI (red main, run 47473518746). PATH is kept: tests put
# their own gh stub first. Returns the command's exit code. The subshell owns the temp dir and
# removes it on any exit, Ctrl-C and TERM included (IMPACT-TESTS-NO-GH-b). Self-test: tests/no_gh.sh.
run_without_gh() {
  (
    tmp="$(mktemp -d)"
    trap 'rm -rf -- "$tmp"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    mkdir -p "$tmp/gh" "$tmp/cache"
    export GH_CONFIG_DIR="$tmp/gh" XDG_CACHE_HOME="$tmp/cache"
    export GH_TOKEN="" GITHUB_TOKEN="" GH_ENTERPRISE_TOKEN="" GITHUB_ENTERPRISE_TOKEN=""
    "$@"
  )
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
