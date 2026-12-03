# Plan 7: SIDEBAR-FOLD: the sidebar folds in the same frame as the resize, and "All decks"

## In plain words (for wobbblefoot)

When you make the window narrow (below 700 px), the sidebar folds away so the page gets the room. Today that takes two steps:
1. the page lays itself out at the new width with the sidebar still there;
2. about 50 ms later the sidebar folds, and the page lays itself out a second time.

You see that as a small jump. Widening the window past 700 px does the same in reverse.

The fix lets the stylesheet fold the sidebar at the same moment the window changes size, so the page lays out once. Nothing you use changes:
- the sidebar button still opens a temporary sidebar in a narrow window;
- widening still brings back what you had chosen.

The same step makes your "pick 3" change: the link under Today's deck tiles reads **"All decks"** (still "Your deck" when there is only one). Both changes touch the same screenshots, so those are re-taken once.

## Context

- **Row 17 of the smoothness parameters** (plan 4, change 2): a resize from 600 to 1600 px and back must lay the content out once per step.
  - The helper's tests found it twice, on every screen, every run (`5ef2054a` on `agent/apple-designer/AW-REF-a-h1`).
  - Owner, verbatim: "Merge now, fix next (Recommended)". The two tests were left out of AW-REF-a, with a comment pointing here.
- **Owner answer this session**, verbatim: "pick 3". It was recorded by the master as A-HOME-DECKS-LINK: `home.decks.all` other becomes "All decks", "Your deck" stays, and DESIGN_SYSTEM §5.1 changes to match, shipping in SIDEBAR-FOLD.
- **The master** (`master` [43ffba]):
  - BATCH-37 is gating now and changes `ipc/bindings.ts` and the study mock, so this branch starts from `main` after it lands;
  - ask it for MERGE-LOCK when ready;
  - main's CI now runs every Vitest test that reads files with `node:fs` on any app change.

## What I read (this session, on `origin/main` `0f761467`)

- `app-frame/AppFrame.tsx`:
  - `narrow = useNarrowWindow()`; `narrowOpen` (the peek), reset when `narrow` changes;
  - `collapsed = narrow ? !narrowOpen : savedCollapsed`, passed to `SplitView`;
  - `data-narrow`; `changeCollapsed`;
  - the macOS overlay title bar's `ps-16` keyed on `collapsed`.
- `app-frame/useNarrowWindow.ts` (`NARROW_WINDOW_PX = 700`, the query `(max-width: 699px)`, `useSyncExternalStore` on the `change` event).
- `design/primitives/SplitView.tsx`: the fixed pane is `hidden={isCollapsed}`. Its divider stays visible when collapsed; that is how you drag the pane back out.
- `design/theme.css` (`@theme`, `@custom-variant`), `global.css` (order: tailwind → fonts → tokens → theme), `tokens.css` (header), `no-raw-values.test.ts` (px only in `tokens.css`), the `tokens.test.ts` parse of `tokens.css`.
- Tests:
  - `AppFrame.test.tsx` "narrow window" (it stubs `matchMedia`);
  - `e2e/a11y/sidebar-narrow.spec.ts`; `reflow.spec.ts` (`data-narrow` at 640 px);
  - `e2e/smooth/helpers.ts` (`sweep`, `WIDTHS` 600…1600…600 across 699/700);
  - the row-17 diff in `5ef2054a`.
- `home.json` `home.decks.all`; `TodayScreen.tsx:375`; `strings.ts:103`. Only `en` has the key.

**Where the sources no longer match the code.** The handoff's wording ("fold … in the same layout as the resize, using a CSS media query, keeping `data-narrow`, the peek and sidebar-narrow.spec") still matches the code. No differences found.

### The cause, exactly

The pane's visibility comes from React state (`hidden={collapsed}`), and that state follows the `matchMedia` change event. The event arrives after the first layout at the new width, so there are two layouts. This happens in both directions: narrowing at 700→699 and widening at 699→700.

## The design

**One rule:** the pane's visibility in the DOM never waits for JavaScript. The stylesheet decides it from the window width, using two facts React already holds before the resize:
- `showWide = !savedCollapsed` (your choice for wide windows);
- `showNarrow = narrowOpen` (the peek).

| showWide | showNarrow | fixed pane | macOS title-bar `ps-16` |
|---|---|---|---|
| no | no | `hidden` attribute | `ps-16` |
| yes | no | `max-fold:hidden` | `max-fold:ps-16` |
| no | yes | `fold:hidden` | `fold:ps-16` |
| yes | yes | (none) | (none) |

- **The breakpoint token:**
  - `tokens.css` gains `@theme { --breakpoint-fold: 700px; }`. Tailwind v4 then makes `fold:` (`width >= 700px`) and `max-fold:` (`width < 700px`).
  - `NARROW_WINDOW_PX` moves from `app-frame` to `design/breakpoints.ts`, so the primitive and the frame share it. `useNarrowWindow` re-exports it.
  - The JS query becomes `(width < 700px)`, the same range Tailwind writes, so CSS and JS agree at fractional widths as well. The old `(max-width: 699px)` leaves a gap between 699 and 700.
- **`foldClasses(showWide, showNarrow)`**, a pure function next to `SplitView`, returns `{ hidden, pane, whenFolded }` per the table. One function, so the pane and the title bar cannot disagree.
- **`SplitView`** gains one optional prop, `fold?: { showWide: boolean; showNarrow: boolean }`.
  - When it is set, the fixed pane takes `hidden` and the classes from `foldClasses`.
  - Without it, nothing changes (Browser's inspector).
  - `collapsed` keeps its meaning for ARIA (`aria-valuenow`) and for the divider's keys and drag. So the divider behaves exactly as today.
- **`AppFrame`** passes `fold={{ showWide: !savedCollapsed, showNarrow: narrowOpen }}`. The title bar's `ps-16` comes from `foldClasses(...).whenFolded`.
  - `collapsed`, `data-narrow`, the peek, its reset on each width change, and the saved choice are untouched.
  - The toggle's `aria-pressed` still follows `collapsed` and updates one change event later (about 50 ms). Nothing is announced in between, and the layout is already right.
- **"All decks":** `home.decks.all` becomes `"{n, plural, one {Your deck} other {All decks}}"`. `n` stays: one deck still says "Your deck", and a language can inflect. §5.1 changes to match.

**Motion:** none. The fold is a single layout with no animation, as today. Reduce Motion is not affected.

## Steps (one branch, about 200 changed lines, no sub-agent)

**Branch:** `agent/apple-designer/SIDEBAR-FOLD`, from my `AW-REF-a-fix` head (it holds my notes), with `origin/main` merged in after BATCH-37 lands. Then my `docs/orchestration` files are restored from `HEAD^1` and the merge amended (handoff §2).

| # | What | Files | Tests first (seen red) | Ends with |
|---|---|---|---|---|
| s0 | Log (`date -u`); copy this plan to `notes/apple-designer-plan-7-sidebar-fold.md`; create `handoffs/SIDEBAR-FOLD.md`; tell the master the step is starting; ask it for a quiet slot for s1's red run | notes, log | none | branch exists |
| s1 | **The row-17 tests:** bring the two tests from `5ef2054a` (Today and Decks; the comments that point here are replaced). Add one: **"row 17: widening from an open peek lays out once"**: collapse the sidebar wide, narrow to 600, open the peek, then sweep 600→699→700→1280. Run all three on current code: expect red (two layouts at the 699/700 steps) | `e2e/smooth/today.spec.ts`, `decks.spec.ts` | the three, red for the right reason | red seen and logged |
| s2 | **Unit tests first, then the code:** `foldClasses` (the 4 rows above); `SplitView` with `fold` (classes, `hidden`, nothing changed without `fold`); `AppFrame` (wide/open: the pane has `max-fold:hidden`; peek: `fold:hidden`; macOS overlay padding follows the same row); `breakpoints.test.ts` (reads `tokens.css` with `node:fs`: `--breakpoint-fold` equals `NARROW_WINDOW_PX`; the hook's query is `(width < 700px)`). Then `design/breakpoints.ts`, `tokens.css`, `SplitView.tsx`, `useNarrowWindow.ts`, `AppFrame.tsx` | design, app-frame | Vitest listed, red first | `check-fast` green; s1's three green ×3 |
| s3 | **"All decks":** `home.json`; the `home.test` assertion (below); §5.1 | `i18n/locales/en/home.json`, `features/home/home.test.tsx`, `docs/DESIGN_SYSTEM.md` | the `home.test` change, red first | `check-fast` green |
| s4 | **Spec:** §2 gains the `fold` breakpoint token. §4 (frame): the sidebar folds below `fold` in the same layout as the resize; the peek; the saved choice | `docs/DESIGN_SYSTEM.md` | none | doc matches code |
| s5 | **Checks, pictures, report** (Verification); remove the helper worktree `apple-designer-h1` (its tests are in); master's review; merge by ORCHESTRATION §12 | report, assets, baselines | none | §9 checks |

## Tests that change (before → after; the master approves as second reviewer; nothing skipped or weakened)

| Test | Before | After |
|---|---|---|
| `home.test` "links to the Decks page for the whole tree" | "All ${N} decks" (N = every deck) | "All decks". New: a collection with one deck says "Your deck" |
| `smooth/today.spec.ts`, `decks.spec.ts` | a comment: row 17 lands with SIDEBAR-FOLD | the two row-17 tests from `5ef2054a`, unchanged, plus the peek-widening test |
| `AppFrame.test` "narrow window" ×3 | as now | unchanged, and they must stay green (peek, saved choice, `data-narrow`) |
| `sidebar-narrow.spec`, `reflow.spec` | as now | unchanged, run locally |

## Risks (beyond handoff §11)

1. **`@theme` in `tokens.css`:** `tokens.test.ts`'s `parseRules` reads `tokens.css`, and an at-rule block may confuse it. s2's run shows this at once. Fallback: `parseRules` skips at-rules other than `@media` (a few lines, tested).
2. **The peek after widening** (sidebar hidden wide, peek open, widen): handled by the `fold:hidden` row and pinned by the new test. Without it, the pane would show for one event and then hide.
3. **Focus inside the sidebar when the window narrows:** the pane is removed from layout, and focus goes to the body, as it does today about 50 ms later. Not made worse; noted for AW-MOTION's focus work.
4. **WebKitGTK has no layout-shift API**, so the Chromium tests can't speak for the real window. The real-window probe below is the evidence there.
5. **BATCH-37 first;** pictures need a quiet slot from the master.

## Where I disagree

None.

## Verification (ends the step)

- `just check-fast` before every commit, exit code read directly. Quick gate on the changed paths; G7.
- Playwright, locally, with "quiet please" to the master first:
  - `e2e/smooth` (all), 3 runs, the row-17 tests green each time;
  - `a11y/sidebar-narrow.spec.ts`, `a11y/reflow.spec.ts`, `keyboard.flows.spec.ts`, `i18n/rtl.spec.ts`.
- **Real window** (WebKitGTK, debug binary, my WebDriver walk script): resize 1280→600→1280 by window rect. Each animation frame, sample the main pane's width and whether the sidebar is shown. Pass: one new width per resize, with the sidebar state already right in that same frame. Also open the peek from the toolbar at 600, choose a screen, and check it closes.
- **Pictures:**
  - re-shoot only today\*, today-worst\*, today-none\*, `frame`\*, Deep Jade today (`PW_VISUAL=1`, `--update-snapshots=all --grep-invert "gate itself"`);
  - look at every changed picture;
  - a no-update pass, then one local G6 before merging.
- Report `reports/SIDEBAR-FOLD.md` with the Smoothness table (row 17 before/after, entries per step), the real-window numbers, and the "All decks" before/after picture.

## Open questions

None.
