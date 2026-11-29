# WIRE-STUDY-ACTIONS (+ DECK-SETCURRENT-TOAST) report

## Summary
- Branch `agent/ui-study/WIRE-STUDY-ACTIONS` from `6c42b38`. Complete, following the approved plan (`docs/orchestration/plans/WIRE-STUDY-ACTIONS.md`) and its "Master decisions".
- Cause: the reviewer registers `openCardInfo` and `openDeckOptions` on the bus, the bus runs only the top handler, and `StudyScreen` passed neither prop, so both showed "isn't available yet". Fixed in `StudyScreen`:
  - `onDeckOptions` calls `openWindow("deckOptions")`; a rejection shows the new toast `study.actions.windowFailed` ("Couldn't open that window. Try again."). It never re-dispatches `openDeckOptions` (that would recurse).
  - `onCardInfo(cardId)` sets local state and renders a lazy `CardInfoSheet`, which unmounts when closed.
- One sheet wrapper: new `features/card-info/CardInfoSheet.tsx`; `app-frame/CardInfoOverlay.tsx` now only renders it (4 lines, no behaviour change). Wrapper used existing classes only; no tokens, no visual change. One copy change: the (practically unreachable) Suspense fallback now reads card-info's "Loading card info…" instead of the frame's "Loading…".
- `Reviewer.tsx` keydown guard (4 lines): keys whose target is inside `[role="dialog"], [role="alertdialog"]` are ignored by the reviewer's window handler. This also covers the Edit sheet.
- DECK-SETCURRENT-TOAST: `DeckOverview.current()` now shows the existing "Couldn't open this deck" error toast when `decksSetCurrent` fails, and dispatches nothing. Reused the string, no new key.
- Only new i18n key: `study.actions.windowFailed` (`study/strings.ts`, `i18n/locales/en/study.json`).

## Key-guard test (named, for apple-designer's AW-REF / AW-MOTION)
`app/src/features/study/StudyScreen.test.tsx` > `describe("StudyScreen actions")` > **"key guard: Space and 1 inside the Card Info sheet do not reveal or answer the card behind"**. Verified red with the guard neutralised (closest() pointed at a class that never matches), green with it. It also proves Esc closes the sheet and Space then 1 work again afterwards.

## Tests (red before, green after)
Red run before any source change: 7 failed (6 in `StudyScreen.test.tsx`, 1 in `deck.test.tsx`) for the expected reasons (`windowsOpen` never called, no dialog, no toast), plus `card-info.test.tsx` failing to import `CardInfoSheet`. Green after.
- `StudyScreen.test.tsx` (new `StudyScreen actions`, 6 tests): `openDeckOptions` calls `windowsOpen({window:"deckOptions"})` and no "isn't available" toast; exactly one `windowsOpen` call with the platform default handlers installed; a failing open shows the `windowFailed` toast; "I" opens a "Card Info" dialog and `statsCard` is asked for the current card (id 1) with no "No card selected"; the ••• menu item does the same; the key-guard test above. The test preloads the lazy sheet chunk in `beforeAll` (the first gate run flaked on the chunk load under machine load; no timeout was changed).
- `deck.test.tsx` (1): `decksSetCurrent` failing makes Options and Browse each show "Couldn't open this deck" and dispatch nothing.
- `card-info.test.tsx` (1): `CardInfoSheet` is a titled dialog with the history table and Esc calls `onOpenChange(false)`.
- Existing success-path tests unchanged and green (`ReviewerActions.test.tsx` still passes `onCardInfo` and `onDeckOptions` props).

## Gates
- `tools/gates/run.sh --level quick --paths app`: G0 PASS (442 s), G1 PASS vitest 1722 (241 s), G8 PASS. The first run failed G0 (two lint errors in my test: an unnecessary assertion and optional chain) and G1 (the chunk-load flake above); both fixed, prettier run, then the whole gate re-run in full and green.
- `tools/gates/run.sh --level merge --only G7 --paths app`: PASS. Bundle total 2265179 B (baseline 2263753, +0.06 %), startup 499044 B (baseline 475509, +4.9 %; limit +10 %). The sheet loads lazily (`lazy(() => import(...))`) and my source change is about 90 lines, so I did not measure how much of the startup delta is mine: the baseline (475509) is an old figure and `main` has grown since (the total is within 0.06 % of its baseline). If the master wants it isolated, run G7 on `6c42b38` for comparison. Benches were skipped by the gate (load 19.31 > 16); rerun at a checkpoint.
- Playwright not run (instruction). Specs that might be affected, for the master's integration run: `e2e/a11y/axe.screens.spec.ts` and `e2e/windows/windows.spec.ts` (mention Card Info), `e2e/insights/insights-flow.spec.ts` (opens the Card Info overlay from Insights Card Detail, now through `CardInfoSheet`).

## Decisions, assumptions, surprises (also in notes)
- Study All with "O" opens the last-current deck's options (accepted by the master; not changed).
- "I" on Today or Deck still shows the frame's "No card selected" (out of scope).
- The duplicated sheet title is styling: goes to apple-designer (AW).
- Closing the sheet unmounts it at once (plan: "unmounts when closed"), so there is no exit animation and Base UI cannot restore focus to the previous element; focus falls to the document and the reviewer's window-level keys still work. Raise in AW-MOTION if wanted.
- Remaining gap, not fixed (out of the plan): the guard only protects the reviewer's own window keydown handler. Catalogue shortcuts delivered by `installKeyboardShortcuts` (O, E, flags, bury, suspend...) still reach the bus while Card Info or the Edit sheet is open. Pre-existing for the Edit sheet. Suggest a follow-up (bus-level modal check) for the platform owner.
- Surprise: the toast text is rendered twice (toast plus live region), so tests use `findAllByText(...).length > 0`.
- Worst-case check (break-ui): the sheet content is the unchanged `CardInfo` (truncating `Fact` values with titles). New paths: a deleted card id shows CardInfo's own "no longer exists" state; a `windows_open` that throws (or rejects) shows the toast instead of nothing; closing and reopening for another card remounts and refetches (no stale data).

## What to click in `just dev`
1. Today -> open a deck -> Study Now. Press `O`: the Deck Options window opens (no "isn't available yet" toast). Press `O` again: it focuses the same window, no duplicate. Also ••• -> Deck Options.
2. In the reviewer press `I` (or ••• -> Card Info): a "Card Info" sheet opens with the current card's facts and history, not "No card selected".
3. With the sheet open, focus a button inside it and press Space, 1, 2, 3, 4: the card behind does not reveal or answer. Press Esc: the sheet closes; Space reveals, 1-4 answer again.
4. Open the Edit sheet (`E`) and repeat step 3's keys on a non-text control: the card behind does not move.
5. Today -> Study All -> `O`: opens the options of the last-current deck (accepted behaviour).
6. Deck overview: to see the new toast, make `decksSetCurrent` fail in the mock (not reachable by clicking in the default mock); covered by the unit test.
7. Insights -> a card -> "Card Info": still opens the same sheet (shared wrapper).

## Requests / follow-ups
- apple-designer (AW-READ / AW-REF): `CardInfoSheet.tsx` is the single file to restyle, including the duplicated title. Keep the key-guard test green.
- Platform owner: bus-level guard so catalogue shortcuts do not fire under a modal (see above).
- Master: rerun G7 benches at a checkpoint (skipped for load); run the e2e specs named above.

Owner answers applied: A-APPLE-WEB (wiring and copy only, no styling), A-Q24 (Browse stays in the main window; Options opens the Deck Options window), A-Q18, A-P16.01, A-ANKI-REF, and the "all" set.
Skills loaded: impeccable, accessibility-compliance, break-ui, tauri-frontend-events, vitest-v4.
