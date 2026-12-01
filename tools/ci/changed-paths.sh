#!/usr/bin/env bash
# Which paths a CI run gates (CI-SPEED, owner 2026-11-29). Writes, for $GITHUB_OUTPUT:
#   full=true|false     true: run every gate unfiltered (no --paths)
#   paths=<list>        space-separated changed paths (used when full=false)
# Inputs (env): EVENT (github.event_name), BASE_SHA (PR base), BEFORE (push: previous tip).
# A change to the pipeline itself (workflow, gates, CI scripts, nextest or Cargo config, the
# toolchain or the justfile) runs everything: otherwise a CI change would test nothing.
set -euo pipefail

range=""
case "${EVENT:-}" in
  pull_request) range="${BASE_SHA:?}...HEAD" ;;
  push)
    if [ -n "${BEFORE:-}" ] && ! [[ "$BEFORE" =~ ^0+$ ]] && git cat-file -e "${BEFORE}^{commit}" 2>/dev/null; then
      range="$BEFORE..HEAD"
    fi
    ;;
esac
if [ -z "$range" ]; then
  echo "full=true"
  echo "paths="
  exit 0
fi

# -z and quotePath=false: a non-ASCII name must come out as its real path, not "na\303\257ve.rs".
mapfile -d "" -t files < <(git -c core.quotePath=false diff --name-only -z "$range")
full=false
for f in "${files[@]}"; do
  case "$f" in
    .github/* | tools/gates/* | tools/ci/* | .config/* | Cargo.toml | Cargo.lock | rust-toolchain.toml | justfile) full=true ;;
  esac
done
[ ${#files[@]} -eq 0 ] && full=true
echo "full=$full"
echo "paths=${files[*]}"
