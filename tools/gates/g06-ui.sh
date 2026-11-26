#!/usr/bin/env bash
# G6 UI quality: Playwright screenshot diffs, axe = 0 violations (gallery + touched screens),
# reduced-motion snapshot. Convention: specs tagged @visual / @a11y in app/e2e.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
step_merged P10.07 || skip "not yet available — gallery and visual tests land in P10.07"
app_changed || [ "$LEVEL" = checkpoint ] || skip "no app paths changed"
# Screenshot baselines are host-specific (fonts): CI sets GATES_SKIP_VISUAL=1 and runs a11y only;
# the master's merge gates (where baselines are produced) enforce @visual (RISKS R11).
if [ "${GATES_SKIP_VISUAL:-0}" = 1 ]; then grep='@a11y'; else grep='@visual|@a11y'; fi
PW_VISUAL=1 run_logged g6-ui pnpm -C app exec playwright test $(pw_workers) --grep "$grep" || fail "screenshot/axe/reduced-motion checks"
pass "visual + a11y"
