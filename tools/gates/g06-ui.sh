#!/usr/bin/env bash
# G6 UI quality: Playwright screenshot diffs, axe = 0 violations (gallery + touched screens),
# reduced-motion snapshot. Convention: specs tagged @visual / @a11y in app/e2e.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
step_merged P10.07 || skip "not yet available — gallery and visual tests land in P10.07"
app_changed || [ "$LEVEL" = checkpoint ] || skip "no app paths changed"
# Screenshot baselines are host-specific (fonts): CI sets GATES_SKIP_VISUAL=1 and runs a11y only;
# the master's merge gates (where baselines are produced) enforce @visual (RISKS R11).
if [ "${GATES_SKIP_VISUAL:-0}" = 1 ] && g1_ran playwright; then
  # CI: G1's Playwright run already included every @a11y spec (only @visual is excluded there).
  # Check its report instead of running them again (CI-SPEED; this re-run cost ~14 min per PR).
  out=$(python3 -I - "$LOGDIR/playwright.json" <<'PY'
import json, sys
report = json.load(open(sys.argv[1]))
seen = bad = 0
def walk(suite):
    global seen, bad
    for spec in suite.get("specs", []):
        if "a11y" in spec.get("tags", []):
            for test in spec["tests"]:
                seen += 1
                status = test.get("status")
                if status == "flaky":
                    # Passed on a retry: not a failure, but printed for the flake register (RISKS).
                    print(f"  FLAKY {spec.get('file')}: {spec['title']}")
                elif status != "expected":
                    bad += 1
                    print(f"  {spec.get('file')}: {spec['title']} -> {status}")
    for child in suite.get("suites", []):
        walk(child)
for suite in report["suites"]:
    walk(suite)
print(seen)
sys.exit(1 if bad or not seen else 0)
PY
) || { echo "$out"; fail "@a11y specs did not all pass in G1's run"; }
  pass "a11y: $(printf '%s\n' "$out" | tail -1) tests passed in G1's run (visual is master-local)"
fi
if [ "${GATES_SKIP_VISUAL:-0}" = 1 ]; then grep='@a11y'; else grep='@visual|@a11y'; fi
# Opt-in, master-local (TEST-OPT L1.4): GATES_VISUAL=affected runs the @visual/@a11y tests only
# among the Playwright tests the change can affect, from the trusted impact selection in
# tools/impact/ (it refuses unless shadow-status says READY). Unset, empty or "full" is the full
# run below; CI's GATES_SKIP_VISUAL=1 ignores GATES_VISUAL. Fails closed: a refusal, an error, an
# ALL pick or an empty pick runs the full set, with one line saying why.
pick=() note=""
if [ "${GATES_SKIP_VISUAL:-0}" != 1 ]; then
  case "${GATES_VISUAL:-full}" in full | affected) ;; *) fail "GATES_VISUAL must be full or affected" ;; esac
fi
if [ "${GATES_SKIP_VISUAL:-0}" != 1 ] && [ "${GATES_VISUAL:-full}" = affected ]; then
  picked="$LOGDIR/g6-affected.txt" rc=0 why=""
  rm -f "$picked"
  tools/impact/e2e-affected.sh --dry-run --list-out "$picked" >"$LOGDIR/g6-affected.log" 2>&1 || rc=$?
  if [ "$rc" -eq 3 ]; then why="selection not trusted"
  elif [ "$rc" -ne 0 ]; then why="selection failed, exit $rc"
  elif [ ! -s "$picked" ]; then why="nothing picked"
  elif [ "$(head -n 1 "$picked")" = ALL ]; then why="every test affected"
  else
    pick=(--test-list "$picked")
    note=" (affected: $(grep -c . "$picked") picked tests)"
  fi
  if [ -n "$why" ]; then echo "$GATE_ID visual: full run ($why)"; fi
fi
# shellcheck disable=SC2046 # pw_workers is empty or one flag
PW_VISUAL=1 run_logged g6-ui pnpm -C app exec playwright test "${pick[@]}" $(pw_workers) --grep "$grep" || fail "screenshot/axe/reduced-motion checks"
pass "visual + a11y$note"
