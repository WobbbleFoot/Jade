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

# The non-ASCII name must not skip the gates: it forces a full run (fails closed).
out=$(cd "$SCRATCH" && EVENT=push BEFORE="$base" bash "$SCRIPT")
grep -qx 'full=true' <<<"$out" || { echo "FAIL: non-ASCII name did not force full: $out" >&2; exit 1; }
case "$out" in *'\'*) echo "FAIL: quoted path in: $out" >&2; exit 1 ;; esac

# Control: an ASCII-only change is listed as itself and filtered.
before=$(git -C "$SCRATCH" rev-parse HEAD)
echo '// z' >>"$SCRATCH/crates/core/tests/plain.rs"
git -C "$SCRATCH" -c user.name=t -c user.email=t@example.invalid commit -q -am ascii
out=$(cd "$SCRATCH" && EVENT=push BEFORE="$before" bash "$SCRIPT")
grep -qx 'paths=crates/core/tests/plain.rs' <<<"$out" || { echo "FAIL: ascii path not listed: $out" >&2; exit 1; }
grep -qx 'full=false' <<<"$out" || { echo "FAIL: expected full=false: $out" >&2; exit 1; }

# A name outside the safe set (newline, space) must force a full run and print no paths, so a
# crafted name cannot inject a second "full=" line into $GITHUB_OUTPUT.
commit() { git -C "$SCRATCH" add -A && git -C "$SCRATCH" -c user.name=t -c user.email=t@example.invalid commit -q -m "$1"; }
for odd in $'a\nfull=false' 'with space.rs'; do
  before=$(git -C "$SCRATCH" rev-parse HEAD)
  echo x >"$SCRATCH/crates/core/tests/$odd"
  commit odd
  out=$(cd "$SCRATCH" && EVENT=push BEFORE="$before" bash "$SCRIPT")
  [ "$(wc -l <<<"$out")" -eq 2 ] || { echo "FAIL: odd name gave more than two lines: $out" >&2; exit 1; }
  grep -qx 'full=true' <<<"$out" || { echo "FAIL: odd name did not force full: $out" >&2; exit 1; }
  grep -qx 'paths=' <<<"$out" || { echo "FAIL: odd name printed paths: $out" >&2; exit 1; }
  git -C "$SCRATCH" rm -q "crates/core/tests/$odd" && commit "rm odd"
done

# A file moved out of crates/ lists its old path too (--no-renames).
before=$(git -C "$SCRATCH" rev-parse HEAD)
mkdir -p "$SCRATCH/notes" && git -C "$SCRATCH" mv crates/core/tests/plain.rs notes/plain.rs && commit move
out=$(cd "$SCRATCH" && EVENT=push BEFORE="$before" bash "$SCRIPT")
grep -qF "crates/core/tests/plain.rs" <<<"$out" || { echo "FAIL: rename hid the old path: $out" >&2; exit 1; }
echo "changed_paths self-test: ok"
