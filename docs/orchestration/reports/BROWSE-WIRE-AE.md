# Report BROWSE-WIRE-AE — Find, Card Info and a deck's page work in Browse; the note being typed in is left alone
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/BROWSE-WIRE-AE, with FRESH-SCREENS-CDE (revision 2) and master/BATCH-287 merged: one head for both
**Status:** DONE

## Rows
| Row | State |
|---|---|
| #21, #70 (M5), #71 (M6), #80, #81 (M10) | done earlier by BROWSE-WIRE b + c |
| HOST-WIRE | did none of #18, #19, #23, #30; it opened Browse on a search from Add and exports the selection |
| #18 Find | **here** |
| #19 Card Info | **here** |
| #23 deck page | **here** |
| #30 occlusion editing | **here** |

## What changed
- **#18:** Edit > Find and the toolbar's Search put the focus in Browse's search box with its text selected. Elsewhere they open the palette as before.
- **#19:** Card Info shows the card under the cursor; in notes mode the note's first card; without a row, "No card selected". What is typed in the inspector is saved first, because Card Info's Edit reads the note from core. Browse's own window gets the approved `cmds-stats-card`.
- **#23:** Browse Deck opens Browse on the search core writes for the deck's name (`searchBuild`), so quotes, `_` and `*` in names are right. The deck is no longer made current for it.
- **#30:** an Image Occlusion note has "Edit Masks…" above its fields (`MasksSheet.tsx`): the mask editor Add uses, in a sheet. What is typed in the inspector is saved first. Closing with unsaved masks asks. The sheet outlives a reload of the form behind it. After a save the form and rows are read again; cards for new masks come with the save's own event (by construction, no test of its own).
- **Inspector.** Any note added, deleted or edited anywhere used to save, lock and rebuild the form, which took the focus. Now it first looks whether its own note or note type changed and does nothing if not. If it did, EDITOR-JOIN's rule holds: only what was edited here goes on top of the note as it is now, field by field, tag by tag, also for this window's own changes from outside Browse (undo, import). A read from before our own last save is not taken for someone else's text.

## Evidence (merged branch, on master/BATCH-287)
- Green: 2,713 tests (`features/{browser,import,home,deck,study}`, `card-frame`, `design/primitives`, `ipc`, `app-frame`, `platform/leave`, `App.test.tsx`), ESLint on the touched files, `tsc`. The leave tests are among them.
- Red: 18 things broken one at a time, each fails its own test: 8 for this step (reload on every change, waiting text over theirs, no Find, no Card Info, unfiltered deck, masks inside the form, closing without asking, a shape altered on reading), 10 for FRESH-SCREENS revision 2.
- Rust: `capability_lock` 13 green, and red with the `cmds-stats-card` line taken out; `op_changes_fixture` green, so the leech entry is the real core's; `cargo fmt` clean.
- Masks from Anki: `masks.test.tsx` uses the shapes core reads from the real package (text, turned rectangle, oval, polygon). A changed header sends all of them back equal; moving one leaves the others equal.

## Existing tests changed
`inspector-edit.test.tsx`: four tests announced a change of the note without changing it, and expected a reload. They now change its second field first (`editElsewhere`); every assertion is as it was.

## Known limits
- Saving masks writes the whole occlusion note: header or extra text changed in another window while the sheet is open is overwritten.
- The oval tool is still in the mask editor. The owner's answer (A-IO-OVAL-MASKS) says only that he has made none, so I removed nothing and convert nothing.

## Files outside my paths
`design/primitives/Table.tsx` (optional controlled anchor), `card-frame/{CardFrame.tsx,protocol.ts,runtime.ts}`, `app-frame/screens.tsx`, `features/{deck,study,home}`, `App.test.tsx`, `capabilities/commands-browse.json`, `capability_lock.rs`, `op_changes_fixture.rs` and its JSON.

## Not run
The full suites, Playwright, the gates and the real app. Scrolling, sound and focus between two real windows are only imitated by the tests.
