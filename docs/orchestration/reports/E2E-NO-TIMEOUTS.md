# Report E2E-NO-TIMEOUTS — condition waits instead of waitForTimeout
**Agent:** design-system · **Branch:** agent/design-system/E2E-NO-TIMEOUTS · **Base:** main@4756f5e
**Status:** PARTIAL

QUIET SLOT NEEDED: throttled x10 runs, visual proof (3 normal + 1 at 6x against the current baselines, PW_VISUAL=1, no --update-snapshots) and before/after timing, about 40 minutes.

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

## Pending (needs quiet machine)
1. gallery.visual.spec.ts with PW_VISUAL=1, 3 normal runs + 1 at 6x CPU throttle: zero diffs required.
2. Affected specs x10 at 6x throttle, red without / green with the wait where reproducible.
3. Call 8 mutation (local revert of the Escape guard, not committed).
4. Before/after timing at normal speed.
