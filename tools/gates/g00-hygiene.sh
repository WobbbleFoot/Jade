#!/usr/bin/env bash
# G0 Hygiene: fmt, clippy -D warnings (covers unwrap/expect/todo/unimplemented/dbg via workspace
# lints), ESLint (no console.log), tsc, Prettier, and the JADE-RENAME --check.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
did=()
reused=()
# once <log-name> <command...>: lib.sh run_once (TEST-OPT C), noting a reused check for the summary.
once() { run_once "$@" || return 1; if $REUSED; then reused+=("${1#g0-}"); fi; }
# CI lanes (lib.sh in_lane, TEST-OPT A1): the rust-lint job runs the Rust half, the self-tests and
# the rename check; the app job runs the app half. Locally (no GATES_LANE) all of it runs.
if in_lane rust-lint && rust_changed; then
  run_logged g0-fmt cargo fmt --all --check || fail "cargo fmt --check"
  # Quick level with --paths: the touched crates and every crate that depends on them (TEST-OPT D),
  # with the same arguments as check-fast. Merge and checkpoint level: the whole workspace.
  pkgs="--workspace"; [ "$LEVEL" = quick ] && [ -n "$PATHS" ] && pkgs=$(touched_packages)
  # shellcheck disable=SC2086
  once g0-clippy cargo clippy $pkgs --all-targets --all-features -- -D warnings || fail "clippy -D warnings"
  did+=(rust)
fi
if in_lane app && app_changed; then
  # Quick level lints and format-checks only the touched files (owner, 2026-11-30); merge and
  # checkpoint, and so CI, check everything. Not `eslint --cache`: typed rules read other files'
  # types, which the cache doesn't track (typescript-eslint FAQ). Prettier is per file, so
  # touched-only is exact for it. A lint/format config or manifest change checks everything
  # (app_lint_selection in lib.sh, shared with check-fast).
  all=true
  if [ "$LEVEL" = quick ] && [ -n "$PATHS" ]; then app_lint_selection; $APP_LINT_ALL || all=false; fi
  if ! $all; then
    if [ ${#APP_LINT[@]} -gt 0 ]; then
      # --no-warn-ignored: a touched file ESLint ignores (src/ipc/bindings.ts) is not a warning.
      once g0-eslint pnpm -C app exec eslint --max-warnings 0 --no-warn-ignored "${APP_LINT[@]}" || fail "eslint"
    fi
    once g0-tsc pnpm -C app typecheck || fail "tsc --noEmit"
    if [ ${#APP_FMT[@]} -gt 0 ]; then
      # --ignore-unknown skips file types Prettier can't parse; .prettierignore'd files pass silently.
      run_logged g0-prettier pnpm -C app exec prettier --check --ignore-unknown "${APP_FMT[@]}" || fail "prettier --check"
    fi
  else
    once g0-eslint pnpm -C app lint || fail "eslint"
    once g0-tsc pnpm -C app typecheck || fail "tsc --noEmit"
    run_logged g0-prettier pnpm -C app format:check || fail "prettier --check"
  fi
  did+=(app)
fi
if in_lane rust-lint && paths_match '^tools/gates/' '^tools/agent-target\.sh$' '^\.github/workflows/ci\.yml$' '^tools/ci/apt-install\.sh$' '^\.github/actions/linux-setup/'; then
  # The gates' own self-tests (seconds): run_logged, the JUnit reuse check (CI-SPEED) and the
  # per-agent target dir slots (TOOLING-2), quick-level reuse and crate selection (TEST-OPT C, D) and the CI lanes (A1).
  run_logged g0-gate-selftests bash -c 'bash tools/gates/tests/run_logged.sh && bash tools/gates/tests/junit_check.sh && bash tools/gates/tests/nextest_junit.sh && bash tools/gates/tests/agent_target.sh && bash tools/disk-guard.test.sh && bash tools/gates/tests/disk_min.sh && bash tools/gates/tests/g06_visual.sh && bash tools/gates/tests/gate_id.sh && bash tools/gates/tests/changed_paths.sh && bash tools/gates/tests/audit_offline.sh && bash tools/gates/tests/reuse.sh && bash tools/gates/tests/touched_packages.sh && bash tools/gates/tests/vitest_selection.sh && bash tools/gates/tests/lanes.sh && bash tools/gates/tests/ci_fanout.sh && bash tools/gates/tests/run_paths.sh && bash tools/gates/tests/apt_install.sh && bash tools/gates/tests/playwright_deps.sh && bash tools/gates/tests/no_gh.sh' || fail "gate self-tests"
  did+=(gates)
fi
# `/?$`: paths_match gives a deleted file a trailing slash (round 1 SHOULD 7). Stylesheets and
# app/src-tauri files are inputs some of those tests read (round 2 (d)).
if in_lane app && paths_match '^app/src/.*\.test\.tsx?/?$' '\.css/?$' '^app/src-tauri/'; then
  # The fs-reading tests are found by name (lib.sh fs_tests: tests that import node:fs).
  # A scan test edited so it no longer matches would drop out of every quick gate unnoticed; the
  # self-test names the ones that must stay selected (TEST-OPT-1ab-FOLLOW 1). Seconds, no build.
  run_logged g0-scan-selection bash tools/gates/tests/vitest_selection.sh || fail "whole-tree scan selection"
  did+=(scans)
fi
# The Playwright test-impact selector's and recorder's own tests (TEST-OPT B; seconds, needs
# app/node_modules for the TypeScript parser and Playwright).
# run_without_gh: CI's G0 lane has no gh login, so these run with gh cut off here too (red main,
# run 47473518746). Any future self-test that touches gh must also run through run_without_gh.
if in_lane app && paths_match '^tools/impact/' '^app/e2e/impact\.ts$'; then
  run_logged g0-impact-tests run_without_gh node --test tools/impact/select.test.mjs tools/impact/probe.test.mjs tools/impact/recorder.test.mjs tools/impact/shadow-status.test.mjs tools/impact/e2e-affected.test.mjs || fail "impact tests"
  did+=(impact)
fi
# JADE-RENAME (A-NAME-JADE): the old product name must not come back anywhere, so --check scans the
# whole tree at every level (a few seconds). The script's own unit tests run when it changes.
if in_lane rust-lint; then
  run_logged g0-rename-check python3 -B -I tools/rename/jade_rename.py --check || fail "jade_rename --check"
  if paths_match '^tools/rename/' '^tools/gates/'; then
    run_logged g0-rename-tests python3 -B -I -m unittest discover -s tools/rename -p 'test_*.py' || fail "rename unit tests"
  fi
  did+=(rename)
fi
[ ${#reused[@]} -gt 0 ] && did+=("(reused: ${reused[*]})")
pass "${did[*]}"
