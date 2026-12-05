# G6-FRAME-SENSITIVITY — report

Branch `agent/apple-designer/G6-FRAME-SENSITIVITY`, from origin/main `813c73e1`. Code commit `bbc63972`.

## The problem (from the SIDEBAR-SETTINGS review)
gallery.visual's shared budget, `maxDiffPixelRatio: 0.002` of 1280×800, allows 2,048 px. Measured with
Playwright's own comparator at the config's `threshold: 0.02`, a one-row sidebar change is far smaller:

| change (light / dark / light-hc / reduced-motion) | px |
|---|---|
| add a "Sync" row under Browse | 686 / 585 / 443 / 686 |
| remove Statistics | 242 / 277 / 197 / 242 |
| remove the Settings gear row | 426 / 219 / 172 / 415 |

All passed G6. With nothing changed, the four frame-* shots differed from their baselines by 0 px in
100 of 100 runs: 15 per shot on an idle machine and 10 per shot at load average 15.
A shot of the sidebar element alone (220×800) would still allow 352 px under the ratio, so it would
miss the 172 px case; it was not used.

## Change
- `app/e2e/gallery.visual.spec.ts`: `FRAME = { maxDiffPixels: 64 }` on the four frame-* shots
  (Playwright uses the smaller of maxDiffPixels and the ratio). A comment carries the numbers.
- A self-check in "the screenshot gate itself": `test.fail()` removes the Settings row from the light
  frame and expects the comparison to fail.
- `docs/DESIGN_SYSTEM.md` §9: one checklist line.
No baseline changes, no app code.

## Proof
- Self-check with the budget: fails as expected, "415 pixels ... are different".
- Mutation (budget removed from the self-check): the test is reported failed ("unexpectedly passed").
  Restored after.
- `--repeat-each 10` of the four frame shots plus the self-check, twice, at load average 11–12:
  100 frame shots green, 20 self-checks fail as expected.

## Checks
- eslint and tsc clean. Prettier flags `docs/DESIGN_SYSTEM.md`, but main's copy already fails it the
  same way, and G0 formats only app files.
- Quick gate: `GATES quick: PASS G0 G1 G8` (30 s).

## Follow-up (queued as G6-GLOBAL-BUDGET)
The same 2,048 px budget presumably hides small changes in the other full-page shots too.
