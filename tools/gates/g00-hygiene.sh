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
  run_logged g0-eslint pnpm -C app lint || fail "eslint"
  run_logged g0-tsc pnpm -C app typecheck || fail "tsc --noEmit"
  run_logged g0-prettier pnpm -C app format:check || fail "prettier --check"
  did+=(app)
fi
[ ${#did[@]} -eq 0 ] && skip "no Rust or app paths changed"
pass "${did[*]}"
