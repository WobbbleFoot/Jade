# Plan 10: AW-MOTION (P19.06): how the app moves between screens

## In plain words (for wobbblefoot)

Today, changing screens is a hard cut. The old screen vanishes, the new one appears, and Back always lands you at the top of the page. This step makes screen changes feel like Apple's, as the spec and plan 4 describe:

- **The change itself.** The old screen fades out quickly (0.12 s). The new one fades in:
  - going forward to a screen with a title, its parts rise softly into place, one after another;
  - going Back, the screen settles in from the other direction;
  - it's all done within 0.3 s, and only the page moves (the sidebar and toolbar stay still).
- **No waiting, no flashing.** The next screen's code loads while you point at the link. If it isn't ready, the old screen stays up for at most 0.15 s, then a skeleton shaped like the screen shows. The spinner page appears only if loading fails.
- **The deck's name travels.** On Today, the deck tile's name glides into the deck page's title.
- **Back remembers where you were.** Back and Forward return to your scroll position, and a new screen starts at the top. The toolbar gains its thin line only once something scrolls under it.
- **Keys and focus.** A key pressed right after a change acts on the new screen. Clicks land at once, even mid-change.
- **Reduce Motion.** Only a soft 0.15 s crossfade, nothing that moves.
- **Slow machines.** A built-in timer watches how smooth each change was. If a machine keeps struggling, the app steps down by itself: no travelling name, then fade only, then instant. The motion lab and the dev console show the numbers.

At the end I'll ask you to run one check on your own laptop (`just dev`): the timer must read worst ≤ 34 ms and typical ≤ 17 ms.

Nothing about what any screen does changes.

## Context

- **Owner, this session**, verbatim option: "Screen-change motion (Recommended)". AW-REF-c (Study) still waits for CCR-STUDY-SUMMARY, so AW-MOTION goes now, as plan 4 foresaw ("AW-MOTION (while the core values land)").
- **Sources of the design:**
  - plan 4 §6 (approved: wiring, CSS, fallback, degrade ladder, motion lab first);
  - DESIGN_SYSTEM §2.5 "Screen change" and "Frame-time probe and the degrade ladder" (quoted in my survey), §4 ("focus lands where the user expects…");
  - APPLE_WEB_HANDOFF §9 checks 4, 5, 7 and 8, and plan-change-2 smoothness rows 1, 2, 6, 8, 10, 12, 13, 19, 20 and 23.
- **D8** (A-APPLE-WEB): a WebKit CI project for the nav and motion specs. `playwright.config.ts` is outside my paths, so that goes to the master.

## What I read (this session; two read-only surveys, checked against the files they name)

- `app-frame/navigation.ts`: entries have no key; `back`/`forward` only move the index.
- `AppFrame.tsx`:
  - `go`, `setNav(back/forward)`, the launch-route `setNav(initialNavigation(…))`, `study` (async, after `decksGet`);
  - `<main … overflow-auto>` with `<Screen key={screen:param}>`;
  - no transition, no focus move, no scroll restore.
- `screens.tsx`: `MODULES` glob plus `React.lazy`; `preloadScreen` covers only today and study (called from `main.tsx`); the `Suspense` fallback is `<Loading/>`.
- **Scrollers.** Every screen scrolls itself: home/deck share `SCREEN`; Stats, the Reviewer area, Insights, Settings and Notetypes have their own. `<main>` itself never scrolls. Insights already restores its own scroll between sub-views.
- **Toolbar.** Its hairline is always shown (`Toolbar.tsx:62`).
- **`DeckTile.tsx`.** The name's `<span>` sits inside the h3 button. **`DeckOverview.tsx`'s** h1 `deck-title` exists only after its data loads.
- **The Study card iframe** stays at opacity 0 until drawn (`CardFrame.tsx:305`).
- **Motion.**
  - `design/motion.ts` and the tokens (micro 120, crossfade 150, enter 240, stagger 30 ms, rise 8 px, `spring.smooth`, `ease.fade`);
  - the reduce-motion class updates live;
  - `motion-rules.test.ts` (transform/opacity only; no raw durations; KNOWN list);
  - no `frame-probe.ts`; MotionLab is only a spring tuner.
- **Playwright** 1.65.1: WebKit 27.2 is installed, but the `webkit` project runs one security spec only; no CPU throttle anywhere. `e2e/smooth/helpers.ts`: `nav`, `waitForScreen`, `runningAnimations`, `readShifts`.
- **WebKitGTK** 2.54.2 (the app's Linux engine): `startViewTransition`, `view-transition-name/class` and `animation-timeline: view()` are supported (handoff Appendix B). The iframe inside a snapshot is not yet probed.

### Where the sources no longer match the code

| Source | Code | Effect |
|---|---|---|
| §2.5: "A deck row's name becomes the Deck overview title" | the title renders only after the deck's data loads; a cold deck chunk suspends first | The hold (≤ 150 ms) waits for the deck page's ready signal. If the title isn't there by then, that change is a plain fade (no broken morph) |
| §2.5: "the spinner page appears only when a screen fails to load" | `Suspense fallback={<Loading/>}` shows on every cold screen | The fallback becomes the screen-shaped skeleton; `<Loading/>` stays only for a failed import |
| §4: "focus lands where the user expects" | focus is never moved; a tile's button unmounts and focus falls to `<body>` | Rule below |
| Plan 4: "`navigation.ts` gains a key per entry" | none | Added |

## The design

**One door for every route change.** `app-frame/screen-transition.ts` exports `changeScreen(next, { direction, from })`. `go`, Back, Forward, `onExit`, `study`, the palette, the sidebar, the overlays and the launch route all call it instead of `setNav`.
1. **Remember:** save the leaving screen's scroll position (the element marked `data-screen-scroller`) under its history entry's key. `navigation.ts` gives each entry a `key` (a counter).
2. **Hold:** start loading the incoming screen's code (`preloadScreen(screen): Promise`, which now covers every screen). If it is already loaded, carry on at once. If not, keep the old screen for at most 150 ms; after that, go on to the skeleton.
3. **Transition:** if `document.startViewTransition` exists and the motion level is above 0:
   - `startViewTransition(async () => { flushSync(() => setNav(next)); await ready(≤ remaining hold); restoreScroll(); })`;
   - `data-nav="forward|back"` on `<html>` gives the direction;
   - a second navigation calls `skipTransition()` on the running one.
   Without the API (jsdom, old engines) or at level 0, it is exactly today's `setNav`, so unit tests stay as they are.
4. **Ready signal:** `useScreenReady(isReady)` (in `app-frame/ScreenReady.tsx`). Today, Decks and the deck page report when their first data is in; any other screen is ready on mount.
5. **Focus:**
   - From the sidebar, toolbar or palette, focus stays where it was, so the next key keeps working there. This keeps the existing test "keeps focus in the sidebar".
   - From inside a screen (a tile, a link, the deck page's Back link), focus moves to the new screen's h1 (`tabIndex=-1`, no ring).
   - A key pressed during the change goes to the new screen. The DOM swaps before the animation and `::view-transition { pointer-events: none }`.
6. **Scroll:** Back and Forward restore the saved position after the new screen is ready (within the hold). Forward starts at the top.
7. **Toolbar hairline:** one capture-phase scroll listener sets `data-scrolled` on the frame; the hairline and the bar's material appear only then.

**CSS** (`design/theme.css`; tokens only; transform and opacity only):
- `:root { view-transition-name: none }`; `<main>` is `view-transition-name: screen`; the group is clipped to main; `::view-transition { pointer-events: none }`.
- **Old screen:** opacity out over `dur.micro` (120 ms) on `ease.fade`.
- **New screen, forward to a screen with a title:** fade in, and up to three marked parts (`data-enter="1|2|3"`: opening block, next heading, then all tiles) rise 8 px, 30 ms apart, `dur.enter` (240 ms) each, once.
- **Back, and tool screens:** the whole screen settles 8 px on `spring.smooth` (from above on Back).
- All done within 300 ms. The page tint takes no part.
- **Shared element:** at the moment of navigation from Today, the clicked tile's name gets `view-transition-name: deck-title`, and the deck page's h1 carries the same name. One pair at a time, so names stay unique. The morph uses `spring.smooth`.
- **Tiles below the fold:** fade and rise 8 px as they first enter view (`animation-timeline: view()` behind `@supports`; only on the reference screens' tile lists).
- **Reduce Motion:** the 150 ms crossfade only. No rise, stagger, shared element or scroll reveal. The class is live, so the OS switch takes effect at once.

**The frame probe and the degrade ladder** (`design/frame-probe.ts`):
- It records frame times (rAF deltas) from the start of a screen change (and, later, a card change) until the transition finishes, and keeps worst and median.
- **Ladder:** 3 (full), 2 (no shared element), 1 (fade only), 0 (instant). When 3 of the last 5 screen changes miss worst 34 ms or median 17 ms, it steps down one level and remembers it on the device (`localStorage`).
- Dev builds print one line per navigation: `[motion] screen today→deck worst 21 ms median 16 ms level 3`.
- The motion lab gains a panel: the last change's worst and median, the level, and a reset button.
- **Linux blur fallback** (§2.4): the same probe can turn `backdrop-filter` off. I build the switch and its test; it trips only on the measured rule.

**Motion lab first** (a gallery section driving real transitions):
- the Study card iframe inside a transition snapshot in WebKit. If the card area captures blank, Study enters with a plain fade, and Study's `<main>` content isn't snapshotted;
- `overflow: clip` on the group;
- the shared element.

## Steps: three merges, each reviewed and merged by ORCHESTRATION §12

**AW-MOTION-a: the change, the hold, scroll and focus** (about 700 lines; me)

| # | What | Files | Tests first (seen red) | Ends with |
|---|---|---|---|---|
| a0 | Log, plan copy (`notes/apple-designer-plan-10-motion.md`), handoff, note to the master (with the D8 request below) | notes | — | branch |
| a1 | **Motion lab first:** a lab section that runs real view transitions (Today → deck → Study fake) in Chromium and Playwright WebKit. Record what the snapshot does with the card iframe and `overflow: clip` | `dev-gallery/MotionLab.tsx`, scratch spec | — | findings logged; the iframe rule decided |
| a2 | `navigation.ts` keys; `screen-transition.ts` (`changeScreen`, hold, skip, direction); `ScreenReady.tsx`; every route change in `AppFrame` through it; `preloadScreen` for all screens + on hover and focus of the sidebar items, deck tiles and links | `app-frame/*`, `main.tsx` (call shape kept), `features/home/DeckTile.tsx`, Today/Decks/deck pages report ready | unit: keys; `changeScreen` without the API is plain `setNav` (all existing frame tests pass unchanged); with a fake `startViewTransition`, once per navigation, a second navigation skips the first; direction attribute; hold ≤ 150 ms with a fake clock | `check-fast` green |
| a3 | CSS: main named, root excluded, pointer-events, old fade, new rise/settle, `data-enter` marks on Today/Decks/deck, Reduce Motion crossfade | `design/theme.css`, the three screens | `motion-rules.test` passes (no raw values); a CSS test that the root is excluded | `check-fast` green |
| a4 | Scroll save/restore (`data-screen-scroller` on each screen's scroller); focus rule; toolbar `data-scrolled` | `app-frame/*`, screens' scroller divs, `Toolbar.tsx` | unit: Back restores, Forward to top; focus to the h1 from in-screen links, stays in the sidebar from the sidebar | `check-fast` green |
| a5 | **e2e (Chromium):** nav spec Today → deck → Study → Back → Back (check 4: one transition per navigation; `<Loading/>` never mounts; Back restores scroll); first-key spec (check 5: Space right after opening Study acts on the card; a click mid-transition lands); reduced-motion snapshot of a change (check 7: crossfade only); navigate twice within 100 ms lands on the second (row 6); the existing smooth specs (rows 3, 7, 17, 21) stay green | `app/e2e/nav/*.spec.ts` | red before a2–a4 | 3 runs green |
| a6 | Spec §2.5/§4 updates (the ready signal, the focus rule, the hold's skeleton), report, review, merge | docs, report | — | §9 checks |

**AW-MOTION-b: shared element, reveal, the probe and the ladder** (about 500 lines; me)

| # | What | Tests first | Ends with |
|---|---|---|---|
| b1 | Shared element (tile name → deck title), named at click; skipped below level 3, on Reduce Motion, or when the title isn't ready in the hold | e2e: during the change exactly one `deck-title` name exists, and the pseudo-element pair is present; unit: naming cleared after | green ×3 |
| b2 | Below-the-fold reveal (`animation-timeline: view()`, `@supports`) | e2e: off under Reduce Motion; no layout shift | green |
| b3 | `frame-probe.ts`, ladder, dev console line, motion lab panel, blur switch | unit: ladder steps on 3-of-5, remembers, resets; e2e: the lab shows numbers after a change | green |
| b4 | **CPU throttle 4×** (Chromium CDP): checks a5 still pass, or the ladder steps down by itself (row 19) | e2e | green |
| b5 | Report, review, merge | — | §9 checks |

**AW-MOTION-c: two engines and your check** (small)
- **c1:** the WebKit runs of `e2e/nav/*` and `e2e/smooth/*` (row 23). Locally in Playwright WebKit; in CI through the master's `webkit` project (D8).
- **c2:** a real-window reading on the T480 (WebKitGTK, debug build). Then the owner check (check 8): you run `just dev`, change screens a few times, and read the line in the dev console. I ask the master to add it to "Waiting on wobbblefoot". If it fails, the ladder applies and I ask again.

**Helpers:** one sub-agent in AW-MOTION-b for b4 (the throttle spec), with a brief, its own worktree, and Playwright only in a slot I clear with the master. Everything else is mine (design-critical).

## Tests that change (before → after; the master approves as second reviewer; nothing skipped or weakened)

| Test | Before | After |
|---|---|---|
| `app-frame/*.test.tsx` (navigation, FRAME-WIRE, insights-nav) | `setNav` direct | unchanged: jsdom has no `startViewTransition`, so `changeScreen` is plain `setNav` there (verified by keeping them green untouched) |
| `smooth/*` row 7 ("no finite animation left running") | no transitions exist | unchanged: the transition ends within 300 ms; the poll allows 1 s |
| `keyboard.flows`, `nav`, `goToScreen` helpers | the main is renamed at once | unchanged: the DOM swaps inside the transition callback, one frame later; locators auto-wait. Any change is listed before/after in the report |

## Risks (beyond handoff §11)

1. **The card iframe in a snapshot (WebKitGTK).** Probed first (a1). Fallback: Study isn't part of the shared morph and enters with a plain fade.
2. **Hold vs. "nothing blocks input".** The old screen stays up to 150 ms, but clicks and keys go to the new DOM (the swap happens inside the callback). The first-key spec guards it.
3. **`flushSync` inside the transition callback** with React 19: the swap must commit synchronously, or the "new" snapshot is the old screen. A unit test with a fake API asserts the DOM changed before the callback resolves.
4. **Focus moves are user-visible.** The rule keeps sidebar and toolbar focus; only in-screen activations move focus to the new h1. Screen readers announce the new title. The insights-nav test stays green.
5. **Row 8 flashes:** the first-paint flash is THEME-BOOT (platform), not this step; I note it in the report again.
6. **Bundle size:** about 3 KB of startup code (the transition and the probe live in the frame). G7 tracks it.
7. **The WebKit CI project (D8)** is the master's file. If it can't land in this step, c1 runs locally in Playwright WebKit, and the CI part becomes a follow-up.

## Where I disagree

None. Plan 4 §6 stands. Two details are sharpened by the code: the hold waits for the ready signal, and the focus rule.

## Verification

- `just check-fast` before each commit, exit code read; quick gate (`GATES_SCANS=all`) and G7 per merge; local G6 at each merge.
- e2e (`nav/*`, `smooth/*`, `keyboard.flows`, `rtl`, `lazy-modules`) 3× in Chromium, and in Playwright WebKit for c1. Reduce Motion snapshot. Throttle run.
- break-ui: 200 decks on Today (preload on hover), a deep scroll position on Decks then Back, a long deck name morphing, RTL (`ar-XB`) direction of the settle.
- Real window: WebKitGTK debug build, the probe's console line over 20 screen changes; the owner check.
- Each report: a before/after contact sheet (a short GIF of the change in light and dark, plus frames), the Smoothness table (rows 1, 2, 6, 8, 12, 13, 19, 20, 23), and the probe numbers.

## Open questions

None for now. The design is the approved plan 4 §6 and spec §2.5. Your check comes at the end (AW-MOTION-c).
