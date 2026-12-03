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
