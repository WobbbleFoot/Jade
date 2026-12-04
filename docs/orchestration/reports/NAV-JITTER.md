# Report: NAV-JITTER

**Agent:** apple-designer. Helpers: nj-a1 (measurement spec), njr (A2-1), njw (A2-3), all Opus. I read every diff and merged each one. The jitter guards are the assistant's (JITTER-E2E-HELPER).
**Plan:** the owner-approved master plan `UI-JITTER-THEMES-plan.md` (branch `record`), Lane A. Session plan: A1 measure, A2 fixes red first, A3 re-measure, A4 only if measured.
**Owner answers:** A-NAV-JITTER (the report), **A-NAV-DATA-WAIT** (A2-3 = the short wait, chosen in my session on 2026-12-04, recorded by the master).
**Spec:** DESIGN_SYSTEM §2.5: "Screen change" steps (`ea646f34`) and "Hold, then swap" (`a49fd456`).
**Branch:** `agent/apple-designer/NAV-JITTER`.

## Summary
The owner's words (A-NAV-JITTER): "When clicking between decks and today, … a lot of what i imagine UI redrawing in the background which causes a lot of jitter." The measurement found two causes, and both are fixed:
1. **Rises replayed on parts already shown (A2-1).** The Today hero, the Decks header (title, New Deck) and the deck page hero got their `data-enter` mark only when the data landed, so their `screen-rise` restarted on something already visible. Now they carry the mark from the first render, and no element gains a mark later. Data landing never replays a rise.
2. **Frozen paint (A2-3).** The view transition's update callback waited for the new screen's first data for up to the rest of the 150 ms hold, and painting is paused for that whole time. The production build was no better than dev (prod gaps 65–183 ms), so this is not React dev-mode overhead. On the owner's choice (A-NAV-DATA-WAIT, "Short wait"), the callback now waits at most `SNAPSHOT_WAIT_MS = 50` ms. Slower data fills in place with no rise. `after` (scroll restore, focus) still waits for readiness within the hold, outside the callback.

Dropped after measuring: the crossfade dip (≤ 1.7 %) and toolbar fades (only the Back button's own press feedback). **A4 (toolbar blur) is not dropped, it is routed:** WebKitGTK is still unmeasured, and the root cause goes to **TOOLBAR-MATERIAL-UNSCROLLED** (queued: the `backdrop-filter` is on only while the screen is scrolled, `Toolbar.tsx:73`). The degrade ladder for slow devices goes to **AW-MOTION-b**. Remount and refetch on a revisit is Lane B (SCREEN-DATA-WARM, ui-authoring), which rebases after this merge.

## Files
- `app/src/app-frame/screen-transition.ts` (+ `.test.ts`), `ScreenReady.tsx` (comment)
- `app/src/features/home/TodayScreen.tsx`, `DecksScreen.tsx`, `features/deck/DeckOverview.tsx`, plus `home.test.tsx`, `decks.test.tsx`, `deck.test.tsx`
- `app/e2e/smooth/nav-jitter.spec.ts` (new, opt-in `@jitter`, asserts nothing)
- `app/e2e/smooth/jitter.ts`, `jitter.spec.ts` (the assistant's, from `1a13f8d0`; markers removed)
- `app/playwright.config.ts` (+6: grepInvert built from opt-in tags; **granted by the master**)
- `docs/DESIGN_SYSTEM.md` §2.5

## Commits
- A1: `c6b9b320` measuring spec + config (nj-a1, merged `384ad3c7`)
- A2-1: red `8970192f` → fix `580004cf` (njr, merged `776f9ed4`); §2.5 `ea646f34`
- Guards: `3c654ddd`
- A2-3: red `b0d2c63c` → fix `f19e8772` (njw, merged `cb780e40`); §2.5 `a49fd456`
- origin/main merged: `67859753` (FLAKE), then `30d8bb11` (WEBVIEW-MOTION-PROBE)

## Tests (all seen red first)
- **A2-1** (jsdom): on Today, Decks and the deck page, an element drawn while loading carries its mark from the first render and never gains one. Red at `8970192f` on exactly the measured elements (Today's summary none→1; Decks header none→1 and New Deck none→2; deck hero none→1). Green after the fix; red again on revert. **Spec change:** three AW-MOTION-a tests asserted "no marks while loading", the old rule that caused the replays. Their *loading* expectation now matches the new rule (Today ["1"], Decks ["1","2"], deck ["1"]). The loaded assertions are unchanged.
- **A2-3** (jsdom, fake View Transitions API, fake timers), in `screen-transition.test.ts`, "the short wait for data with painting paused":
  - a. Data at 120 ms: the callback settles by ~55 ms and `after` has not run; `after` runs once when the data lands.
  - b. Data at 20 ms: the callback settles right after the data.
  - c. No data: the callback settles at ~50 ms; `after` runs at the hold's end.
  - d. The `ended` signal stays alive past the callback and aborts when the whole wait ends.
  - e. A newer navigation during the post-callback wait: only the newer `after` runs.
  - a, c and e were red on the old code (3 failed, 27 passed). b and d guard against a wrong fix. Green 30/30; red again on revert.
- **Jitter guards** (`jitter.spec.ts`, data 300 ms late): Today→Decks and Decks→Today were red on `fcec2786` (the assistant's run) and carried `test.fail`. With A2-1 both reported "Expected to fail, but passed". The markers are removed; 9/9.
- **G1 note (from the master):** G1 flags a 5th skip, `jitter.spec.ts:22`, the Chromium-only guard. The reason is APPROVED by the master, and `ignored.ts` goes 4→5 in metrics.json at the NAV-JITTER merge.

## Results (headless Chromium, mock IPC, 1280×800, light; 16 navigations per run: Today→Decks, Decks→deck, Back, Decks→Today × latency 0/200 × cold/warm)
| | A1 (main, dev, load ~31) | after A2-1 (prod) | after A2-1 + A2-3 (prod, 2 runs) |
|---|---|---|---|
| Late rises on parts already shown | 1–2 in 4 of 16 runs | 0 | 0 (0 in all 64 runs, dev + prod) |
| Longest frame gap, latency 0 (median) | 187–368 range | 85 ms | 60–66 ms |
| Longest frame gap, latency 200 (median) | (dev) | 150 ms | 78–102 ms |
| Update callback, latency 200 (median) | | 143 ms | 80–104 ms |
| Press → transition finished, latency 0 / 200 (median) | | 431 / 490 ms | 362 / 419 ms |
| Layout shift (max) | ≤ 0.0002 | 0.0002 | 0.0002 |

- Dev, latency 200, after: gap median 130 → 87 ms.
- Remaining gap (~50–80 ms): the 50 ms wait plus the commit render of the incoming screen (`flushSync`). Outliers up to ~150–180 ms are runs where the commit took ~65 ms under load 6–7.
- **Back scroll probe** (a scratch spec, not committed): the Decks list was saved at 92 px; Back at data latency 0/100/300, dev and prod. 0 painted frames showed rows at the wrong offset. Scroll restore outside the callback causes no jump.
- **Not measured here: the real window (WebKitGTK).** The master agreed to skip it in this step, provided each part is named (no silent deferral):
  - The plan's check of `startViewTransition` and frame times in the real Tauri window goes to **WEBVIEW-MOTION-PROBE** (merged in BATCH-72 at main `30d8bb11`) and its queued idle-machine rerun.
  - WebKit runs of e2e/nav go to **AW-MOTION-c** (open).
  - The owner sees it in `just dev` after the merge.

## Checks
- `just check-fast` OK after A2-3 (21 changed files).
- Playwright (Chromium, my slots): jitter guards 9/9; `e2e/nav` + `e2e/smooth` workers=2 **50/50**. These include check 7 (Reduce Motion: the 150 ms crossfade only), today row 16 (Reduce Motion) and the specs njw flagged as at risk (`smooth/today.spec.ts:50`, `smooth/decks.spec.ts:48`, `nav/screen-change.spec.ts:393–450`). nav-jitter dev and prod 16/16 each.
- Full `--level merge` gate (GATES_SCANS=all) on `e7f00fa8`, the reviewed head: `PASS G0 G4 G5 G6 G7 G8 · SKIP G2 G3 · FAIL G1`.
  - G1: vitest 3165/3165, nextest pass. Playwright 1425/1427: the 2 failures were [webkit] `custom-scheduling.security.spec.ts:159` and `:165` (the sandbox replied "timeout, retry: true", load 22–23; not my paths, same family as SEB's `:142`). Rerun once unchanged: 2/2 pass.
  - G6 had no picture update. G7: bundle total 2405308 B, startup 535399 B.
- After review r1 (head below): quick gate and e2e/nav + smooth, see "Review rounds".

## Visible changes for the owner
- The Decks header and the heroes rise on every forward visit, including empty and failed loads. Before, the Decks header rose only when the list had loaded. They never rise again when the data lands.
- The click on Today/Decks/a deck answers sooner. A first visit whose data is slower than 50 ms shows the screen's loading outline for a moment, then the content fills in place.

## Review rounds
- **r1 (master: CHANGES_REQUESTED, small; code sound).** Fixes by helper njf (Opus high), each diff read by me, merged `1abb6ccc`. My docs edits are in `27f439f3`.
  - **User scroll kept:** with data between 50 and 150 ms, `after` restores scroll on the live screen. `scroll-memory.ts` now arms a watch at the commit's `save()` (capture listeners on `<main>` for wheel, touchstart, keydown, pointerdown, or a scroll of the incoming screen's scroller), and `restore()` does nothing if the user took over. Red `50eba40d` (8 fail) → `9b265178` (22/22); red again on revert. AppFrame unchanged.
  - **Late `after` errors:** `rest.then(done).catch(...)` reports with `console.error("frame: …")`. Red `445ab09b` (an unhandled rejection) → `9dd739f7`; red again on revert.
  - **Shared test helper:** `src/test/enter-marks.ts`. Today, Decks and the deck page also assert the same DOM node across loading → loaded (`toBe`); a forced `key=` remount turns it red.
  - **Titles:** "reveals bug: …" titles renamed to the behaviour they guard.
  - **Optional items:** `within()` clears its timer (red `e0ec0a8a` → `adb28f59`); the `SCREEN_HOLD_MS` comment corrected; the nav-jitter probe's names kept apart from `jitter.ts` (`installNavProbe`, `__navJitter`), and its header says when to delete it.
  - **Report and spec:** A4 routed (TOOLBAR-MATERIAL-UNSCROLLED, AW-MOTION-b); NAV-COMMIT-RENDER named; §2.5 says "once SCREEN-DATA-WARM lands".
  - vitest app-frame + home + deck: 389/389.
  - On the r1 head: quick gate `GATES_SCANS=all` `PASS G0 G8 · FAIL G1` (vitest 3180/3180). The G1 failure is only the skip count, 5 > 4: the one new skip is `jitter.spec.ts:22`, the Chromium-only guard approved by the master (see Tests). e2e/nav + e2e/smooth with workers=2: 50/50.

## Known limits
- **Trackpad momentum (macOS):** wheel events that keep arriving after a Back's commit count as the user taking over, so the restore is skipped. This matches `follow()`, and those events scroll the new screen anyway.
- **Known item, high-gap runs:** the commit render itself (`flushSync` of the incoming screen, ~20–65 ms headless) still runs with painting paused. In 3–4 of 16 prod runs per pass it took ~65 ms and the gap reached ~130–180 ms (load 6–7). Making it cheaper is per-screen render work. It is not part of this step: it is step **NAV-COMMIT-RENDER** (in the master's QUEUE), to be measured in the real window (WEBVIEW-MOTION-PROBE rerun) before choosing a fix.
- Revisits still remount and refetch until Lane B lands (they then show the kept data on frame 1).
