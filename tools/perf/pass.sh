#!/usr/bin/env bash
# The speed budgets on the finished app (README.md).
#   tools/perf/pass.sh build     the release app with its frontend, into target/perf (once, any time before)
#   tools/perf/pass.sh           measures; needs a quiet machine, less than 30 minutes
#   tools/perf/pass.sh --dry-run --app <jade-app>   a small collection, to try the script
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
if [ "${1:-}" = build ]; then
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then echo "perf: commit your changes first, the result names a commit" >&2; exit 2; fi
  rm -f target/perf/release/built-from
  pnpm -C app install --frozen-lockfile
  pnpm -C app build
  cargo build --release -p jade-app --features tauri/custom-protocol --target-dir target/perf
  git rev-parse HEAD > target/perf/release/built-from
  echo "perf: built. Close other programs and run: just perf-pass"
  exit
fi
node --test tools/perf/budgets.test.mjs > /dev/null || { echo "perf: budgets.test.mjs fails" >&2; exit 2; }
exec node tools/perf/pass.mjs "$@"
