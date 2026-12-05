#!/usr/bin/env bash
# Self-test for G6's opt-in GATES_VISUAL=affected (TEST-OPT L1.4): unset, empty or "full" runs
# today's full `--grep "@visual|@a11y"`; "affected" adds `--test-list <pick>` only for a non-empty
# list from a trusted selection, and falls back to the full run (saying why) when the selection
# refuses (exit 3) or fails, picks ALL, or picks nothing; any other value fails the gate;
# GATES_SKIP_VISUAL=1 (CI) wins over GATES_VISUAL and keeps its a11y-only behaviour.
# Stubs: pnpm (records its arguments) and the selection script at tools/impact/ (writes the pick
# given by STUB_PICK to its --list-out file). Run: bash tools/gates/tests/g06_visual.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
REPO="$SCRATCH/repo"
mkdir -p "$REPO/tools/gates" "$REPO/tools/impact" "$REPO/docs" "$REPO/app/src" "$SCRATCH/bin"
cp "$HERE/../g06-ui.sh" "$HERE/../lib.sh" "$REPO/tools/gates/"
# step_merged P10.07 reads PROGRESS.md; app_changed holds for GATE_PATHS=app/src/a.tsx.
printf '| [x] | P10.07 | gallery |\n' >"$REPO/docs/PROGRESS.md"
: >"$REPO/app/src/a.tsx"
git -C "$REPO" init -q

# The selection stub: logs its arguments, then acts out STUB_PICK.
cat >"$REPO/tools/impact/e2e-affected.sh" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_CALLS"
out=""; prev=""; for a in "$@"; do [ "$prev" = --list-out ] && out=$a; prev=$a; done
case "$STUB_PICK" in
  list) printf 'e2e/a.spec.ts:3:5 › a\ne2e/b.spec.ts:9:1 › b\n' >"$out" ;;
  all) echo ALL >"$out" ;;
  empty) : >"$out" ;;
  none) ;;
  refuse) echo "the selection is not trusted yet" >&2; exit 3 ;;
  error) exit 1 ;;
esac
exit 0
SH
chmod +x "$REPO/tools/impact/e2e-affected.sh"
# The pnpm stub: one argument per line, PW_VISUAL first, and a copy of any --test-list file.
cat >"$SCRATCH/bin/pnpm" <<'SH'
#!/usr/bin/env bash
{ echo "PW_VISUAL=${PW_VISUAL:-}"; printf '%s\n' "$@"; } >"$PNPM_ARGS"
prev=""; for a in "$@"; do [ "$prev" = --test-list ] && cp "$a" "$PNPM_LIST"; prev=$a; done
exit 0
SH
chmod +x "$SCRATCH/bin/pnpm"

fail() { echo "FAIL: $*" >&2; exit 1; }
# run <env...>: G6 in the scratch repo; sets out (its output), rc, args (pnpm's), list, calls.
run() {
  [ -n "${keep_logs:-}" ] || rm -rf "$SCRATCH/logs"
  rm -rf "$SCRATCH/args" "$SCRATCH/list" "$SCRATCH/calls"
  : >"$SCRATCH/args"; : >"$SCRATCH/calls"
  set +e
  out=$(cd "$REPO" && env -u GATES_VISUAL -u GATES_SKIP_VISUAL -u GATE_RUN_ID -u GATE_ID -u CI \
    PATH="$SCRATCH/bin:$PATH" GATE_LEVEL=quick GATE_PATHS=app/src/a.tsx GATE_LOGDIR="$SCRATCH/logs" \
    PNPM_ARGS="$SCRATCH/args" PNPM_LIST="$SCRATCH/list" STUB_CALLS="$SCRATCH/calls" STUB_PICK=list \
    "$@" bash tools/gates/g06-ui.sh 2>&1)
  rc=$?
  set -e
  args=$(cat "$SCRATCH/args"); calls=$(cat "$SCRATCH/calls")
  list=""; [ -f "$SCRATCH/list" ] && list=$(cat "$SCRATCH/list")
  return 0
}
has() { grep -qxF -- "$1" <<<"$args"; }
ctx() { printf '%s\nout:\n%s\npnpm args:\n%s\ncalls:\n%s' "$1" "$out" "$args" "$calls"; }
# expect_full <label> <grep>: G6 passed with today's full run and no --test-list.
expect_full() {
  [ "$rc" = 0 ] || fail "$(ctx "$1: G6 failed")"
  has "PW_VISUAL=1" || fail "$(ctx "$1: PW_VISUAL=1 missing")"
  if ! { has playwright && has test; }; then fail "$(ctx "$1: playwright test did not run")"; fi
  if ! { has --grep && has "$2"; }; then fail "$(ctx "$1: want --grep $2")"; fi
  has --test-list && fail "$(ctx "$1: a --test-list on the full run")"
  grep -qx "G6 PASS — visual + a11y" <<<"$out" || fail "$(ctx "$1: pass line")"
  return 0
}

# Default, empty and "full": today's behaviour; the selection is never asked.
run;                       expect_full "unset" "@visual|@a11y"; [ -z "$calls" ] || fail "$(ctx "unset: selection called")"
run GATES_VISUAL=;         expect_full "empty" "@visual|@a11y"; [ -z "$calls" ] || fail "$(ctx "empty: selection called")"
run GATES_VISUAL=full;     expect_full "full" "@visual|@a11y";  [ -z "$calls" ] || fail "$(ctx "full: selection called")"

# affected + a trusted, non-empty pick: the list and the same --grep (Playwright intersects them).
run GATES_VISUAL=affected
[ "$rc" = 0 ] || fail "$(ctx "affected list: G6 failed")"
if ! { grep -q -- "--dry-run" <<<"$calls" && grep -q -- "--list-out" <<<"$calls"; }; then fail "$(ctx "affected list: selection not asked with --dry-run --list-out")"; fi
has --test-list || fail "$(ctx "affected list: no --test-list")"
if ! { has --grep && has "@visual|@a11y"; }; then fail "$(ctx "affected list: want the same --grep")"; fi
has "PW_VISUAL=1" || fail "$(ctx "affected list: PW_VISUAL=1 missing")"
[ "$list" = $'e2e/a.spec.ts:3:5 › a\ne2e/b.spec.ts:9:1 › b' ] || fail "$(ctx "affected list: wrong list [$list]")"
grep -qx "G6 PASS — visual + a11y (affected: 2 picked tests)" <<<"$out" || fail "$(ctx "affected list: pass line")"

# affected, but the pick is not a usable list: the full run, and one line saying why.
for case in "refuse:selection not trusted" "error:selection failed, exit 1" "all:every test affected" \
  "empty:nothing picked" "none:nothing picked"; do
  pick=${case%%:*} why=${case#*:}
  run GATES_VISUAL=affected STUB_PICK="$pick"
  expect_full "affected $pick" "@visual|@a11y"
  [ -n "$calls" ] || fail "$(ctx "affected $pick: selection not called")"
  grep -qx "G6 visual: full run ($why)" <<<"$out" || fail "$(ctx "affected $pick: want 'G6 visual: full run ($why)'")"
done

# A pick left by an earlier run is never reused when this run's selection writes none.
for pick in refuse none; do
  run GATES_VISUAL=affected
  keep_logs=1 run GATES_VISUAL=affected STUB_PICK="$pick"
  expect_full "$pick after an earlier pick" "@visual|@a11y"
done

# Any other value fails, before anything runs.
run GATES_VISUAL=affect
[ "$rc" = 1 ] || fail "$(ctx "bad value: exit $rc")"
grep -qx "G6 FAIL — GATES_VISUAL must be full or affected" <<<"$out" || fail "$(ctx "bad value: message")"
[ -z "$args" ] && [ -z "$calls" ] || fail "$(ctx "bad value: something ran")"

# GATES_SKIP_VISUAL=1 wins: a11y only, no selection, whatever GATES_VISUAL says (even a bad value).
for v in "" full affected bogus; do
  run GATES_SKIP_VISUAL=1 GATES_VISUAL="$v"
  [ "$rc" = 0 ] || fail "$(ctx "skip visual, GATES_VISUAL=$v: G6 failed")"
  if ! { has --grep && has "@a11y"; }; then fail "$(ctx "skip visual, GATES_VISUAL=$v: want --grep @a11y")"; fi
  has "@visual|@a11y" && fail "$(ctx "skip visual, GATES_VISUAL=$v: @visual ran")"
  has --test-list && fail "$(ctx "skip visual, GATES_VISUAL=$v: --test-list")"
  [ -z "$calls" ] || fail "$(ctx "skip visual, GATES_VISUAL=$v: selection called")"
done
# ... and with G1's Playwright report in this run, it checks that report and runs nothing.
mkdir -p "$SCRATCH/g1"
printf 'RUN_ID=r1\nplaywright=1\n' >"$SCRATCH/g1/g1-run.env"
printf '%s' '{"suites":[{"specs":[{"file":"x.spec.ts","title":"x","tags":["a11y"],"tests":[{"status":"expected"}]}]}]}' >"$SCRATCH/g1/playwright.json"
for v in affected bogus; do
  rm -f "$SCRATCH/args"; : >"$SCRATCH/args"; : >"$SCRATCH/calls"
  set +e
  out=$(cd "$REPO" && env -u GATE_ID -u CI PATH="$SCRATCH/bin:$PATH" GATE_LEVEL=quick GATE_PATHS=app/src/a.tsx \
    GATE_LOGDIR="$SCRATCH/g1" GATE_RUN_ID=r1 PNPM_ARGS="$SCRATCH/args" STUB_CALLS="$SCRATCH/calls" STUB_PICK=list \
    GATES_SKIP_VISUAL=1 GATES_VISUAL="$v" bash tools/gates/g06-ui.sh 2>&1)
  rc=$?
  set -e
  args=$(cat "$SCRATCH/args"); calls=$(cat "$SCRATCH/calls")
  [ "$rc" = 0 ] || fail "$(ctx "skip visual + G1 report, GATES_VISUAL=$v: G6 failed")"
  grep -qx "G6 PASS — a11y: 1 tests passed in G1's run (visual is master-local)" <<<"$out" || fail "$(ctx "skip visual + G1 report: pass line")"
  [ -z "$args" ] && [ -z "$calls" ] || fail "$(ctx "skip visual + G1 report, GATES_VISUAL=$v: something ran")"
done

echo "g06_visual: OK"
