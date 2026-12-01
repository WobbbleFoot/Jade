#!/usr/bin/env bash
# Self-test for tools/ci/changed-paths.sh: a changed file with a non-ASCII name must be listed
# as its real path, not git's quoted octal form, so the gates still see it as a Rust or app path.
# Run: bash tools/gates/tests/changed_paths.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../ci/changed-paths.sh"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

git -C "$SCRATCH" init -q
git -C "$SCRATCH" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m base
base=$(git -C "$SCRATCH" rev-parse HEAD)
mkdir -p "$SCRATCH/crates/core/tests"
echo '// x' >"$SCRATCH/crates/core/tests/naïve.rs"
echo '// y' >"$SCRATCH/crates/core/tests/plain.rs"
git -C "$SCRATCH" add -A
git -C "$SCRATCH" -c user.name=t -c user.email=t@example.invalid commit -q -m change

out=$(cd "$SCRATCH" && EVENT=push BEFORE="$base" bash "$SCRIPT")
paths=$(sed -n 's/^paths=//p' <<<"$out")
for want in "crates/core/tests/naïve.rs" "crates/core/tests/plain.rs"; do
  grep -qF -- "$want" <<<"$paths" || { echo "FAIL: '$want' missing from paths: $paths" >&2; exit 1; }
done
case "$paths" in *'"'* | *'\'*) echo "FAIL: quoted path in: $paths" >&2; exit 1 ;; esac
grep -qx 'full=false' <<<"$out" || { echo "FAIL: expected full=false: $out" >&2; exit 1; }
echo "changed_paths self-test: ok"
