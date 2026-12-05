#!/usr/bin/env bash
# Self-test for the free-disk check at the start of run.sh and check-fast.sh (DISK-GUARD-2): each
# stops with exit 1 when /home has under JADE_DISK_MIN_GB (default 15) free, before any build;
# JADE_DISK_MIN_GB=0 and CI (its runners are small and disposable) skip the check.
# DG_FREE_GB fakes the free space (tools/disk-guard.sh). Run: bash tools/gates/tests/disk_min.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
REPO="$SCRATCH/repo"
mkdir -p "$REPO/tools/gates"
cp "$HERE/../run.sh" "$REPO/tools/gates/run.sh"
cp "$HERE/../../check-fast.sh" "$HERE/../../disk-guard.sh" "$REPO/tools/"
for s in g00-hygiene g01-tests g02-parity g03-data-safety g04-security g05-contracts g06-ui g07-performance g08-brand-legal gnn-nightly; do
  # shellcheck disable=SC2016 # the stub expands $GATE_ID when it runs
  printf '#!/usr/bin/env bash\necho "$GATE_ID PASS"\n' >"$REPO/tools/gates/$s.sh"
done
# Committed on main, so check-fast with room ends at "nothing changed" (exit 0).
git -C "$REPO" init -q -b main
git -C "$REPO" add -A && git -C "$REPO" -c user.name=t -c user.email=t@example.invalid commit -q -m base
fail() { echo "FAIL: $*" >&2; exit 1; }
# run <env...> -- <script args...>: exit code and output of a script in the scratch repo, CI unset.
run() {
  local envs=() rc
  while [ "$1" != -- ]; do envs+=("$1"); shift; done; shift
  set +e; out=$(cd "$REPO" && env -u CI "${envs[@]}" bash "$@" 2>&1); rc=$?; set -e
  return "$rc"
}

for script in tools/gates/run.sh tools/check-fast.sh; do
  args=(); [ "$script" = tools/gates/run.sh ] && args=(--level quick --only G0)
  if run DG_FREE_GB=5 -- "$script" "${args[@]}"; then fail "$script ran with 5 G free"; fi
  grep -q "need 15 G" <<<"$out" || fail "$script, 5 G free: no disk message"$'\n'"$out"
  grep -qE "^G0 PASS|nothing changed" <<<"$out" && fail "$script, 5 G free: went on past the check"$'\n'"$out"
  run DG_FREE_GB=14 JADE_DISK_MIN_GB=10 -- "$script" "${args[@]}" || true
  grep -q "disk-guard" <<<"$out" && fail "$script, 14 G free, min 10: stopped"$'\n'"$out"
  run DG_FREE_GB=5 JADE_DISK_MIN_GB=0 -- "$script" "${args[@]}" || true
  grep -q "disk-guard" <<<"$out" && fail "$script, JADE_DISK_MIN_GB=0: still checked"$'\n'"$out"
  run DG_FREE_GB=5 CI=true -- "$script" "${args[@]}" || true
  grep -q "disk-guard" <<<"$out" && fail "$script, CI: still checked"$'\n'"$out"
done
# With room, both go on: run.sh to the gates, check-fast to its change list.
run DG_FREE_GB=50 -- tools/gates/run.sh --level quick --only G0 || fail "run.sh, 50 G free: exit non-zero"$'\n'"$out"
grep -q "^G0 PASS" <<<"$out" || fail "run.sh, 50 G free: G0 did not run"$'\n'"$out"
run DG_FREE_GB=50 -- tools/check-fast.sh || fail "check-fast, 50 G free: exit non-zero"$'\n'"$out"
grep -q "nothing changed" <<<"$out" || fail "check-fast, 50 G free: did not reach its change list"$'\n'"$out"

echo "disk_min: OK"
