#!/usr/bin/env bash
# `just check-fast`: the per-commit check (owner CI speed policy, 2026-11-29). It checks only what
# you touched, compared with origin/main plus your uncommitted and untracked files:
#   Rust: cargo fmt --check, clippy -D warnings and nextest for the touched crates
#         (the whole workspace when Cargo.toml, Cargo.lock or a lint config changed)
#   App:  eslint + prettier on the touched files, tsc, and `vitest related` for touched sources
#         (all of Vitest when a manifest or config changed)
# Playwright and the full suites run once, at merge, in CI (`just check` still runs everything).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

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

if rust_changed; then
  pkgs=$(touched_packages)
  step "cargo fmt --check"
  cargo fmt --all --check
  step "clippy $pkgs"
  # shellcheck disable=SC2086
  cargo clippy $pkgs --all-targets -- -D warnings
  step "nextest $pkgs"
  # shellcheck disable=SC2086
  cargo nextest run $pkgs --no-tests=pass
fi

if app_changed; then
  lint=(); src=(); cfg=false
  for p in "${changed[@]}"; do
    [ -e "$p" ] || continue # deleted
    case "$p" in
      app/package.json | app/pnpm-lock.yaml | app/vite*.ts | app/vitest*.ts | app/tsconfig*.json | app/eslint.config.* | app/src/test/*) cfg=true ;;
    esac
    case "$p" in
      app/src/*.ts | app/src/*.tsx) lint+=("${p#app/}"); src+=("${p#app/}") ;;
      app/e2e/*.ts | app/*.ts | app/*.mjs) lint+=("${p#app/}") ;;
      app/*) [[ "$p" =~ \.(css|json|md|html)$ ]] && lint+=("${p#app/}") ;;
    esac
  done
  ts=(); for f in "${lint[@]}"; do [[ "$f" =~ \.(ts|tsx|mjs)$ ]] && ts+=("$f"); done
  if [ ${#ts[@]} -gt 0 ]; then
    step "eslint (${#ts[@]} files)"
    pnpm -C app exec eslint --max-warnings 0 --no-warn-ignored "${ts[@]}"
  fi
  if [ ${#lint[@]} -gt 0 ]; then
    step "prettier --check (${#lint[@]} files)"
    pnpm -C app exec prettier --check --ignore-unknown "${lint[@]}"
  fi
  step "tsc"
  pnpm -C app typecheck
  if $cfg; then
    step "vitest (config changed: all)"
    pnpm -C app exec vitest run
  elif [ ${#src[@]} -gt 0 ]; then
    step "vitest related (${#src[@]} files)"
    pnpm -C app exec vitest related "${src[@]}" --run --passWithNoTests
  fi
fi

printf '\ncheck-fast: OK (%d changed files). Playwright and the full suites run at merge in CI.\n' "${#changed[@]}"
