# LAST-KEYSTROKE report

## Summary
- Branch `agent/ui-authoring/LAST-KEYSTROKE`, on `helper/OPTIONS-WINDOW-b` (a2b62553), not on `lane/base-core`: finding 74 needs its `platform/leave.ts` and the Quit that asks windows one at a time. That branch contains lane/base-core. Merge it first (or with this one).
- Fix round 1 is on `agent/ui-authoring/LAST-KEYSTROKE-fix1` (from 322a22e5; the builder's worktree still held the first branch). It replaces that branch.
- All four findings were real and are fixed. 51 and 60 are the same bug.

## Findings
**51, 60: a tag still being typed (Add, Edit Note sheet). Proven, fixed.** `NoteEditor` kept the text to itself, and Ctrl/Cmd+Enter sent the tags of the last render. The host now holds the text (`tagText`) and saves `withTypedTags` (`editor/tags.ts`), as the reference commits tag edits first (ts/routes/editor/NoteEditor.svelte `saveNow`). A refused add leaves the text in the field. In the sheet the text counts as unsaved, so closing asks. `TagInput` itself has no user besides the gallery; `NoteEditor` is the only tag field that saves (the bulk Add Tags dialog already read its text).
**61: Ctrl/Cmd+S in Deck Options. Proven, fixed.** The field being edited is committed first (`platform/leave.ts` (`commitField`); reference `commitEditing`, ts/routes/deck-options/lib.ts:460), then the newest state is saved. This covers learning steps, relearning steps and the FSRS parameters. A field that was only clicked commits nothing: its text is rounded, so the shortcut would have saved a change nobody made.
**74: Browse. Proven, fixed.** `useLeaveGuard` has a new option `save`: the page saves first and asks only if that fails. The inspector uses it, so it covers main, the detached window, Quit and going to another screen. A tag still being typed counts.
- Save fails: the window stays, the text stays, and "Discard your changes?" asks (the Edit sheet's words, no new string).
- Save never ends: the question comes after 5 s (`SAVE_LIMIT_MS`), so closing can't hang. A frozen page is still ended by the shell's ping.
- Save can never land (note or layout changed elsewhere): the window stays once, so the user sees the message that the edit was lost.
- Fix round 1 (review, right, fixed): Browse dropped its close listener after every autosave. Tauri removes the page's handler first and the shell's entry a round trip later, so a close in between was held and reached nobody (and a Quit stayed marked). The detached window now holds its close from the first edit until the page goes (`useLeaveGuard({ stay })`); with all saved it closes at once, without a question. A page that hangs then: the shell's ping, as before.
- Main keeps the hold per burst: its close sync takes a second close request as "close now" and would cut the sync off.
- Shell: Browse is in `ASKED`; its capability gets `core:window:allow-close` and `cmds-quit`. No destroy permission.

## Red and green
| What | Red | Green |
|---|---|---|
| `add/`, `editor/`, `options/`, `browser/last-keystroke.test.tsx` (27) | unfixed copy: 22 failed, 5 passed (guards that nothing extra is saved) | all pass |
| "only clicking … saves nothing" (2) | shortcut fix without the rounding guard: 2 failed | pass |
| `e2e/last-keystroke.spec.ts` (Chromium, 3) | unfixed copy: 3 failed | 3 passed, with `a11y/keyboard.core.spec.ts` (11 passed) |
| Rust: `quit_asks_the_windows_…`, `only_the_windows_quit_asks_…` | Browse out of `ASKED`: 2 failed (`ClosesMain`, not `Asks(Browse)`) | pass |
| Fix round 1: `browser/last-keystroke.test.tsx` "a close just as the autosave lands…", "holds the close once…" | round 0 code: 2 failed (the window stays open; 3 registrations, not 1) | pass |
| Fix round 1: `leave-save.test.tsx`, `stay` (4) | round 0 code: 3 failed; "the page goes" passed (a guard) | pass |
| `platform/leave-save.test.tsx` (4, new option) | none: the option is new | pass |

- Vitest on add, editor, options, browser, platform, App, leave, undo and profile-switch: 63 files, 1290 of 1291 passed. The one failure was in my new Add test (a role query while the suggestion list was open); fixed, and `features/add` plus the leave tests ran again: 162 passed. The other files were not run again after that test-only change
- Fix round 1: 10 files, 230 passed (both files above, every `leave` test, `browser/inspector-edit`, `sync/close*`). tsc (both configs), eslint and prettier on touched app files green. No Rust touched.
- Round 0: tsc (both configs), eslint and prettier on touched files: green. Rust: clippy on jade-app green, `shell::` 150 passed, `cargo fmt --check` green (formatting was fixed after that run, one tuple, no code change).

## Existing tests changed
- `capability_lock.rs` `window_close_is_granted_…`: `browse` added to the expected windows.
- `windows.rs` `quit_asks_the_windows_…`: a Browse step added; Settings is now the window Quit doesn't ask.
- `windows.rs` `keep_editing_drops_the_quit`: the window that can't cancel is `settings` (was `browse`, which now can).
- `platform/test-window.ts` (fix round 1; the fake window, not a test): drops a listener in Tauri's two steps, so it is stricter. No assertion was changed.

## Speed
By reading, not measured: nothing was added per keystroke in a field. Browse in its own window registers its close listener once (fewer calls than in round 0); in main once per burst of typing. Tag typing re-renders the host, as field typing does. Leaving Browse with an unsaved edit now waits for that one save; with nothing unsaved it is as before. Study, scrolling and start-up are untouched.

## Not run
- A real Tauri window closing or quitting: the close is proven against `platform/test-window.ts` and Tauri's mock runtime only.
- WebKit, the full suites and the gates (the master's run).

## Follow-ups
- OPTIONS-WINDOW c: conflicts expected in `leave.ts` and in `capability_lock.rs`'s window list (keep both `browse` and `deck-options`). Its private `commitField` is the same as `platform/leave.ts` (`commitField`): keep one. The rounding guard in `rows.tsx` and `FsrsOptions.tsx` is copied from it word for word.
- Main, no close sync on: the same gap after an autosave remains. One close or Quit in those few ms is ignored, and the Quit stays marked until main closes. No text is lost. A fix needs `closeSync.ts` and the guard to agree who answers a request.
- Another bug, not fixed: a change to the same note from another window reloads Browse's editor and drops a tag still being typed there.
- Another bug, not fixed: closing Add with only a tag typed doesn't ask (`typed()` ignores tags on purpose).
