# Report FRAME-WIRE-4 — filtered-deck wiring
**Agent:** design-system · **Branch:** agent/design-system/FRAME-WIRE-4 · **Base:** agent/design-system/FRAME-WIRE-3
**Status:** DONE (guarded; filtered feature not in this tree)

## Summary
- `newFilteredDeck` opens `FilteredDeckSheet` (deckId 0) as an overlay; on save the frame opens `deck/<id>`.
- `customStudy` opens `CustomStudyDialog` for the current `deck/<id>` route; on other screens a toast says "Open a deck to use Custom Study." If custom study built a deck, the frame goes to Study.
- `OverlayProps` gained optional `deckId`, `onOpenDeck`, `onStudy` (additive).
- Gallery: `filtered` added to `feature-sections.ts` (glob) and `FEATURE_GALLERIES` with the six ids (filtered-create, filtered-edit-preview, filtered-loading, filtered-error, custom-study, custom-study-error), export `FILTERED_SECTIONS`.
- Owner answers applied: A-Q8 (no English outside strings.ts: new toast string in `strings.ts`). No filtered-specific answer found in the answers file.
- Quick gates: G0, G1 (vitest 434), G8 PASS.

## Tests added
- AppFrame: newFilteredDeck opens the sheet; customStudy outside a deck shows the toast and no dialog; customStudy on `deck/42` passes deckId 42.

## Follow-ups
- Browser "create filtered deck from search": the Browser exposes no search hook (the route param is only its initial search), so `initialSearch` is not passed. Needs the Browser to publish its current search.
- Exports verified via `git show agent/ui-study/P12.02:...` (FilteredDeckSheet, CustomStudyDialog, FILTERED_SECTIONS); real glob path untested here. After merge, update G6 visual baselines for the six new sections.

## Evidence
`docs/orchestration/reports/assets/FRAME-WIRE-4/gates-quick.txt`. No visual change in this tree, so no screenshots (P12.02 has them).
