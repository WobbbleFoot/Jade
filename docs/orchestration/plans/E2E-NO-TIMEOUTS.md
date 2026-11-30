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

## apple-designer's four conditions (accepted by the master, 2026-11-29; mandatory)
1. **Visual proof (a build condition).** `openSection` sets the moment every `gallery.visual.spec.ts` screenshot is taken. Replacing its 600 ms with `waitUntilSettled` moves the capture earlier: anything that appears on a timer could vanish or flicker (skeletons after 150 ms, tooltips and toasts with delays, a lazy chunk still loading).
   - Run `gallery.visual.spec.ts` with `PW_VISUAL=1` against the **current** baselines, without `--update-snapshots`.
   - It needs **zero differences** in three normal runs and one run under 6× CPU throttle.
   - A difference is a finding: fix it with a state wait for that section's end state, **never** by updating a baseline in this step.
   - CI does not run visual tests (`GATES_SKIP_VISUAL=1`), so this local proof is the only guard.
2. **Order in `openSection`:** first wait for the section to be ready (`[data-gallery-ready]`, and the frame's own ready state for `frame`), then `waitUntilSettled`. Quiet alone can come before the content.
3. **`goTo` h1 contract:**
   - Check that every screen `goTo` is called with has a visible h1 today.
   - Scope the locator to the main landmark.
   - List "every routed screen has an h1 in main" in the report as a test contract, beside `data-narrow` and the gallery contracts. apple-designer keeps it through AW (a toolbar or visually hidden h1 is allowed).
4. **Merge order:** E2E-NO-TIMEOUTS merges **before AW-PRIM (P19.03) branches**, and the master tells apple-designer when it has. AW-PRIM then regenerates baselines on the final helper.

