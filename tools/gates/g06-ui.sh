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
PW_VISUAL=1 run_logged g6-ui pnpm -C app exec playwright test $(pw_workers) --grep "$grep" || fail "screenshot/axe/reduced-motion checks"
pass "visual + a11y"
