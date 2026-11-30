# Report E2E-NO-TIMEOUTS — condition waits instead of waitForTimeout
**Agent:** design-system · **Branch:** agent/design-system/E2E-NO-TIMEOUTS · **Base:** main@4756f5e
**Status:** DONE with open items (see quiet-slot results: throttled x10 and mutation proof not done)


## Summary
- All 8 `waitForTimeout` calls in app/e2e are gone (`grep waitForTimeout app/e2e` is empty).
- `waitUntilSettled` is exported; `openSection` now waits for the section ready state, then `waitUntilSettled` (condition 2).
- `goTo` waits for the h1 inside the named main, then settles (condition 3).
- Reflow waits on computed font-size 20px (125 %) and `data-narrow="true"` (200 %); keyboard Browse flow waits on status "shown" + grid; palette Escape test uses `__rafPending` and a probe rAF; IO review waits `waitForCardFrames` + settle; the Reduce Motion crossfade asserts `opacity 0.5` and `transform none`.
- Self-test `app/e2e/wait-until-settled.spec.ts`: 3 pass; with a `return` stub tests 1 and 3 fail (red), test 2 passes (infinite animation) as it should.
- Done when: items and conditions 2, 3 done; condition 1 (visual proof), throttled x10, mutation proof of call 8 and timings PENDING (quiet slot).
- Quick gates: PASS (G0 app 77 s, G8 brand/licences; G1 skipped).

## Verified at normal speed (workers=1, niced)
reflow, palette-type-ahead, keyboard.flows: 49 passed (2.5 m). Self-test 3 passed.

## Test contracts (kept for later steps)
- Every routed screen has a visible h1 inside its main landmark (`goTo`). Checked for all six screens goTo is called with (today, decks, browse, stats, notetypes, settings) by reflow (today returns early, its h1 is asserted by `openApp`). AW may use a toolbar or visually hidden h1.
- `[data-app-frame]` carries `data-narrow` ("true" below 700 px).
- Gallery: `[data-gallery-ready]`, `[data-gallery-section]`, `iframe[data-ready]`.

## Honest notes
- Browse has no busy marker; the wait is status line + grid + quiet frames, not a result count change.
- Calls 2 and 6 are not expected to reproduce red without the wait (as planned).
- Nothing run with --update-snapshots; no baseline touched.
- Merge order (condition 4): merge before AW-PRIM branches; master tells apple-designer.

## Quiet-slot results (00:39Z to 01:50Z, about 70 min; over the 40 min budget)
1. **Visual proof** (PW_VISUAL=1, current baselines, no --update-snapshots, 416 tests each):
   - Normal runs 1 to 3 at workers=2: 416 passed, 416 passed, 416 passed (8.5, 8.4, 8.9 min). Zero screenshot differences.
   - 6x CPU throttle (temporary CDP throttle in `openSection`, reverted, never committed), workers=3: 410 passed, 6 failed (22.7 min). **There is no single clean throttled pass of all 416.** The six tests that failed: `gallery light > insights-grid`, `gallery light > deck-options-empty`, `gallery light > deck-options-fsrs-degraded`, `gallery light-hc > deck-options`, `gallery light-hc > deck-options-empty`, `gallery light-hc > deck-options-worst`. Each stopped at the unchanged 5 s `expect(page.locator("[data-gallery-ready]")).toBeVisible()` wait in `openSection` (gallery-helpers.ts, the line is identical on main) before any screenshot was taken, so no screenshot was compared and none differed. A workers=1 re-run at 6x of the 21 tests matching `insights-grid|deck-options` (all themes) passed 21 of 21 (3.6 min). I did not raise the 5 s timeout.
   - **R33**: a cold lazy chunk against the 5 s ready wait. On the first visit to a heavy section (Insights, Deck Options), the dev server compiles its chunk inside the 5 s `[data-gallery-ready]` window; under 6x throttle with 3 workers that is not enough. The wait is a state wait (the right kind), but its default timeout is tight for a cold chunk. Same family as INSIGHTS-NAV-WAIT; a warm-up in global setup or a per-wait timeout is the fix, for the master to decide.
2. **Throttled x10**: NOT DONE (time). No throttle hook exists in e2e, only the temporary one above. Done instead: palette-type-ahead x10 at normal speed, 40 passed (1.5 min). Specs at normal speed: 49 passed.
3. **Call-8 mutation (the wait was reworked after this, see below): NOT PROVEN, and a finding.** Removing `if (typed.escape) onClose();` (CommandPalette.tsx:117, local, reverted) leaves the test green both with the OLD test (4756f5e) and with the new wait. So neither pins that line (some other path closes the palette, or the palette is not shown at the check). I changed the wait twice: the first version (probe + pending==0) could end before the palette's chunk had loaded, so the final version first waits for `networkidle`, then the probe and pending==0; it passes x10. A test that really pins the guard needs a look by someone who knows the palette flow (follow-up, nothing weakened: the assertions are the same as before).
4. **Timing**, affected specs (reflow, palette-type-ahead, keyboard.flows; 49 tests, workers=1, niced): before (4756f5e) 2.8 min, after 2.5 min.

## Notes
- The self-test is red against a stub (tests 1 and 3) and green with the helper.

## Throttled x10 proofs (6x CPU, temporary CDP hook in openSection, openApp and openReviewer; reverted, not committed)
Method: `--repeat-each=10 --workers=1`, one process per spec, five at a time on 8 cores, each with its own `--output` dir and port. A first attempt without separate `--output` dirs was discarded: the runs deleted each other's artifacts (ENOENT) and the failures were harness collisions.

| Spec | Result at 6x | Failures |
|---|---|---|
| a11y/reflow.spec.ts (18 tests x10) | 180 / 180 pass (41.7 min) | none; the new waits (font-size 20px, data-narrow, goTo h1 in main, settle) held |
| image-occlusion-review.spec.ts (6 x10) | 60 / 60 pass (19.1 min) | none |
| a11y/axe.screens.spec.ts, `screen (browse\|stats\|notetypes\|settings)` (12 x10) | 119 / 120 (41.1 min) | 1: `openApp` helpers.ts:41, the unchanged 5 s `getByRole("heading", {level: 1})` wait after load, before `goTo` |
| a11y/keyboard.flows.spec.ts (27 x10) | 264 / 270 (1.3 h) | 6, all `deck options` (spec line 136): `openSection` -> unchanged 5 s `[data-gallery-ready]` wait, gallery-helpers.ts:89. This is R33. None at a new wait |
| a11y/palette-type-ahead.spec.ts (4 x10) | 32 / 40 (6.6 min) | 8, all test 1 "code still loading" (line 35, `toHaveValue("sync")`, got ""): untouched by this step, and on the OLD file at 4756f5e it fails 9 / 10 at 6x (2.4 min). Pre-existing, reported, not fixed here |

Escape test (the one I changed): the first version waited for "nothing pending" frames and FAILED under throttle (13 / 15 timed out at 90 s, the old 2500 ms version passed 15 / 15) because the app keeps requesting frames and the count never reaches zero. Fixed with a better state, not a longer time: `networkidle`, then one probe frame (frames are a second late, so it fires after the palette has run its own frame). Result with the fix: the Escape test 10 / 10 at 6x, and 10 / 10 unthrottled (spec 40 / 40, 1.6 min). The mutation proof for call 8 remains open (neither old nor new Escape test fails when `CommandPalette.tsx:117` is removed).

goTo routed screens verified by the above: browse, stats, notetypes, settings (axe.screens) plus today, decks (reflow).
