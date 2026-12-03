# Report SIDEBAR-FOLD: the sidebar folds in the same layout as the resize, and "All decks"
**Agent:** apple-designer · **Branch:** agent/apple-designer/SIDEBAR-FOLD · **Code head:** `582ba627` · **Base:** origin/main `16ceeb53` (merged in as `63a8f6b2`)
**Status:** DONE, for the master's review. Merge by ORCHESTRATION §12 (code-only `--no-ff`). The owner looks afterwards (A-OWNER-0205).
**Plan:** plan 7 (`notes/apple-designer-plan-7-sidebar-fold.md`), approved by the owner 2026-12-03 04:40Z via ExitPlanMode. It carries A-HOME-DECKS-LINK (owner, verbatim: "pick 3").

## Summary
| What | Before | After |
|---|---|---|
| Crossing 700 px (smoothness row 17) | The pane's `hidden` followed React state, which follows the `matchMedia` change event. The event comes after the first layout at the new width, so Chromium laid the content out twice, 40–60 ms apart, on every screen | The stylesheet decides where the pane shows (`fold:` / `max-fold:` from `--breakpoint-fold: 700px` in `tokens.css`), using two facts React holds before the resize: the wide window's choice and the peek. One layout |
| Peek, saved choice, `data-narrow`, ARIA | as specified (P15.04a) | unchanged. `collapsed` still drives `aria-pressed`, `aria-valuenow` and the divider, and updates one change event later. The layout is already right by then |
| macOS overlay title bar padding | `collapsed && "ps-16"` (the same one-event lag) | `TITLE_BAR_PAD[foldState(fold)]`, following the same rule as the pane |
| Script breakpoint | `(max-width: 699px)` in `useNarrowWindow` | `design/breakpoints.ts`: `NARROW_QUERY = "(width < 700px)"`, the same range Tailwind writes, kept equal to the token by `breakpoints.test.ts` |
| Today's link to Decks | "All 2 decks" (counted every deck, beside a line counting top-level decks) | "All decks", or "Your deck" for one (A-HOME-DECKS-LINK) |

**The API.** `SplitView` gains `fold?: { showWide; showNarrow }`. Without it nothing changes (Browser's inspector). `foldState()` and `FOLD_PANE` are exported pure helpers; `none` keeps the `hidden` attribute, so the pane also hides without CSS (jsdom).

![before](assets/SIDEBAR-FOLD/all-decks-before.png) ![after](assets/SIDEBAR-FOLD/all-decks-after.png)

## Smoothness (row 17; Chromium, mock app; entries of layout shift per step)
| Test | Before (old code, red run) | After (3 runs, each) |
|---|---|---|
| Today: 600→1600→600 sweep (23 steps) | 2 entries at the 1280→600 step (Δ ≈ 58 ms; the second includes the sidebar) | 1 at every step |
| Decks: the same sweep | 2 at 1280→600 (Δ ≈ 38 ms) | 1 at every step |
| New: widening from an open peek (sidebar hidden wide, peek open at 600, → 1280) | 2 entries | 1 |

**A test that first passed for the wrong reason.** My first peek-widening test swept 699→700→1280. It passed on the old code: across 699/700 the content barely moves before the late fold, so the shift shows as one entry, not two. I changed it to one big step (600→1280), as row 17's 1280→600 does, and it then went red on the old code. Lesson: a sweep needs a step where the content moves before the fold.

## Gates and checks (code head `582ba627`)
- `just check-fast`: exit 0 (1,062 Vitest tests).
- Quick gate on the 21 changed paths: PASS G0 G1 G8 (58 s). G7: PASS (bundle 2,352,993 B; startup 515,088 B).
- Playwright, locally, in the master's quiet slot:
  - `e2e/smooth`: 22/22 passed in each of 3 runs;
  - `a11y/sidebar-narrow`, `a11y/reflow`, `a11y/keyboard.flows`, `i18n/rtl`: 84 passed.
- **Pictures:** re-shot 27 (today\*, frame\*, Deep Jade today) with `PW_VISUAL=1 --update-snapshots=all --grep-invert "gate itself|card frames"`.
  - Six changed: today-done and today-none in light, dark and light-hc. I looked at each; the only change is "All 2 decks" → "All decks".
  - frame-light changed by pixel noise only (the old and new look the same), so I restored it.
  - The no-update pass over today|frame|decks: 44 passed.
- **Local G6:** PASS (696 s).
- **Red first:** the three row-17 tests and 6 Vitest tests failed on the old code for the right reasons (logged 05:05Z).

## Real window: a finding, and what was checked instead
- The real window **cannot cross the fold**:
  - `tauri.conf.json` sets `minWidth: 900`, and `zoomIn`/`zoomOut` have no handler yet, so the content never gets below 700 CSS px;
  - WebDriver's set-rect is ignored under Hyprland (the window is tiled);
  - floating only the test window and resizing it through `hyprctl` (Hyprland 0.57 Lua dispatchers, address-scoped, no other window floated) stopped at 900 px.
  - So on a desktop, today, the fold is reached only in a browser (the gallery, tests) or when a tiling compositor overrides the minimum size. It becomes reachable once zoom is wired.
- **WebKit, frame by frame** (Playwright WebKit, `look/webkit-fold.mjs`): the sidebar's state and the main width were sampled every animation frame across 600, 1280, 699, 700, 699, 600, 1280.
  - Old and new code both: no frame with the sidebar on the wrong side, one main width per step.
  - WebKit delivers the media-query change before the next frame, so it had no double layout to fix. The fix is neutral there.
  - The defect and its fix are Chromium's (red → green above).
- The peek in the real window was not checked, since the window cannot get narrow; `sidebar-narrow.spec` covers it in Chromium.

## Tests added
- `e2e/smooth/today.spec.ts`, `decks.spec.ts`: row 17 (from `5ef2054a`, unchanged), plus "row 17: widening from an open peek lays out once".
- `design/breakpoints.test.ts`: the token and the script constant are 700, and the query is `(width < 700px)`.
- `structure-logic.test.ts`: `foldState` (4 cases) and `FOLD_PANE`.
- `structure.test.tsx`: SplitView with `fold` (classes; `hidden` only for `none`; `aria-valuenow` still from `collapsed`; no change without `fold`).
- `AppFrame.test.tsx`:
  - the four cases through the frame (narrow + kept open, peek, wide + hidden, peek over hidden);
  - the macOS overlay padding follows the same rule.
- `model.test.ts`: "Your deck" / "All decks".

## Tests that changed (the master is second approver; nothing skipped or weakened)
| Test | Before | After |
|---|---|---|
| `home.test` "links to the Decks page for the whole tree" | button "All ${store.decks.length} decks" | button "All decks" (the Decks page's lead still pins the count, decks.test) |
| `smooth/today.spec.ts`, `decks.spec.ts` | a comment: row 17 lands with SIDEBAR-FOLD | the row-17 tests |

## Departures from plan 7
- `useNarrowWindow` does not re-export `NARROW_WINDOW_PX`: nothing imports it there.
- The real-window probe could not cross the fold (above). The WebKit frame sampling stands in for it.
- The peek-widening test uses one step (600→1280), not 699→700→1280 (above).

## Follow-ups
- **ZOOM-WIRE** (not mine; platform): `zoomIn`/`zoomOut`/`zoomReset` are in the menu with no handler. Once wired, the real window can cross 700 CSS px, and this fold should get a real-window check.
- **Focus when the sidebar folds** (plan risk 3): focus inside the sidebar falls to the body, as it did before (then ~50 ms later). For AW-MOTION's focus work.
- The helper worktree `apple-designer-h1` has been removed; its branch `agent/apple-designer/AW-REF-a-h1` stays.

## Review round 1 (master: APPROVE, mp-code-review + code-review medium, no Must; 05:43Z)
| Item | Done |
|---|---|
| Should 1: `decks.test` name and comment spoke of Today's count | Renamed "leads with every deck in the collection, subdecks included"; the comment says the count lives on this page because Today's link has none |
| Should 2: "All 4 decks" in the gallery (`sections-controls.tsx`), `Button.tsx`'s doc, `pills.test.tsx` | "All decks" in all three. The gallery's `button` pictures (×3) change: re-shot in the merge slot |
| Should 3: a toggle in the ~50 ms after crossing the fold saved the wide choice | `narrowNow()` reads `matchMedia(NARROW_QUERY)` at the moment of the action, in `changeCollapsed` and in the toggle's next state. New `AppFrame.test` "never saves the wide choice from a toggle made before the narrow event arrives": red on the old handler (it saved "true"), green after. A peek opened in that moment is closed by the event, as every crossing closes it; nothing is saved |
| Nit: move `@theme` to theme.css | **Not taken.** A breakpoint must be a literal length (`var()` does not work in a media query), and px may live only in tokens.css (no-raw-values) |
| Nit: breakpoints.test against `String(NARROW_WINDOW_PX)` | Taken; it also checks the range syntax by pattern |
| Nit: the divider stays Tab-focusable while folded (pre-existing) | Left to the master's FOLD-DIVIDER |
| Nit: "Your deck" with one top-level deck that has subdecks | `n` is every deck (`deckCount`), so that case says "All decks"; "Your deck" means the whole collection is one deck. This is the owner's option 3 as asked ("Your deck" stays); no new question |

Code head after the round: `cbcbc558` (check-fast exit 0, 2,658 tests).

## Head and spec
- Code commits: `cc5fdd6e` (fix + tests), `582ba627` (pictures); merges `be349025` (BATCH-37) and `63a8f6b2` (TEST-OPT-1c).
- Spec: DESIGN_SYSTEM §2.3 (the one breakpoint token), §4 (fold in the same layout; peek; macOS padding), §5.1 ("All decks").
- Answers: A-HOME-DECKS-LINK; A-OWNER-0205 (the owner looks after merge); A-SHIP-FAST.
