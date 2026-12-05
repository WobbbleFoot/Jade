#!/usr/bin/env bash
# Self-test for run.sh --paths (CP-GATE-AUDIT-PATHS): with every gate script stubbed to echo the
# GATE_PATHS it got, commas and whitespace both separate; "./" and absolute paths inside the repo
# reach the gates repo-relative (the gates match ^app/, ^crates/, ...: "./app/src/x.tsx" silently
# skipped G0's app lint and G1's Vitest); "." means everything; a path outside the repo is refused
# loudly; glob characters are not expanded.
# Run: bash tools/gates/tests/run_paths.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
REPO="$SCRATCH/repo"
mkdir -p "$REPO/tools/gates" "$REPO/app/src"
cp "$HERE/../run.sh" "$REPO/tools/gates/run.sh"
for s in g00-hygiene g01-tests g02-parity g03-data-safety g04-security g05-contracts g06-ui g07-performance g08-brand-legal gnn-nightly; do
  printf '#!/usr/bin/env bash\necho "$GATE_ID PASS paths=[$GATE_PATHS]"\n' >"$REPO/tools/gates/$s.sh"
done
: >"$REPO/app/src/a.tsx"
git -C "$REPO" init -q

# The free-disk check (DISK-GUARD-2) is not what this test checks; tests/disk_min.sh covers it.
export JADE_DISK_MIN_GB=0
fail() { echo "FAIL: $*" >&2; exit 1; }
# paths_seen <args...>: the GATE_PATHS G0 received.
paths_seen() { (cd "$REPO" && bash tools/gates/run.sh --level quick --only G0 "$@") | sed -n 's/^G0 PASS paths=\[\(.*\)\].*/\1/p'; }
expect() { local want="$1"; shift; local got; got=$(paths_seen "$@") || fail "run.sh failed for: $*"; [ "$got" = "$want" ] || fail "for [$*]: want [$want], got [$got]"; }

expect "app/src/a.tsx crates/x.rs" --paths "app/src/a.tsx,crates/x.rs"
expect "app/src/a.tsx crates/x.rs" --paths "app/src/a.tsx crates/x.rs"
expect "app/src/a.tsx crates/x.rs" --paths "app/src/a.tsx, crates/x.rs"
expect "app/src/a.tsx crates/x.rs" --paths $'app/src/a.tsx\ncrates/x.rs\n'
expect "app/src/a.tsx" --paths "app/src/a.tsx"
expect "app/src/a.tsx crates/x.rs" --paths "./app/src/a.tsx,./crates/x.rs"
expect "app/src/a.tsx" --paths "$REPO/app/src/a.tsx"
expect "app/src/*.tsx" --paths "app/src/*.tsx"
# "." (alone or in a list) and an empty list mean everything: GATE_PATHS is empty.
expect "" --paths "."
expect "" --paths "app/src/a.tsx ."
expect "" --paths ""
expect "" --paths ","

# A path outside the repository is refused, never passed on.
if out=$(cd "$REPO" && bash tools/gates/run.sh --level quick --only G0 --paths "/etc/hosts" 2>&1); then
  fail "an outside path was accepted: $out"
fi
grep -q 'outside' <<<"$out" || fail "the refusal should say the path is outside the repository: $out"

echo "run_paths self-test: PASS"
