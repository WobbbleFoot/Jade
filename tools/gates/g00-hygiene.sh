#!/usr/bin/env bash
# G0 Hygiene: fmt, clippy -D warnings (covers unwrap/expect/todo/unimplemented/dbg via workspace
# lints), ESLint (no console.log), tsc, Prettier.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
did=()
if rust_changed; then
  run_logged g0-fmt cargo fmt --all --check || fail "cargo fmt --check"
  run_logged g0-clippy cargo clippy --workspace --all-targets --all-features -- -D warnings || fail "clippy -D warnings"
  did+=(rust)
fi
if app_changed; then
  # Quick level lints only the touched files (owner, 2026-11-30); merge and checkpoint, and so CI,
  # lint everything. Not `eslint --cache`: typed rules read other files' types, which the cache
  # doesn't track (typescript-eslint FAQ). A lint config or manifest change lints everything.
  if [ "$LEVEL" = quick ] && [ -n "$PATHS" ] &&
    ! paths_match '^app/(package\.json|pnpm-lock\.yaml|eslint\.config\.|eslint-rules/|tsconfig)'; then
    lint=()
    for p in $PATHS; do
      p="${p%/}"
      [ -e "$p" ] || continue # deleted
      case "$p" in
        app) lint=(.); break ;;
        app/src-tauri | app/src-tauri/*) ;;
        app/*) if [ -d "$p" ] || [[ "$p" =~ \.(ts|tsx|js|mjs)$ ]]; then lint+=("${p#app/}"); fi ;;
      esac
    done
    if [ ${#lint[@]} -gt 0 ]; then
      # --no-warn-ignored: a touched file ESLint ignores (src/ipc/bindings.ts) is not a warning.
      run_logged g0-eslint pnpm -C app exec eslint --max-warnings 0 --no-warn-ignored "${lint[@]}" || fail "eslint"
    fi
  else
    run_logged g0-eslint pnpm -C app lint || fail "eslint"
  fi
  run_logged g0-tsc pnpm -C app typecheck || fail "tsc --noEmit"
  run_logged g0-prettier pnpm -C app format:check || fail "prettier --check"
  did+=(app)
fi
if paths_match '^tools/gates/'; then
  # The gates' own self-tests (seconds): run_logged and the JUnit reuse check (CI-SPEED).
  run_logged g0-gate-selftests bash -c 'bash tools/gates/tests/run_logged.sh && bash tools/gates/tests/junit_check.sh' || fail "gate self-tests"
  did+=(gates)
fi
[ ${#did[@]} -eq 0 ] && skip "no Rust or app paths changed"
pass "${did[*]}"
