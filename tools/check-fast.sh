#!/usr/bin/env bash
# `just check-fast`: the per-commit check (owner CI speed policy, 2026-11-29). It checks only what
# you touched, compared with origin/main plus your uncommitted and untracked files:
#   Rust: cargo fmt --check, clippy -D warnings (all features) and nextest for the touched crates
#         and every crate that depends on them (the whole workspace when Cargo.toml, Cargo.lock or
#         a lint config changed)
#   App:  eslint + prettier on the touched files, tsc, and `vitest related` for touched sources
#         (everything when a manifest or config changed)
# It selects exactly as the quick gate does (tools/gates/lib.sh), and a check that already passed
# on this exact tree, toolchain and environment is not run again; the quick gate before a report
# reuses these passes too (TEST-OPT C; GATES_NO_REUSE=1 turns reuse off).
# Playwright and the full suites run on main in CI (`just check` still runs everything).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
# DISK-GUARD-2 (R55): stop before a build fills /home. JADE_DISK_MIN_GB=0 turns it off; CI skips it
# (its runners are small and thrown away). Self-test: tools/gates/tests/disk_min.sh.
if [ -z "${CI:-}" ] && [ "${JADE_DISK_MIN_GB:-15}" -gt 0 ]; then
  bash tools/disk-guard.sh ensure "${JADE_DISK_MIN_GB:-15}" || exit 1
fi

base=$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main)
# -z and quotePath=false: non-ASCII names come out as real paths (same as tools/ci/changed-paths.sh).
mapfile -d "" -t changed < <(
  {
    git -c core.quotePath=false diff --name-only --no-renames -z "$base"
    git -c core.quotePath=false diff --name-only --no-renames -z --cached
    git -c core.quotePath=false ls-files -z --others --exclude-standard
  } | sort -zu
)
if [ ${#changed[@]} -eq 0 ]; then
  echo "check-fast: nothing changed since $(git rev-parse --short "$base")"
  exit 0
fi

export GATE_PATHS="${changed[*]}" GATE_LEVEL=quick GATE_ID=check-fast
# shellcheck source=gates/lib.sh
source tools/gates/lib.sh
step() { printf '\n== %s\n' "$*"; }
# The commands are the quick gate's, word for word: a pass is reused only for the same command
# (lib.sh run_once / stamp_begin), so the gate after a commit reuses these.

if rust_changed; then
  step "cargo fmt --check"
  cargo fmt --all --check
  pkgs=$(touched_packages)
  step "clippy $pkgs"
  # shellcheck disable=SC2086
  run_once - cargo clippy $pkgs --all-targets --all-features -- -D warnings
fi
if rust_tests_changed; then
  pkgs=$(touched_packages)
  step "nextest $pkgs"
  # shellcheck disable=SC2086
  run_once - cargo nextest run $pkgs --tests --no-tests=pass --no-fail-fast
fi

if app_changed; then
  app_lint_selection
  if $APP_LINT_ALL; then
    step "eslint (config changed: all)"
    run_once - pnpm -C app lint
    step "prettier --check (config changed: all)"
    pnpm -C app format:check
  else
    if [ ${#APP_LINT[@]} -gt 0 ]; then
      step "eslint (${#APP_LINT[@]} paths)"
      run_once - pnpm -C app exec eslint --max-warnings 0 --no-warn-ignored "${APP_LINT[@]}"
    fi
    if [ ${#APP_FMT[@]} -gt 0 ]; then
      step "prettier --check (${#APP_FMT[@]} paths)"
      pnpm -C app exec prettier --check --ignore-unknown "${APP_FMT[@]}"
    fi
  fi
  step "tsc"
  run_once - pnpm -C app typecheck
fi
# Also for a file under app/src-tauri that a Vitest test reads (lib.sh app_tests_changed).
if app_tests_changed; then
  vitest_selection
  if [ ${#VITEST_ARGS[@]} -gt 0 ]; then
    step "vitest ${VITEST_ARGS[*]:0:1} (${#VITEST_ARGS[@]} args)"
    run_once - pnpm -C app exec vitest "${VITEST_ARGS[@]}" --reporter=default --reporter=json --outputFile.json="$LOGDIR/vitest.json"
  fi
fi

printf '\ncheck-fast: OK (%d changed files). Playwright and the full suites run on main in CI.\n' "${#changed[@]}"
