# Report BROWSE-r3 — the review round of FRESH-SCREENS and BROWSE-WIRE-AE
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/BROWSE-r3, on master/BATCH-291
**Status:** DONE

1. **Dialog without a selection:** no rows counts as stale: the message shows and the dialog closes. Its words keep the number of rows it was opened for.
2. **Masks sheet:** Browse hosts it by note id, so the row can go without it. While it is open, a search from another window goes through `leaving`; a clean sheet closes for it. With no sheet open the search runs at once, as before: the inspector keeps an edit that can't be saved (`host-wire.test.tsx` pins that).
3. **Moving cursor:** the last try takes cursor, anchor and selection as they are by then, from the rows in view and a page on either side. Without a cursor an arrow key starts at the first row in view. That rule is in the shared `Table`; scrolled to the top nothing changes.
4. **Stamps:** picks belong to the results on screen. One that comes as newer results are about to be drawn is ignored.
5. **Cancel** in the masks sheet, in every state.
6. **Escape** while drawing a polygon drops only the polygon.
7. **Focus** returns to Edit Masks… after a save: the button is outside the form that starts again.
8. **Find:** one `focusSearch` for the menu, Ctrl+F and the preview. The `knownBug` mark in `tools/smoke/keys.test.mjs` is gone; the smoke walk itself was not run.

## From the gap sweep (2026-12-24)
- **G27:** Delete, Find and Replace and Change Note Type open once the selected notes are counted, and say that number. The toast after a type change counts notes too.
- **G28:** Change Note Type tells loading, failed (with Try Again) and mixed types apart. Mixed is found before any mapping shows, with one search (`nid:… -mid:…`). Find Duplicates has the search box's own words for a search that failed or can't be read.
- **G29:** a picture that can't be used is explained beside the old one, as an alert, until one works. Three reasons are told apart: not a picture, over the size limit, couldn't be stored. A sound file is refused now; before, it was stored and set as the picture.

**New words, for the designer:** "The picture couldn’t be added. Try again." (`occlusion.imageNotAdded`). Everything else reuses sentences that exist: "That file isn’t an image {appName} can show…", "Files over {limit} MB can’t be added.", "This item couldn’t be loaded." with Try Again, "Loading note…", "This search couldn’t be understood…", "Searching failed…".

## Evidence
- Green: 2,287 tests in `features/{browser,editor,add}`, `design/primitives`, `platform`, `app-frame` and `App.test.tsx`; `tsc`; ESLint on the touched files. The last full run had one red, a wrong word in my own G28 test; that file was run again after the correction.
- Red: the five tests for G27 to G29 failed on the code before the fix. For the review's points 13 things were broken one at a time (G27 to G29 included), each turned a test red. Not covered by a test: Find from the card preview (it uses the same function as the other two ways).
- Existing tests changed: `masks.test.tsx` now renders the whole Browser instead of the inspector alone, and checks that the rows are read again instead of a callback. `occlusion-ui.test.tsx` passes `"notImage"` where it passed `true`. No assertion got weaker.
- One run had `add/typed-since.test.tsx` ("each field keeps what was typed") red on focus; the runs before and after were green. It waits a fixed 50 ms; not touched.

## Not run
Playwright, the smoke walk, the full suites, the real app.

## Merge of master/BATCH-302 (NOTE-BASE)
NOTE-BASE's `InspectorEditor.tsx` is the base. On top of it: the Edit Masks… button above the form, which waits for the NoteLoader's `saveAll`, and `onEditMasks` to the Browser. After a mask save the Browser bumps `revision`, which is NOTE-BASE's own reload (waiting edits saved, form locked, note read again). `FormControl.reload` had no caller left and is gone. In `masks.test.tsx` its test is unchanged; only the fixture got both sides' parts.
Green on the merge: 590 tests (`features/browser`, `features/add`, `editor/occlusion`, `table.test.tsx`), `tsc`, ESLint. Red: without that reload its test fails; with the button inside what is built anew the focus test fails.
