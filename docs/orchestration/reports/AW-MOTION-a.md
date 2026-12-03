# Report AW-MOTION-a: how the main window moves between screens

Plan 10, owner-approved 2026-12-03 ("Screen-change motion (Recommended)"). This is the first of three merges: (a) the change, the hold, scroll and focus; (b) the shared element, the reveal, the frame probe and the degrade ladder; (c) the WebKit runs and the owner's check.

**How the work was done.** The owner asked mid-step: "Can you assign more smaller chunk coding work to your own subagents insead of coding everything yourself?" and "and you act more as their overseer". So, after a2 (which I wrote myself), every chunk went to a helper:
- each helper had its own worktree and branch and a written brief;
- I read every diff, sent two back for changes, and merged them into `agent/apple-designer/AW-MOTION-a`;
- the two Playwright slots were the master's.

## Summary

- **One door for every route change** (`app-frame/screen-transition.ts`, `changeScreen`):
  - `document.startViewTransition`, feature-detected;
  - the old screen holds for at most 150 ms while the new one's code loads;
  - the swap is flushed inside the transition;
  - a wait, within the hold, for the new screen's first data (`ScreenReady.tsx`);
  - `data-nav` and `data-screen-kind` on `<html>`;
  - a newer navigation wins.
  Without the API it is a plain swap. Go, Back, Forward and a screen's own exit all use it; the launch route does not (it runs during render, before the first paint).
- **Preload:**
  - every screen can be preloaded;
  - a fetched screen renders on its first frame (a sync thenable for `lazy`), so the new snapshot is never a loading state;
  - code loads on hover or focus of the sidebar items, deck tiles, deck rows and Study buttons (`preload-intent.ts`, `data-screen-intent`).
- **Motion** (theme.css "Screen change"; tokens only; opacity and translate only):
  - the old screen fades in `dur.micro`;
  - forward to a title screen, the new one fades in and up to three marked parts rise 8 px, 30 ms apart;
  - on Back the whole screen settles from above, and forward to a tool screen from below (the `spring.smooth` curve over `dur.medium`);
  - no group animation;
  - Reduce Motion: a 150 ms linear crossfade only.
- **Scroll:** kept per history entry (`entryKey`); Back and Forward restore, a new visit starts at the top. Each screen's scroller carries `data-screen-scroller`.
- **Toolbar:** its hairline and fill show only once the screen's scroller is past the top. It's one opacity layer; the `Toolbar` prop defaults to shown everywhere else.
- **Focus** (§4):
  - from the page (or nowhere), focus moves to the new screen's h1, with no ring and no scroll; from the sidebar, toolbar or palette, it stays;
  - a heading that arrives late (the code or data still loading) is followed for up to 3 s, and the wait stops at any key, any pointer press, or focus elsewhere (`follow-heading.ts`);
  - every state of every screen has exactly one h1 (Settings had two; the code-loading fallback had none).
- **Spec:** DESIGN_SYSTEM §2.5 and §4 now say what is built (`531fce51`).

## Helpers and review

| Chunk | Helper commit(s) | My review |
|---|---|---|
| a2: keys, `changeScreen`, readiness, preload, AppFrame wiring | mine, `ff91fb03` | — |
| a3: CSS and `data-enter` marks | `38afe121`, `d4812bec` | sent back: no root `:has()` (WebKitGTK style invalidation), so the kind now sits on `<html>`; deck page = hero + the whole Coming up tile |
| a4: scroll and focus | `87eb92ac` | accepted |
| a4: hairline and preload on intent | `848b659b` | accepted; one tweak (inner scrollers don't count) went into the fix chunk |
| Review fixes: hairline scroller, one h1 on Settings, h1 in the loading fallback | `f922c4c5`, `d380a07e` | accepted; the loading-fallback h1 was its own finding, which I sent back to close |
| a5: e2e specs; Study preload hint; no group animation | `10bc8727`, `75bab52c`, `ae231d25` | accepted |
| Focus bug found by the e2e run (high effort) | `6cdc0176` | accepted |
| Frame pictures | `9aa9ac33` | approved after comparing old and new |
| Loading skeleton: `ScreenSkeleton` replaces the spinner page as the code-loading fallback | `d1f3499a` | accepted; found that **no error boundary exists**, so a failed screen import blanks the window (follow-up SCREEN-ERROR-BOUNDARY) |
| Contact sheets (0.1× CDP) | `2aacb326`, then `cf196c22` | the first sheet showed a **real bug**: forward to a title screen, the old screen was blank (the marks were set before the old snapshot, so its `data-enter` parts restarted their rise from 0). Fixed by a high-effort helper (`ea7b6d6f`: the marks are set inside the update callback); re-shot |

## Checks

- `just check-fast`, exit 0, at every merge (latest: 1297 tests).
- **Playwright slot 1:** nav spec ×3 gave 24 passed and 3 failed. All 3 were one test that found a **real bug** (Enter on a deck tile left focus on `<body>`). It was fixed, not loosened.
- **Playwright slot 2** (Chromium, 1 worker):
  - nav ×3: 27/27;
  - `smooth/`: 27/27, first try;
  - lazy-modules: 4/4;
  - `a11y/keyboard.flows`: 27/27;
  - `i18n/rtl`: 38/38;
  - visual, no update: 448 passed and 4 failed, exactly the four expected frame pictures, re-shot and confirmed.
- **Run 3** (Chromium, 1 worker): nav spec 10/10, including "the old screen is captured as it stands" (only ever run on the fixed code; the bug is proven by the unit and frame tests, which were red on revert); `screen-skeleton` baselines written with `missing` (light, dark, light-hc) and a11y 3/3.
- **Contact sheets** (`assets/AW-MOTION-a/`):
  - `screen-change-forward-light.png`: Today is visible at t=7 ms, fades as Decks' parts rise, and Decks alone shows from about 110 ms;
  - `screen-change-back-dark.png`: Decks crossfades into Today, which settles down from above;
  - `screen-change-reduced-light.png`: opacity only.
  The sidebar and toolbar don't move in any of them.
- **Probe** (a1, `study-reviewer`): a view-transition snapshot captures the card iframe in Chromium and Playwright WebKit (colours 180/180 and 246/246), so Study needs no fallback.

## Tests (all seen red first unless marked)

- **Unit** (`app-frame/`):
  - history keys;
  - `changeScreen`: plain swap, level 0, one transition per navigation, newer wins, hold ≤ 150 ms, readiness within the hold, `data-nav` kept, kind on `<html>` and cleared on an instant swap, plain-path `after` waits for readiness;
  - preload: every screen; a fetched screen renders without the fallback;
  - readiness ×3;
  - frame: one transition each way;
  - scroll restore and focus to h1, in both modes;
  - a late heading and a replaced stand-in, in both modes, red → green → red on revert;
  - `follow-heading` ×9, with mutation checks;
  - one h1 on Settings, loaded and loading;
  - one h1 while code loads;
  - `useScrolledUnder` ×4;
  - `preload-intent` ×4.
  - Guards, green from the start: a new visit starts at top; sidebar focus is kept; `screenKind("settings")`.
- **Primitives:** Toolbar hairline default and `scrolled={false}`; Sidebar `data-screen-intent`.
- **CSS:** `design/screen-change-css.test.ts`:
  - root excluded, main named, pointer-events none, group clip and no animation;
  - Reduce Motion is a crossfade only;
  - the forward rise uses tokens;
  - no raw values;
  - no `:has(`.
- **Screens:** `data-enter` marks on Today, Decks and the deck page (loaded only); Study preload hints.
- **e2e** `e2e/nav/screen-change.spec.ts`: check 4, scroll, check 5 (key and click mid-transition), focus (tile and sidebar), check 7, row 6, rise and settle, and the old screen captured as it stands.
- **Marks after the snapshot:** a unit test that the old snapshot is taken under the previous marks (red, green, red on revert); the frame test asserts both moments.
- **Skeleton** (11 tests): nothing before 150 ms, then the shape; `aria-busy` and status text; one h1; no spinner.
- **Existing tests:** none were weakened. Every existing frame test passes unchanged (jsdom has no `startViewTransition`).

## Departures from plan 10

1. **Owner instruction mid-step:** the coding went to helpers; I oversaw (above).
2. **The settle curve:** it is `spring.smooth`'s curve compressed to `dur.medium` (300 ms), not its natural 480 ms, so the change ends within the 300 ms budget. The spec says so now.
3. **The launch route** stays a direct state change: it is set during render, before the first paint, so there is nothing to transition from.
4. **Deck page steps:** hero + the whole Coming up tile, not hero / heading / tiles. A heading rising inside a still tile reads as a glitch.
5. **The spinner page is gone**: the code-loading fallback is the delayed skeleton. The "spinner page on failure" of §2.5 never existed, because there is no error boundary; that is SCREEN-ERROR-BOUNDARY, next in my lane.
6. **`data-nav` stays until the next navigation**, instead of being removed when the transition finishes, so a rise still running isn't cut. An instant swap clears it.

## Known limits (stated plainly)

- No restore inside Insights' sub-views or the wide Notetypes Cards tab: neither has one outer scroller.
- Without the API, focus and scroll land up to 150 ms after the commit.
- `follow-heading` watches added and removed nodes, not a heading that later stops being hidden.
- **Keyboard open with no dwell:** focus arrives first, and the code is still loading, so the screen goes through the code-loading fallback (now the skeleton) before the deck page. Check 4 hovers first, as a pointer user does.
- The first-paint flash is THEME-BOOT (platform), not this step.

## Follow-ups

- **AW-MOTION-b:** the shared element, the below-fold reveal, `frame-probe.ts`, the degrade ladder (and its CSS levels), the motion-lab readout, the 4× CPU throttle.
- **AW-MOTION-c:** WebKit runs of `e2e/nav` and `e2e/smooth` (D8), the real WebKitGTK window, the owner's check.
- **SCREEN-ERROR-BOUNDARY** (mine, next): a per-screen error state with Retry; today a failed screen import unmounts the whole root.
- **ROW-MENU-BUBBLE** (DeckList ••• click also opens the deck): after this step.

## Head and spec

Code head: see the review request. DESIGN_SYSTEM §2.5 and §4 updated in this step.

## Review round 1 (master: CHANGES_REQUESTED; fixed by two high-effort helpers and me)

| # | Finding | Fix | Test (red → green → red on revert unless noted) |
|---|---|---|---|
| 1 MUST | Choosing the screen on show didn't cancel a pending change | `cancelScreenChange()` in `move`'s same-screen branch (`de00b3a3`). The sidebar case never reached `move` (its row was still selected), so the sidebar's selection now follows a waiting change via `waitingFor` (`0b7fa27f`); the title still follows the route | supersede: "choosing the screen on show while a change waits cancels it"; "Today in the sidebar while a change to Decks waits stays on Today"; unit `cancelScreenChange` |
| 2 MUST | The first focus move could take a field's focus | New rule: follow the heading only when focus is on `<body>`. `followHeading` starts with `check()`; `focusWasOnPage` removed. This also covers a palette closing onto a removed element | "a field in the new screen keeps focus" and "focus left on nothing goes to the heading", both modes; follow-heading "leaves focus that is somewhere" |
| 3 SHOULD | Scroll restored once, so it clamped | `scroll-memory.ts`: retries as the content grows (Mutation/ResizeObserver) until reached; stops on user input, a foreign scroll, the next navigation, or 3 s (`139cbdfe`) | "lands on the saved offset when the content grows"; the stop guards proven by removing them |
| 4 SHOULD | Target computed at call time, update applied at commit; a skipped change still restored scroll | A `pending` chain: each change builds from the waiting state and commits its whole `next`; a superseded change does nothing (an early return in the update callback, no `after`) | "two Backs during the hold" and "within one frame" land two steps back; "skipped change commits nothing"; "superseded runs no `after`" |
| 5 SHOULD | Hairline per route only; per-tab scrollers swapped offsets | `useScrolledUnder` re-reads on a scroller swap; positions keyed by entry + scroller name; names on every Settings and Notetypes tab (the last three by me, `0d9dab7b`) | "re-reads when a tab switch puts a new scroller in"; "doesn't put one tab's position into another tab's scroller"; "every Settings tab's scroller has its own name" (red with the names stashed) |
| 6 SHOULD | §2.5 promised a spinner page on failure | Reworded: no error state yet, SCREEN-ERROR-BOUNDARY (`ac6359af`) | doc |
| 7 SHOULD | a1 lab section not built | **Departure, declared:** deferred to AW-MOTION-b (b3 builds the motion-lab panel); the a1 probe was a scratch spec | — |
| 8 NIT | Timed-out readiness waiters kept | `ready(ended: AbortSignal)` drops them; the wait is for the screen actually shown (Insights off → Today) | "the wait is dropped once it ends"; "Back to an Insights visit with Insights off waits for Today" |
| 9 NIT | Late-mounting parts rise again | Kept by design and documented in §2.5: parts that first appear after the change rise once; a refresh of shown parts never replays | doc |
| 10 NIT | `level` never passed | §2.5: the ladder isn't wired until AW-MOTION-b | doc |
| 11 NIT | Smells | preload-intent retries a failed preload (tested). Kept: `screenIntent` stays `string` (a generic primitive mustn't import app-frame types); SCREEN_HOLD_MS = SKELETON_DELAY_MS on purpose (the skeleton appears as the hold ends); the screens.tsx tables are deferred | "asks again for a screen whose preload failed" |
| — | Unverified: palette onto a removed element | Covered by the rule in 2 | see 2 |
| — | WCAG 2.4.7 | §4 note: the programmatically focused h1 isn't a control and isn't in the tab order, so it has no ring; the next Tab continues into the screen | doc |

**Checks after round 1:**
- origin/main `b51cb58e` merged in;
- check-fast 0 (1343);
- quick gate: G0 PASS, G8 PASS, G1 4 > 3 (the approved conditional skip);
- e2e (Chromium, 1 worker, beside builds): nav ×2 19/20, then 10/10; smooth 27/27.
- **The one nav failure was the row-6 test's own premise.** Runner clicks came 122–146 ms apart under load (1 of 3 on rerun). The presses are now dispatched in the page 40 ms apart (`8ea67ea7`); every assertion is unchanged; 5/5.
- An earlier check-fast failure in `browser/paged.test.tsx` was the BROWSER-ACTIVE-GEN bug, fixed on main.

## Review round 2 (master: CHANGES_REQUESTED, the last round; everything fixed now, nothing deferred)

| # | Finding | Fix | Test (red → green → red on revert unless noted) |
|---|---|---|---|
| 1 BLOCKING | A committed change could lose its `after` when a later change was cancelled | `screen-transition.ts` keeps what the screen on show is `owed`. `settle()` runs that `after` once, at its own wait's end or at `cancelScreenChange()`, which runs before `navNow` moves. `stopFollow` moved into the commit, so a cancel can't cut the on-show heading follow (`b0569752`) | Frame (Today held loading): Forward then Back; Go › Today; sidebar Today; wait ended before the cancel. Unit: cancel during and after the wait (runs once). Focus-follow kept after a cancel |
| 1b (found while fixing) | The cancel also cut the on-show screen's entrance (it skipped A's committed, still-running transition) | `running` records `committed`. `cancelScreenChange` skips only an uncommitted transition; a new change still ends any (`f0b9b063`) | "cancelling a change waiting in the hold doesn't cut the on-show screen's entrance"; guard: an uncommitted one is still skipped |
| 2 BLOCKING | The preload retry was dead in the app (the real `preloadScreen` never rejected) | `preloadScreen` resolves to `false` when the code failed (never rejects; `main.tsx` uses `void`). The installer re-allows on `false` or a rejection (`ffd2c590`) | **Through the real `preloadScreen`** with a failing mocked Browser module: the second hover asks again; after a success it doesn't (each half reverted alone → red) |
| 3 | `save()` overwrote a good position (a restore still clamped; two quick Backs) | `save` keeps the target while that entry's restore is unfinished and the scroller is where the restore left it; a real user scroll is saved as is | Leaving mid-restore; a second Back before the restore reached it; entry left before its restore started; guard: the user's own scroll is saved |
| 4 | History index off by one with Insights off (the first branch tested `update(navNow)`) | The same-screen check uses `pending ?? navNow`, as the rest of `move` does | Insights off, Forward held, then Back: Back/Forward state and the next Forward are right |
| — (found by a helper) | Plain path: two navigations in one tick saved the old DOM's position under the new entry | A `rendered` ref guards the save (the DOM must be the screen being saved) | Plain path, two in a tick, then Back/Back/Forward/Forward: 0/120/0/50 |
| 5 nits | `swap` finally; ResizeObserver misses later rows; unmount cleanup; hairline MutationObserver over all of main; ScreenReady doc; `SCROLLER` duplicate; `ScrollMemory.cancel` unused; the Insights rule repeated | `try/finally`; new rows are observed as added; cleanup calls `cancelScreenChange()`, stops the follow and calls `scrollMemory.cancel()`; the hairline re-reads one frame after a click or keyup in `<main>` (no DOM observer); doc rewritten; `SCREEN_SCROLLER` exported once; `shownRoute()` once | "a commit that throws still drops the wait" (both modes); "follows a row that grows after it was added"; "unmount during the hold commits nothing"; "doesn't look for the scroller on DOM changes without input" |
| 6 | Row 6 narrower | The sidebar's own items (`sidebarItem`), hovered first, each focused as its in-page press begins; assertions unchanged (`3fa55849`) | e2e |

**Existing tests changed in round 2** (before → after):
- `useScrolledUnder` "re-reads when a tab switch puts a new scroller in": the trigger was a prop rerender; now it's a click on a tab button in `<main>`. The assertions are the same, plus a keyboard twin.
- `screen-preload` "loads every main-window screen's code": `resolves.toBeUndefined()` → `resolves.toBe(true)` (the new return type).
- Two preload mocks now return a boolean.
- No assertion was weakened.

**Known limits added:**
- A lazily loaded tab panel, or a tab shortcut with focus outside `<main>`, re-reads the hairline at the next scroll.
- Go › Today while a change waits adds a history entry, the same as if that change had finished.

**Checks after round 2** (code head `31e2d474`):
- check-fast 0 (1368);
- e2e (Chromium, 1 worker, beside builds): nav ×2 20/20; smooth 27/27 and keyboard.flows 27/27 (54/54);
- no server left.

## Merge (§12)

**Pictures changed in this step:**
- frame-light, frame-dark, frame-light-hc, frame-reduced-motion (the toolbar hairline shows only when scrolled);
- io-question-light, io-question-dark, io-answer-light, io-answer-dark;
- new: screen-skeleton-light, screen-skeleton-dark, screen-skeleton-light-hc.

**The IO pictures** were found by the local merge G6, not by my slot-2 run, which covered the gallery spec only (my miss). They show the same toolbar-only change, measured at 2% fuzz as rows 0–48 only (light 1030 px, dark 3340 px; 0 px below). The master approved them before the merge.

## Fix-forward (after the revert `44ba3728`)

**Why:** main's CI went red on my merge `c5ae6a35`: G7 (startup 532251 B over 523060), `a11y/palette-opener.spec.ts` (a real race), and row 6's premise (106 ms on the runner). The master reverted it; the lock stayed with me.

**Commits on the branch, in order:**
- `cd5bb4f6` merge origin/main `44ba3728`; `18cd92b9` revert of the revert. The app diff against the reviewed head `20286402` is **empty**.
- `568bd0a5` row 6 split: 6a (presses in one task, the newer wins) and 6b (real clicks, the second mid-change, the premise asserted).
- `a2be722f` (helper "pal", merged `6156b89a`): `bus.onHandlersChange`; an open palette re-reads its items. Cross-path `platform/bus.ts` granted by the master.
- `e1fe43bd` merge origin/main `8fc40daf`.
- `cb2aa254` metrics `startup_bytes 532413` (owner A-G7-RELOCK).
- **Fix-forward review (master: APPROVE with conditions), helper "ff2", merged `495fbd39`:**
  1. The palette's highlight is kept by item id (`ee121ade` red, `dda50154` red for the default option, `620c292a` fix). Red: `expected 'Undo' to be 'Find'`, `expected 'Sync' to be 'Undo'`.
  2. The palette reads once more right after it subscribes (same fix commit; red `ee121ade`: `expected [ 'Undo', 'Find' ] to deeply equal [ 'Sync', 'Undo', 'Find' ]`). Each was red again on revert.
  3. Row 6a asserts exactly one transition (`["forward"]`: the first navigation gives way in the hold, since `changeScreen` always awaits `prepare()`), then Back lands on **Statistics**, which a single navigation can't produce (`91f60a0a`). The no-op `await` is gone.
  4. A throwing handlers-change watcher goes to `onError`; `register` completes (`66053155` red, `0f156211` fix).
  - Nits taken: `getItemsRef` in `useLayoutEffect`; the `WatchItems` type.

**Checks:**
- Full `--level merge` on `cb2aa254`: `PASS G0 G1 G4 G5 G6 G7 G8 · SKIP G2 G3` (2228 s). G1 rust 292, vitest 3094, e2e 1410; G6 1051 passed, no update; G7 startup 532413 B (baseline 532413).
- Pictures vs origin/main: exactly the 11 listed under "Merge (§12)".
- On `495fbd39`: palette + bus vitest 65/65; `just check-fast` OK (3099 tests); `e2e/nav` ×3 33/33; `a11y/palette-opener` ×3 12/12.
- On `495fbd39`: quick gate `GATES_SCANS=all` `PASS G0 G1 G8` (vitest 3099, scans 2); **G7 re-measured: startup 532435 B (baseline 532413, +22 B; limit +10%)**, total 2401277 B.
