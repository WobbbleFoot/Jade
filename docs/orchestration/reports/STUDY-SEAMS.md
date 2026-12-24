# Report STUDY-SEAMS — J4, J5, J6 of JOIN-REVIEW-312
**Agent:** ui-study · **Branch:** agent/ui-study/STUDY-SEAMS · **Base:** master/BATCH-313 (9d69e40a6)
**Status:** DONE (Playwright and the full suites are for GitHub)

## Summary
- **J4** (`ReviewerModes.tsx`), partly as dispatched: a limit that ran out on the end screen starts a new period with the next card instead of opening the sheet. A shorter stay on the end screen still counts (decision 1).
- **J5** (`StudyScreen.tsx`): cards deleted by Empty Cards or Find Duplicates, sheets over Study, now reach the session once the sheet is closed. The deleted card leaves; if it is still answerable, the card on show stays.
- **J6** (`StudyScreen.tsx`): on the end screen, a change from another window waits until this window has the focus and no sheet is open. With a card on show it still comes at once.
- The import from GAP-STUDY now follows the same rule (focus and no sheet; before, only the sheet).

## Tests
| Test | On the old code |
|---|---|
| `ReviewerModes.test`: a session that goes on from the end screen starts a new period | red |
| `StudyScreen.options-live.test`: a card deleted in a sheet over Study (`emptyCards`, `removeNotes`) | red, both |
| the same file: a card added in another window waits for this one, and for its sheet | red |
| the same file: Study's own Delete Note reads nothing more | passes (guards against a double restart) |

The red run also failed the two tests after these, only because a failed test left its fake sheet open. One helper now removes it.
Green: 54 files, 884 tests (Study, maintenance, the frame's study and options tests). Prettier, eslint and `tsc` pass.
No existing assertion changed; the import test uses that helper.

## Decisions
1. J4: the dispatch asked for a new period at every restart from the end screen. That broke an existing test, `StudyEnd.test.tsx` "keeps the time-limit timer: the limit still falls when it would have (r1 #9)": Keep going after 30 s on the end screen stays in the same period. I kept that test and its rule. What is left: study 5 minutes, wait 4 on the end screen, go on, and a 10-minute limit still falls 1 minute later and names 10 minutes. **For the master:** if every restart should be a new period, that test's rule has to be withdrawn; the change is then one condition.
2. J5: only the ops `emptyCards` and `removeNotes`, and with a card on show only while a sheet is open, because Study's own Delete Note restarts the session itself.
3. Files that TYPE-FOCUS works on (`Reviewer.tsx`, `card-frame/*`, typed answers) are untouched.

Owner answers applied: none new. Skills loaded: none new (tdd and accessibility-compliance from GAP-STUDY, same session).

## Risks noticed
- Check Database can also remove cards from a sheet over Study. It isn't handled here: not in the finding.
- A deleted card can still be answered in the up to 250 ms between closing the sheet and the next look; the result is the old error screen.

## Not run
Playwright, the real window, the full suites, gates G0 and G1.
