#!/usr/bin/env bash
# G0 Hygiene: fmt, clippy -D warnings (covers unwrap/expect/todo/unimplemented/dbg via workspace
# lints), ESLint (no console.log), tsc, Prettier, and the JADE-RENAME --check.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
did=()
if rust_changed; then
  run_logged g0-fmt cargo fmt --all --check || fail "cargo fmt --check"
  run_logged g0-clippy cargo clippy --workspace --all-targets --all-features -- -D warnings || fail "clippy -D warnings"
  did+=(rust)
fi
if app_changed; then
  # Quick level lints and format-checks only the touched files (owner, 2026-11-30); merge and
  # checkpoint, and so CI, check everything. Not `eslint --cache`: typed rules read other files'
  # types, which the cache doesn't track (typescript-eslint FAQ). Prettier is per file, so
  # touched-only is exact for it. A lint/format config or manifest change checks everything.
  if [ "$LEVEL" = quick ] && [ -n "$PATHS" ] &&
    ! paths_match '^app/(package\.json|pnpm-lock\.yaml|eslint\.config\.|eslint-rules/|tsconfig|\.prettier)'; then
    lint=(); fmt=()
    for p in $PATHS; do
      p="${p%/}"
      [ -e "$p" ] || continue # deleted
      case "$p" in
        app) lint=(.); fmt=(.); break ;;
        app/src-tauri | app/src-tauri/*) ;;
        app/*)
          if [ -d "$p" ] || [[ "$p" =~ \.(ts|tsx|js|mjs)$ ]]; then lint+=("${p#app/}"); fi
          fmt+=("${p#app/}") ;;
      esac
    done
    if [ ${#lint[@]} -gt 0 ]; then
      # --no-warn-ignored: a touched file ESLint ignores (src/ipc/bindings.ts) is not a warning.
      run_logged g0-eslint pnpm -C app exec eslint --max-warnings 0 --no-warn-ignored "${lint[@]}" || fail "eslint"
    fi
    run_logged g0-tsc pnpm -C app typecheck || fail "tsc --noEmit"
    if [ ${#fmt[@]} -gt 0 ]; then
      # --ignore-unknown skips file types Prettier can't parse; .prettierignore'd files pass silently.
      run_logged g0-prettier pnpm -C app exec prettier --check --ignore-unknown "${fmt[@]}" || fail "prettier --check"
    fi
  else
    run_logged g0-eslint pnpm -C app lint || fail "eslint"
    run_logged g0-tsc pnpm -C app typecheck || fail "tsc --noEmit"
    run_logged g0-prettier pnpm -C app format:check || fail "prettier --check"
  fi
  did+=(app)
fi
if paths_match '^tools/gates/' '^tools/agent-target\.sh$'; then
  # The gates' own self-tests (seconds): run_logged, the JUnit reuse check (CI-SPEED) and the
  # per-agent target dir slots (TOOLING-2).
  run_logged g0-gate-selftests bash -c 'bash tools/gates/tests/run_logged.sh && bash tools/gates/tests/junit_check.sh && bash tools/gates/tests/agent_target.sh && bash tools/gates/tests/changed_paths.sh && bash tools/gates/tests/audit_offline.sh' || fail "gate self-tests"
  did+=(gates)
fi
# JADE-RENAME (A-NAME-JADE): the old product name must not come back anywhere, so --check scans the
# whole tree at every level (a few seconds). The script's own unit tests run when it changes.
run_logged g0-rename-check python3 -B -I tools/rename/jade_rename.py --check || fail "jade_rename --check"
if paths_match '^tools/rename/' '^tools/gates/'; then
  run_logged g0-rename-tests python3 -B -I -m unittest discover -s tools/rename -p 'test_*.py' || fail "rename unit tests"
fi
did+=(rename)
pass "${did[*]}"
