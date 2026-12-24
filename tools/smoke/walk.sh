#!/usr/bin/env bash
# Builds the packaged app and walks through it on a private desktop (README.md).
#   just walk                       build, then walk
#   WALK_BIN=<jade-app> tools/smoke/walk.sh   walk a build that is already there
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
if [ -z "${WALK_BIN:-}" ]; then
  pnpm -C app build
  cargo build -p jade-app --features tauri/custom-protocol --target-dir target/smoke-dist
  WALK_BIN=$PWD/target/smoke-dist/debug/jade-app
fi
export WALK_BIN
# The guard's own tests first: the app does not start when they fail.
node --test --test-concurrency=1 tools/smoke/guard.test.mjs tools/smoke/session.test.mjs
node --test --test-concurrency=1 "$@" tools/smoke/keys.test.mjs tools/smoke/walk.test.mjs tools/smoke/undo.test.mjs tools/smoke/flows.test.mjs tools/smoke/move.test.mjs
