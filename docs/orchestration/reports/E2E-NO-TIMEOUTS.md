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
   - 6x CPU throttle (temporary CDP throttle in openSection, reverted, never committed), workers=3: 410 passed, 6 failed (22.7 min). All 6 failed at `expect([data-gallery-ready]).toBeVisible()` with the 5 s default timeout, not at a screenshot (insights-grid light; deck-options-empty and deck-options-fsrs-degraded light; deck-options, deck-options-empty and deck-options-worst light-hc). That line is unchanged from main (the lazy chunks compile slowly under load). The same 21 tests (insights-grid, deck-options*, all themes) re-run at 6x with workers=1: 21 passed (3.6 min), screenshots equal. Not re-run as a full fourth run (time). I did not raise the 5 s timeout; the master may want that as a separate decision.
2. **Throttled x10**: NOT DONE (time). No throttle hook exists in e2e, only the temporary one above. Done instead: palette-type-ahead x10 at normal speed, 40 passed (1.5 min). Specs at normal speed: 49 passed.
3. **Call-8 mutation: NOT PROVEN, and a finding.** Removing `if (typed.escape) onClose();` (CommandPalette.tsx:117, local, reverted) leaves the test green both with the OLD test (4756f5e) and with the new wait. So neither pins that line (some other path closes the palette, or the palette is not shown at the check). I changed the wait twice: the first version (probe + pending==0) could end before the palette's chunk had loaded, so the final version first waits for `networkidle`, then the probe and pending==0; it passes x10. A test that really pins the guard needs a look by someone who knows the palette flow (follow-up, nothing weakened: the assertions are the same as before).
4. **Timing**, affected specs (reflow, palette-type-ahead, keyboard.flows; 49 tests, workers=1, niced): before (4756f5e) 2.8 min, after 2.5 min.

## Notes
- The self-test is red against a stub (tests 1 and 3) and green with the helper.
