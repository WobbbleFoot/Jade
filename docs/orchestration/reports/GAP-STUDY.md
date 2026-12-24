# Report GAP-STUDY — six confirmed gaps in Study and Deck Options
**Agent:** ui-study · **Branch:** agent/ui-study/GAP-STUDY · **Code:** fba96e324 (this report is the commit after it) · **Base:** master/BATCH-295 (7adc71abe)
**Status:** DONE (GitHub still has to run Playwright and the full suites; the end screen pictures need renewing)

## Summary
- **G1:** on a filtered deck's page, Deck Options (O, menu, palette) opens that deck's own Edit Filtered Deck sheet.
- **G12:** the Deck Options window recognises a filtered deck and says where its options are, with a button that shows the main window. Deck Options chosen inside that window does nothing, so it keeps its deck.
- **G3:** on Study's end screen, an import made from this window restarts the session once the import sheet is closed. New cards show; otherwise the end screen's numbers are read again.
- **G31:** the time limit sentence counts the period's own cards (a card answered twice is one card) and the minutes that really passed.
- **G32:** the tile reads "Tomorrow / Next study day" (or "Later today").
- **G33:** an empty list says "Nothing to redo" or "Nothing to undo", not as an error. Any other failure shows its own error sentence.

## Tests
| Run | Result |
|---|---|
| Red, 6 files, old code | 14 failed, 238 passed (all 14 are new or re-worded assertions) |
| Green, 72 files (deck, study, options, i18n and the frame and platform tests near them) | 1,199 passed, 1 failed |
| That one failure | My own new G31 test was wrong (4 cards dealt, so two different cards were answered). Fixed to 3 cards. |
| `ReviewerModes.test.tsx` after that | 8 passed on the new code; on the old `ReviewerModes.tsx` 1 failed, 7 passed |

The 72 files were not run again after that one-line test change. Prettier, eslint, `tsc` (both projects) and gate G8 pass.
"answers undone from an earlier period" also passes on the old code: it guards the new counting, it is not a red test.

**Existing tests changed:** `StudyEnd.test.tsx`, two assertions: "Next cards due" is now "Next study day", because the old label was the fault (G32).
`StudyScreen.options-live.test.tsx`: the `tell` helper takes an op name; its old calls are the same.

## New words (for the designer)
| Where | Text |
|---|---|
| End screen, third tile's label (was "Next cards due") | Next study day |
| Study, Redo with nothing to redo | Nothing to redo |
| Deck Options window, filtered deck, title | “{deck}” is a filtered deck |
| the same, body | Its options are in the main window. Open the deck there, then choose Edit Filtered Deck. |
| the same, button | Show Main Window |

The time limit sentence keeps its words. A failed undo or redo uses the app's existing error sentences.

## Decisions & assumptions
Owner answers applied: A-BUTTON-TITLE-CASE (the button), A-P11.01 and A-P11.04 (unchanged). I read these, A-ANKI-REF, A-COMPACT-ONCE and A-V1-GAPS in full; of the other "all" entries I read only the index line.
Skills loaded: tdd, accessibility-compliance
1. G12 is solved in the Deck Options window, not in each window that asks: About, Settings and Card Info may not read decks (`cmds-catalog-read`), and this needs no new permission.
2. G3 acts only on the op `import`. It waits for the sheet to close, so no card's sound or answer time starts behind it. It restarts the session, as raised limits do, instead of `refreshQueue()`, so "Keep going" and the numbers are right when the cards went to another deck.
3. G31 names the minutes that passed, not the limit: a card is never interrupted, so a period can be longer. The reference app shows the limit.
4. Redo outside Study stays quiet, as `collection-undo.ts` decided. Only its comment changed: it said there was no such string.
5. `Reviewer.tsx`, `CardFrame.tsx`, `card-frame/*` and `features/browser/*` are untouched.
6. Files outside my paths: `features/options/*` and `options.json` (G12), one comment in `app-frame/collection-undo.ts`, one sentence in DESIGN_SYSTEM §5.3 (G32).

## Requests to master
- Renew the gallery pictures `study-end*` that show the third tile (`PW_VISUAL=1`): the label changed.
- The Deck Options window's filtered state has no gallery entry or picture; the designer may want to see it.

## Risks noticed
- While a filtered deck's page is still loading, O opens the Deck Options window for that deck, which now shows the filtered message instead of an error.
- My first test edits were made with a script in the scratchpad, against protocol §2 ("Edit files with the Edit and Write tools"). Everything after was made with Edit, apart from one `sed` on a test line and one temporary swap of `ReviewerModes.tsx` for the red run (restored and checked).

## Not run
Playwright, the real app window, the full suites, `just check-fast`, gates G0 and G1. No screenshots.
