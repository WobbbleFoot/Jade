# Report DROP-MEDIA: pictures and sounds reach a field by drop and by a button; Tab goes field to field
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/DROP-MEDIA · **Base:** lane/base-core · **Status:** DONE, not tried by hand in a built app

## Plan (checked against the code and Anki)
1. **Cause of #20.** Every window has Tauri's native drop handler on (`dragDropEnabled` default). `tauri-runtime-wry` answers every drop with `true`, so wry never passes it to the page: the field's DOM `onDrop` only works in a browser. `lib.rs` then keeps `.apkg`/`.colpkg` paths and ignores the rest.
2. **Keep the native handler.** Turning it off would give the page bytes but no path, and Import needs the path (DEEPLINK-WIRE).
3. **Shell.** Decks still go to Import. The other files of a drop are remembered for that window (last drop only) and announced to it as `files_dropped { dropId, names, x, y }`, with no paths.
4. **Command** `editor_add_dropped_media(dropId, indexes)`: reads only the asked files of that window's own last drop, once, through `Collection::add_media_file` (its name rules). The page can't name a path. Granted with the editor set: main, Add, Browse.
5. **Page.** The field under the pointer takes the drop, as Anki does (`focusIfField`, NoteEditor.svelte:625). The point is in window units, so it is divided by the zoom.
6. **Button (#73).** A paperclip beside the microphone in the field's row, so Add, Browse and Study's Edit sheet get it together. It is a file input, as in Image Occlusion: no dialog permission is needed, and the page gets only the chosen file.
7. **Tab (#74).** The field's row and format bar become Base UI toolbars: one Tab stop each, arrows inside. They are Tab stops only while focus is in their own field (or it is collapsed), so Tab goes Front to Back and Shift+Tab from a field reaches its own buttons. Anki uses `tabindex="-1"` (StickyBadge.svelte:61), which leaves no keyboard route.

## What changed
- `app/src-tauri/src/shell/dropped.rs` (new): remembers a window's last drop, sends `files_dropped`, holds `editor_add_dropped_media`. `lib.rs` calls it before the package delivery, which is unchanged.
- `permissions/command-groups.toml`: the command joins `cmds-editor-carriers` (main, Add, Browse). No capability file changed and no plugin permission was added.
- `features/editor/dropped.ts` (new) and `FieldEditor.tsx`: the drop, the paperclip, the two toolbars. `platform/zoom.ts` now remembers the factor it set.
- Bindings, `contracts/{ipc.md,public-api.txt}`, DESIGN_SYSTEM §5.4, the mock (`ipc/mock/base.ts`), two i18n keys. `core-api.md` needs nothing: core is unchanged.

## Evidence
- **Red:** the new `add-media.test.tsx` against the base's `FieldEditor.tsx`: 8 failed, 1 passed (the collapsed field, which already worked).
- **Green:** 9 of 9. Touched Vitest set (editor, add, platform, i18n, ipc, App, Browse inspector): 984 passed in 46 files, no unhandled errors.
- **Rust:** 46 of 46 (`dropped`, `capability_lock`, `open::`, `carriers`, `bindings_are`, `frame_ipc`, `features::`). `a_dropped_picture_is_stored_under_the_cores_name` is the test with real core data: real files, a real profile, a name already taken. The Rust tests were written with the module, so there is **no red run** for them.
- **Playwright** (Chromium, mock): the Add and Browse tests of `keyboard.core` and `keyboard.flows`: 8 of 8.
- tsc, eslint, prettier, cargo fmt and clippy (`-D warnings`, all targets) are clean.

## Fix round (after review; branch agent/ui-authoring/DROP-MEDIA-FIX1)
The builder's worktree still held the first branch, so the fixes sit on a new one that starts at its head, a58e6480.
- **Place (right):** a drop goes after the content and replaces nothing, also when text is selected while the file is stored. The paperclip does the same in a field never visited; otherwise it keeps the caret and replaces a selection, as paste does.
- **Late reply (right):** if the note is gone, a toast says the file isn't on it. Add and Save are not held.
- **Large files (right):** errors are caught per file, and the page reads no file over 100 MB (Anki's own limit for one media file, rslib/src/sync/media/mod.rs:27).
- **HTML view and plain-text fields (right):** both take a drop; the HTML view switches back to rich text, as in Anki.
- **Real drag in a built app (right):** still not done; see Not run.
- **Red:** the new tests against a58e6480's `FieldEditor.tsx`: 9 failed, 10 passed, plus an unhandled `RangeError`. The caret test passed before too; it is a guard. The two late-reply tests then also failed on the fix because their query matched the toast and its live region; the query now names the visible one.
- **Green:** 19 of 19. Editor, Add, Browse, platform and i18n: 1039 passed in 46 files, no unhandled errors. tsc, eslint and prettier are clean. No Rust changed, so no Rust test was run again; Playwright was not run again either.
- eslint also flagged `dropped.ts:55`, which the first version called clean; fixed.

## Tests changed
None from the base. In the fix round `add-media.test.tsx` gained 10 cases and its harness an `initial` prop. Added in the first version: `features/editor/add-media.test.tsx` (9), `shell::dropped` (3), `capability_lock::dropped_files_only_reach_the_windows_that_edit_notes`.

## Decisions
- The command is named `editor_…`, not `media_…`: `capability_lock` keeps every `media_*` command except `media_add_file` to the main window, and that test stays as it is. The new test pins who holds this one.
- The media type list stays in one place (`engine/media.ts`): the page picks the indexes, the shell reads only those.
- A dropped file goes after the field's content, not at the pointer, and replaces nothing. This is Anki's `refocus` (RichTextInput.svelte:125-130); the first version used the caret and wrongly called that Anki's way.

## Known limits
- Plain-text fields have no paperclip (as with the microphone); they do take a drop.
- The paperclip and paste refuse files over 100 MB (the page sends bytes as JSON) and say to drop the file instead.
- Add and Save don't wait for a file still being stored: if the note is gone by then, a message says the file isn't on it. The file stays in the media folder until Check Media.
- A window keeps only its last drop: a second one within milliseconds of the first makes the first say it couldn't be added.
- On macOS, Tab reaches buttons only with the system's keyboard navigation on; the fields are unaffected.

## Not run
- **A real drag from a file manager into the built app, on any OS.** The cause and the coordinate units come from reading the wry 0.57.3 and tauri-runtime-wry 2.12.5 sources. Please check by hand: a picture onto Back in Add, at zoom 100 % and 150 %, on Windows with display scaling too; then an `.apkg` onto a field.
- The native file picker behind the paperclip in the built app.
- Visual baselines: each rich field's row has one more button, so gallery pictures with a note editor will differ.
- The other Playwright suites (axe, forced colours, WebKit) and the gates.
