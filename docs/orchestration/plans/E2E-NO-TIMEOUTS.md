# E2E-NO-TIMEOUTS — approved plan (design-system a8f4e4111853c76c8 phase 1; master PLAN-OK 2026-11-29)

There are 8 `waitForTimeout` calls in 7 files, the same on main and on the GALLERY-AXE-FAST branch. Correction to the brief: GALLERY-AXE-FAST keeps `openSection`'s `waitForTimeout(600)`; it adds a private `waitUntilSettled`. **Build only after PR #10 (BATCH-11) merges**, because both touch `gallery-helpers.ts`.

## Changes
1. `gallery-helpers.ts` `openSection`: export `waitUntilSettled` and use it (fonts ready, 3 quiet frames, no running finite animation).
2. `gallery.visual.spec.ts:49` (Reduce Motion crossfade): wait for the end state, `toHaveCSS("opacity","0.5")` and `transform: none`, then assert the box is unchanged.
3. and 4. `image-occlusion-review.spec.ts:183/187`: `waitForCardFrames` plus `waitUntilSettled` before the screenshots.
5. `a11y/helpers.ts:59` `goTo`: wait for the h1 to be visible, then `waitUntilSettled`.
6. `a11y/keyboard.flows.spec.ts:124`: wait on the Browse results state (aria-busy or the result count; `waitUntilSettled` as fallback) before Tab.
7. `a11y/reflow.spec.ts:107` (REFLOW-WAIT): at 125 %, poll the html computed font-size to be 20px; at 200 %, wait for `[data-app-frame]` `data-narrow="true"`; then `waitUntilSettled`.
8. `a11y/palette-type-ahead.spec.ts:73`: an init-script rAF counter (`__rafPending`) plus a probe rAF after Escape. `waitForFunction` until pending is 0 and the probe has fired, then assert `toHaveCount(0)` and that Add is focused. This holds the state, not a time window.

## Proof
- A `waitUntilSettled` self-test: it doesn't resolve during a finite animation, and does resolve despite an infinite one. It is red against a stub.
- Each affected spec ×10 under CDP CPU throttle 6×, red without the wait and green with it, where reproducible. Say honestly where it isn't (calls 2 and 6).
- Call 8 is proven by mutation (a local revert of the Escape guard, not committed).
- Run the affected specs once at normal speed and report the time before and after.
- The proof runs need a quiet machine. Sub-agents can't send messages, so stop at PARTIAL with "QUIET SLOT NEEDED: <what, minutes>" and the master resumes you.

No new app marker is needed (`data-narrow` exists). No test is deleted or weakened. Size about 110 lines. apple-designer gets this plan before the build (its lane).
