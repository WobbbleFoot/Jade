# CARDINFO-BROWSE — plan (ui-study a6766ab75e72d79c8 phase 1, 2026-11-30)

## Problem
With no `onBrowse`, `CardInfo.tsx:159-161` dispatches `openBrowse` with no payload, and no host passes `onBrowse`. So:
- **Frame overlay** (`CardInfoOverlay`, opened from Insights or the `openCardInfo` menu): Browse goes to `go("browse")` unfiltered, and the overlay stays open.
- **Study sheet** (the Reviewer's `I`): the route changes under the open sheet, unfiltered.
- **`cardInfo` window** (`cardId={null}`): no Browse button. Already right.

## Approach (EDITNOTE-OUTSIDE-STUDY pattern; no CCR)
- `CardInfo` keeps `onBrowse?: (cardId) => void`, drops the bus fallback and the `useCommandBus` import, and renders Browse only when `onBrowse` is given. If neither Browse nor Edit is given, the Actions group isn't rendered.
- New `features/card-info/search.ts`: `cardSearch(id) = "cid:" + id`. This is the one place the search is built. Core parses `cid:` (`search/parser.rs:648`).
- Wiring:
  - `CardInfoSheet` takes `onBrowse?: (search) => void` and passes `(id) => onBrowse(cardSearch(id))`.
  - `StudyScreen` takes `onBrowse?` and passes it to its sheet.
  - `CardInfoOverlay` forwards it.
  - `AppFrame` passes `(s) => { setOverlay(null); go("browse", s); }`.
  - The Study adapter in `DEFAULT_SCREENS` forwards `ScreenContext.onBrowse`.
  - The `cardInfo` window passes nothing.
- The gallery passes a stub `onBrowse`, so screenshots don't change.

## Tests first (red on main)
- **CardInfo:**
  - without `onBrowse` there is no Browse and no `openBrowse` dispatch;
  - with `cardId={null}` there is no Browse;
  - loading and error states have no Browse.
- **Sheet:** Browse calls `onBrowse("cid:<id>")`.
- **Overlay:** passes it through.
- **Frame wiring:** `card-info-browse.test.tsx`: opening Card Info from a fake Insights screen, then Browse, gives a browse route with param `cid:<id>` and closes the overlay. The Study adapter forwards it.
- **StudyScreen:** `I` then Browse calls `onBrowse("cid:<id>")`; without the prop there is no Browse.
- **Existing tests that must change** (owner approval required):
  - in `card-info.test.tsx` (~105), "Browse dispatches openBrowse; Edit calls onEdit" becomes "Browse calls onBrowse with the card id; Edit calls onEdit";
  - "with no onEdit there is no Edit button…" gets an `onBrowse`, with its Edit assertions unchanged.

Size: about 225 lines (about 35 source, 190 tests).

## Master's answers and changes (PLAN-OK pending the owner's test-change answer and apple-designer's read, 2026-11-30)
1. **Approach approved:** props down, `cardSearch`, Browse hidden where unsupported, no CCR, Browser untouched.
2. **A-Q24 confirmed:** Browse opens in the main window. From Study it leaves the session, which is what `openBrowse` already does while studying. A detached Browse on a search would need CCR-WINDOW-PARAMS, which is out of scope.
3. **Grants for this step:**
   - `app/src/app-frame/screens.tsx` (~8 lines: `OverlayProps.onBrowse`, `FeatureProps.study.onBrowse`, the Study adapter);
   - `app/src/app-frame/AppFrame.tsx` (~4 lines);
   - `app/src/app-frame/CardInfoOverlay.tsx` (~3 lines);
   - `app/src/platform/handlers-coverage.test.ts`, a comment-only edit away from `KNOWN_GAPS`. MAINTENANCE-MOUNT removes three `KNOWN_GAPS` lines there, and the master resolves that overlap.
4. **The two existing test changes are approved by the owner: A-CARDINFO-BROWSE-TEST** (scope: those two tests only; list each before and after in the report).
5. **Out of scope, logged as follow-up candidates:**
   - `DeckOverview.tsx:315` and `StatsScreen.tsx:147` open Browse without a search;
   - the `cardInfo` window would need a search path if it ever gets a card.
6. **Merge before AW-READ's Card Info** (apple-designer).
7. **Effort high** (fix work).

## apple-designer's read (apple-designer-f7, 2026-11-30): no objection
- The frame goes through `go("browse", s)`, not a direct state set, because AW-MOTION routes every `go` through one function. Keep it that way.
- The step touches `features/study/StudyScreen.tsx`, `screens.tsx` and `AppFrame.tsx`, so it must be on main **before AW-PRIM branches**, not only before AW-READ.
