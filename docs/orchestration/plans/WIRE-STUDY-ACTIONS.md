# WIRE-STUDY-ACTIONS (+ DECK-SETCURRENT-TOAST) — approved plan (ui-study a92ba11961f8df469 phase 1; master PLAN-OK 2026-11-29)

## Cause
- `useReviewerActions` registers `openCardInfo` and `openDeckOptions` on every mount (`ReviewerActions.tsx:131-140`).
- The bus runs only the top handler (`bus.ts`, `handlers.get(action)?.at(-1)`). So while studying, these shadow AppFrame's and the platform defaults.
- `StudyScreen.tsx:54` passes neither `onDeckOptions` nor `onCardInfo`, so both show "isn't available yet".

## Files
- `app/src/features/study/StudyScreen.tsx`:
  - `onDeckOptions={() => openWindow("deckOptions")}`, which shows the `windowFailed` toast if the open is rejected. Import `openWindow` from `platform/windows`. Never re-dispatch `openDeckOptions`: that would recurse.
  - `onCardInfo(cardId)` sets local state `infoCard`. A lazy `CardInfoSheet` renders next to the edit sheet and unmounts when closed.
- `app/src/features/card-info/CardInfoSheet.tsx` (new, about 35 lines): a Sheet around `<CardInfo cardId>`, built from `app-frame/CardInfoOverlay.tsx`, which then renders it (see the master decisions). Loaded lazily, so G7 is unaffected.
- `app/src/features/study/Reviewer.tsx`: the keydown guard (about 6 lines) ignores reviewer keys when `e.target` is inside `[role="dialog"], [role="alertdialog"]`. **Approved:** without it, Space or 1–4 in the sheet answer the card behind.
- `app/src/features/deck/DeckOverview.tsx` `current()`: on failure, `toast.show({ title: STRINGS.error.title, kind: "error" })`, the existing "Couldn't open this deck". **Approved: reuse that string; no new key.**
- New i18n string `study.actions.windowFailed`: "Couldn't open that window. Try again." In `study/strings.ts` and `locales/en/study.json`.

## Tests (red first)
- `StudyScreen.test.tsx`:
  1. Dispatching `openDeckOptions` while studying calls `windowsOpen("deckOptions")`.
  2. With `registerDefaultHandlers`, `windowsOpen` is called exactly once.
  3. A rejected open shows the `windowFailed` toast.
  4. "I" and the ••• Card Info item each open a "Card Info" dialog. `statsCard` is called with the current card, and the dialog does not show "No card selected".
  5. With the sheet open, Space and "1" on a sheet button neither reveal nor answer. Esc closes the sheet, and the keys work again.
- `deck.test.tsx`: when `decksSetCurrent` fails, clicking Options shows a "Couldn't open this deck" toast and nothing is dispatched. The same for Browse.
- `card-info.test.tsx`: `CardInfoSheet` renders a titled dialog, and the `onOpenChange(false)` path closes it.
- Existing success-path tests stay green.

## Master decisions
- Accept that Study All with "O" opens the last-current deck's options. Note it in the report.
- "I" on Today or Deck keeps the frame's "No card selected": out of scope.
- The duplicated sheet title is styling, so it goes to apple-designer (AW).
- **One sheet wrapper, not a copy (apple-designer's request, accepted):** `app-frame/CardInfoOverlay.tsx` renders the new `features/card-info/CardInfoSheet.tsx`, so AW-READ restyles one file. ui-study is granted that one file for this change, a few lines with no behaviour change. If it grows beyond wiring, keep the copy, and apple-designer merges the two in AW-READ.
- Use existing classes only (no new `text-*` choices). Name the key-guard test in the report; apple-designer keeps it green in AW-REF, and AW-MOTION builds on it.
- Wiring and copy only. No tokens, no visual change (A-APPLE-WEB lane). This merges before AW-REF (P19.04) branches.

## Base and size
- Base: main after PR #6 (BATCH-9) merges.
- About 300 lines: about 90 source, about 210 tests.
- The report includes the "what to click in just dev" list from phase 1.
