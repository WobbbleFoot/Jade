# Report SIDEBAR-NARROW-RACE — R22, sidebar-narrow.spec.ts flake on macOS
**Agent:** design-system · **Branch:** agent/design-system/SIDEBAR-NARROW-RACE · **Head:** 7e3d0d1 (code; this report is committed on top) · **Base:** main@f341033
**Status:** DONE (Linux could not reproduce the flake; macOS confirmation comes from CI, see Risks)

## Summary
- Root cause (from the plan, the code and the PR #6 macOS trace): a test race, not an app bug. The spec's matchMedia + 2 rAF probe resolved (24 ms in the trace) before the renderer had delivered the wide media change to the app; the spec then narrowed again, which was no change at all, so the peek rightly stayed open and `today` stayed visible.
- `AppFrame.tsx`: one attribute on the frame root, `data-narrow={narrow ? "true" : "false"}`, from the existing `narrow` value. No visual or token change.
- `sidebar-narrow.spec.ts`: the `page.evaluate` probe is gone. Web-first assertions on `[data-app-frame]`: `data-narrow` true after the first narrow open, false after widening, true after re-narrowing, then the unchanged `today` `toBeHidden`.
- `AppFrame.test.tsx`: unit test in the "narrow window" describe, attribute true -> false -> true as the matchMedia mock flips.
- "Done when":
  - Unit test red before, green after ✔. Before: `Expected attribute data-narrow="true", Received: null`. After: 27/27 in `AppFrame.test.tsx`.
  - Throttled reproduction rates ✔ (honest: no red, see table).
  - Fixed spec 30/30 normally ✔ (`--repeat-each=30 --workers=4`, 30 passed). Under throttle the same assertion sequence is variant (c) below: 30/30 at 4x, 10x and 20x. (The committed spec itself was not run under throttle; (c) is a copy of it plus the CDP session.)
  - Existing app-frame tests green ✔ (G1 vitest 1695 passed).
  - Quick gate green, run in full after the commit, no prettier/eslint fix needed.
- Quick gates: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (354s)` (`--paths app/src/app-frame,app/e2e`).

## Reproduction (throwaway `r22-repro.spec.ts`, untracked, deleted before the commit)
CDP `Emulation.setCPUThrottlingRate` set after `openApp`, React build, headless Chromium on Linux, 30 repeats each.
(a) the old test verbatim; (b) open the peek at 640, then `setViewportSize(1280)` and `setViewportSize(640)` back to back, no wait, expect Today hidden; (c) the fixed sequence.

| Throttle | (a) old test | (b) back-to-back | (c) fixed |
|---|---|---|---|
| 4x (4 workers) | 30/30 green | 30/30 green | 30/30 green |
| 10x (4 workers) | 30/30 green | 30/30 green | 30/30 green |
| 20x (3 workers, `--timeout=120000`) | 30/30 green | 30/30 green | 30/30 green |

So (a) and (b) did not go red on Linux at any rate: the Linux renderer delivers the media change before the second resize. The failure is only evidenced by the macOS trace, not reproduced here. Per the plan this is stated plainly; macOS confirmation comes from CI (3 green runs before R22 is closed).

Discarded runs, for the record (not counted above): two 20x attempts were invalid.
- 4 workers, default 30 s timeout: 41 of 90 ended in test timeouts on every variant alike, including setup steps (`setViewportSize` timed out). The host was loaded (load average 9-12) and 20x throttling made the setup slow. Not a race signal.
- 2 workers, 90 s timeout, wrapped in `timeout 590`: the wrapper killed the dev server at ~10 min and the remaining tests failed with `ERR_CONNECTION_REFUSED` (first 48 passed). My wrapper, not the app. Re-run without the wrapper gave the 90/90 above (23.9 min).

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `AppFrame.test.tsx` "tells the page whether the frame has seen the narrow window (a test contract)" | `data-narrow` follows the media query true/false/true | none |
| `e2e/a11y/sidebar-narrow.spec.ts` (changed) | the spec narrows again only after the frame reports the wide window; final `toBeHidden` unchanged | P15.04a F1 |

## Decisions & assumptions
Owner answers applied: A-APPLE-WEB (smallest change in the redesign lane; no visual or token change: one data attribute), A-P16.01 and A-ANKI-REF (no effect on this step), the "all" set.
Skills loaded: accessibility-compliance, webapp-testing, diagnosing-bugs.
1. Master decisions followed: React only; `reflow.spec.ts:98` `waitForTimeout(500)` untouched (REFLOW-WAIT); `data-narrow` is a test contract (apple-designer told).
2. The stale background pollers and an orphaned 20x run left by the master's restart were killed by PID (mine; nothing of anyone else's touched) before new runs started.
3. The committed spec keeps `/// <reference lib="dom" />`; it is harmless now that nothing calls `page.evaluate`, and removing it was outside the minimal change.

## Requests to master
- Dependencies: none. CCRs: none. Cross-path edits: none.
- Follow-up: close R22 only after 3 green macOS runs (master decision). `data-narrow` must survive the AW steps.

## Risks noticed
- The fix is unproven on macOS until CI runs it; Linux never failed the old test either, so a green Linux run says nothing about the race. The argument for the fix is the mechanism (the spec now waits on what the app has committed, `useSyncExternalStore` makes narrow flag and peek reset commit in one render), not a measured before/after.
- Any other spec that resizes the viewport and then trusts a rAF probe has the same shape (`reflow.spec.ts` is REFLOW-WAIT).

## Screenshots
Not a visual change; none.
