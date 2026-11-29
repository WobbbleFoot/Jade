# SIDEBAR-NARROW-RACE — approved plan (design-system, a865581ff9d0f9256 phase 1; master PLAN-OK 2026-11-29)

## Diagnosis
Phase 1 established this from the code and the PR #6 macOS trace.
- The app is not late. `useNarrowWindow` uses `useSyncExternalStore` on `matchMedia("(max-width: 699px)")`, so the narrow flag and the peek reset (`AppFrame.tsx:184-193`) commit in the same render.
- The trace shows the test's matchMedia + 2 rAF wait took 24 ms, and the first 1280-wide frame was painted only after the test had already narrowed again.
- So the renderer never delivered the wide media change to the app, and the peek stayed open, as designed.
- This is a test race, not an app bug.

## Files
- `app/src/app-frame/AppFrame.tsx`: one attribute on the frame root, `data-app-frame` with `data-narrow={narrow ? "true" : "false"}`, driven by the existing `narrow` value. No visual or token change.
- `app/e2e/a11y/sidebar-narrow.spec.ts`: replace the matchMedia + rAF `page.evaluate` block with web-first assertions on `[data-app-frame]`, in this order:
  1. after the first narrow open: `data-narrow="true"`
  2. after widening: `"false"`
  3. after re-narrowing: `"true"`
  4. then `today` hidden.
  The final `toBeHidden` stays unchanged and unweakened.
- `app/src/app-frame/AppFrame.test.tsx`: a unit test in the "narrow window" describe. The attribute reads true, then false, then true when the matchMedia mock flips. It is red before the change and green after.

## Proof
Run a throwaway reproduction spec (untracked, deleted before commit) with CDP `Emulation.setCPUThrottlingRate` at 4×, 10× and 20×, `--repeat-each=30`:
- (a) the current test
- (b) back-to-back: open the peek at 640, then `setViewportSize(1280)` immediately followed by `setViewportSize(640)` with no wait; expect Today hidden. This is the minimal reproduction of the mechanism.
- (c) the fixed test.

Goal: (a) or (b) red at a recorded rate; (c) 30/30 at each throttle; the normal run 30/30. If Linux can't reproduce (a), say so plainly; macOS confirmation comes from CI.

## Master decisions
- Run on React only.
- Don't touch `reflow.spec.ts:98` `waitForTimeout(500)`. It is queued as a separate step, REFLOW-WAIT.
- Close R22 only after 3 green macOS runs.
- `data-narrow` is a test contract. apple-designer has been told to keep it through the AW steps.

Size: about 35 lines. Base: main.
