# UNDO-ROUTE: Undo and Redo reach the editor with the focus

Branch `agent/platform/UNDO-ROUTE`, from `master/BATCH-313`. Findings J13, J14 and J18 of JOIN-REVIEW-312.

## What was wrong, in the real app on Linux
The menu takes Ctrl+Z and Ctrl+Y; the page never sees the key (checked at each press in the new walk).

- **J13, confirmed.** Two masks drawn in Add, Ctrl+Z: both masks stayed and the note added before was removed from the collection.
- **J14, confirmed, but narrower than written.** In a page where nothing was typed (a note opened in Browse), a cut was not given back by Ctrl+Z: the field stayed empty. After typing in the same page it worked: WebKitGTK then tells the field "undo", and the field's own history answers. So it fails exactly where the webview's own list is empty. I did not see it change another field in the real app; the review saw that in headless browsers.

## Fix
- **Fields** (`platform/bus.ts`): Undo or Redo from the menu or the palette is first offered to the focused text element as its own key, as Zoom In already is (`offerKey`, now shared with `zoom.ts`). Whoever takes it, that was the undo. Only if nobody does, the webview's own undo runs, so plain inputs and the HTML view (no history of its own) keep it.
- **A field with nothing left to undo takes the key too** (`engine/editor.ts`, `|| true` three times). Otherwise the webview's list, shared by all fields, would be asked next. This is the only edit in the helper's files.
- **Masks** (`OcclusionEditor.tsx`): the editor takes Undo and Redo from the bus from a press or focus in it until one elsewhere. The focus alone is not enough: a removed mask, or a clicked button on macOS, leaves it on the page. It works in the Edit Masks sheet, not under a question in front of it, and not during a save.
- **J18**: the word "drop" is gone ("Paste or choose a picture, …"). Taking real drops needs a stored-name way into `OcclusionNoteEditor.tsx`, about 30 lines with the handler and outside the allowed files.

Nothing undoes twice: the made-up key is marked, the keyboard layer skips it, and an editor that takes it ends the matter.

## macOS and Windows (read, not run)
- **macOS**: the same menu item with ⌘Z and the same bus, so the same bug and the same fix, for a click and for the key. If the web view should see the key before the menu, the editor takes it there and the menu never fires.
- **Windows**: no native menu; the key reaches the page and the editor directly, so fields and masks were right already with the focus in them. With nothing left to undo in a field, the bus then asked the webview's shared list; that is fixed. So is the mask editor with the focus on the page.
- **Open, Windows only**: Edit › Undo clicked in the ⋯ menu *inside* the main window still undoes the collection, because opening that menu takes the focus out of the field. Browse saves the typing first, so that undo takes back the last saved edit. Remembering the field across that menu would be a change in `AppFrame.tsx`; the key and the palette are right.

## Tests
**Real app on Linux (WebKitGTK 2.54.5), scenario 14:** 9 of 9 checks green with the fix: Ctrl+Z after a cut in the second field, after a paste (and Ctrl+Y), after bold, with nothing left, on masks, outside the editors, and in a note where nothing was typed. On `master/BATCH-313`:
- the mask check is red (masks 2 instead of 1, notes 1 instead of 2), and the check after it falls with it;
- the check in a note where nothing was typed is red: the cut text is not given back (`["",""]`). That comes from the run where the check stood second. In its present place the old build fails it earlier, because the mask check has by then undone both notes;
- the four checks after typing in Add are green in the old build too. They guard, they don't prove.

**Page tests:** new `app-frame/undo-route.test.tsx` with real field editors, the real mask editor and the real collection fallback. 8 of the first 11 were red on the old code (one of them from a mistake in the test, the HTML view one); 11 of 11 now. The neighbours (platform, editor, Add, undo, Study, Browse inspector, i18n): 1,436 passed; the 2 that failed were mistakes in the new file, since fixed. tsc and eslint clean.

**The rest of the walk with the fix** (scenarios 0 to 6): no new failure of a check itself. 13 checks are red only because their bug is fixed and their `knownBug` mark is still there (Ctrl+2 to Ctrl+7 and Ctrl+Backspace in Browse; audit rows 2, 3, 8, 9, 22 and 27). I left the marks: they are not this step's. `agent/platform/WINDOW-LINUX` has already taken nearly all marks off.

The new walk is `tools/smoke/undo.test.mjs` (scenario 14), listed in `walk.sh` and the README. `agent/platform/WINDOW-LINUX` changes the same line of `walk.sh` and the same table row of the README: keep all file names when joining. It works with that branch's helpers and with today's.

## For the master
- No contract, binding or Rust change.
- Limit of the walk: under the driver the page's file input opens no dialog, so the picture is given to the input directly.

Skills loaded: none new.

# Revision 1 (UNDO-ROUTE-r1, on BATCH-322)
1. **A press on blank space ended the mask editor's undo: fixed.** It now gives undo up only when the press or focus lands on another control (button, link, text field, anything in the Tab order, a row or menu item) or in another dialog or menu. The sheet and the scroll area *around* the editor don't count, even when they take the focus.
   - Red first: the press beside it in Add (4 masks instead of 3) and the press in the Edit Masks sheet (undo not taken). Green now. A third test guards the other side: a question in front that takes the focus itself still gets undo away from the masks; it was green before too.
2. **`undo-global.test.tsx` "(a) on Today…" without `collection_undo`: timing, not a fault, as far as I can show.**
   - The undo's code loads on the first Undo (`import("./collection-undo")`), and this is the first test that needs it. `waitFor` gives up after 1 s.
   - With that load slowed to 1.5 s, the test failed with the same message, and the call came right after. The load took 41 ms in a quiet run, so it takes a very busy machine. I did not see it fail by itself.
   - The app only waits a little longer for its first Undo; nothing is lost. The test now loads that code before it starts; nothing in it is weaker.

Tests: `undo-route`, `undo-global` and the occlusion folder 91 of 91; eslint and tsc clean. Not run: the walk (scenario 14 has no blank press), the whole suite.

# Revision 2 (UNDO-ROUTE-r2, on BATCH-344)
- **Keeping the editor open after "Discard your changes?" cost the masks their undo: fixed.** A press or focus in a dialog that doesn't hold the editor no longer takes undo away. While such a dialog is in front, the editor declines Undo and Redo instead (`frontModal` in `platform/bus.ts`, taken out of `dialogName`), so nothing is undone under a question.
- Red first: a mask with the focus, a question opened and closed with the focus on the page, then the menu's undo: 3 masks instead of 2, and `collection_undo` ran. Green now; the tests with a question in front are unchanged.
- Correction to revision 1: its "eslint clean" was wrong. One lint error (`tabIndex` on a region) was in the new test file. Fixed here.
- Tests: `undo-route`, `bus` and the occlusion folder; tsc and eslint clean. Not run: the walk, the whole suite.
