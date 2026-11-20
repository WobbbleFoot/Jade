#!/usr/bin/env bash
# G6 UI quality: Playwright screenshot diffs, axe = 0 violations (gallery + touched screens),
# reduced-motion snapshot. Convention: specs tagged @visual / @a11y in app/e2e.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
step_merged P10.07 || skip "not yet available — gallery and visual tests land in P10.07"
app_changed || [ "$LEVEL" = checkpoint ] || skip "no app paths changed"
PW_VISUAL=1 run_logged g6-ui pnpm -C app exec playwright test --grep '@visual|@a11y' || fail "screenshot/axe/reduced-motion checks"
pass "visual + a11y"
