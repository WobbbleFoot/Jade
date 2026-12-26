#!/usr/bin/env bash
# The speed budgets on the finished app (README.md).
#   tools/perf/pass.sh build     the release app with its frontend, into target/perf (once, any time before)
#   tools/perf/pass.sh quick     the same app without link-time optimisation, into target/perf/quick: for trying a
#                                change, much faster to rebuild; its numbers never count for a budget
#   tools/perf/pass.sh           measures; needs a quiet machine, less than 30 minutes
#   tools/perf/pass.sh --dry-run --app <jade-app>   a small collection, to try the script
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
# With CARGO_TARGET_DIR set (a shared build folder) the libraries are compiled once for every
# worktree; the finished app is copied to target/perf either way. The two variables would build it
# with the workspace's united feature set, which is not what ships.
app_build() { # <cargo profile> <folder under target/perf> [cargo args]
  local profile=$1 out=target/perf/$2 dir=${CARGO_TARGET_DIR:-target/perf}
  shift 2
  env -u CARGO_UNSTABLE_FEATURE_UNIFICATION -u CARGO_RESOLVER_FEATURE_UNIFICATION \
    cargo build "$@" --profile "$profile" -p jade-app --features tauri/custom-protocol --target-dir "$dir"
  mkdir -p "$out"
  [ "$dir/$profile/jade-app" -ef "$out/jade-app" ] || install -m 755 "$dir/$profile/jade-app" "$out/jade-app"
}
if [ "${1:-}" = build ]; then
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then echo "perf: commit your changes first, the result names a commit" >&2; exit 2; fi
  rm -f target/perf/release/built-from
  pnpm -C app install --frozen-lockfile
  pnpm -C app build
  app_build release release
  git rev-parse HEAD > target/perf/release/built-from
  echo "perf: built. Close other programs and run: just perf-pass"
  exit
fi
if [ "${1:-}" = quick ]; then
  pnpm -C app build
  app_build quick quick --config 'profile.quick.inherits="release"' --config 'profile.quick.lto="off"' \
    --config 'profile.quick.codegen-units=16' --config 'profile.quick.incremental=true'
  echo "perf: quick build in target/perf/quick/jade-app; not for the budgets"
  exit
fi
node --test tools/perf/budgets.test.mjs > /dev/null || { echo "perf: budgets.test.mjs fails" >&2; exit 2; }
exec node tools/perf/pass.mjs "$@"
