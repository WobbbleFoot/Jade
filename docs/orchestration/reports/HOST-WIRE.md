# Report HOST-WIRE — visible controls that did nothing are connected or hidden
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/HOST-WIRE · **Base:** lane/base-core@c3da4733 · **Audit rows:** 31, 36, 51 (part), 77

## Plan (checked against the code and Anki)
1. **#31 History.** `AddWindow` gets no `onEdit` from its host, so a click did nothing. Open the existing Edit sheet in Add (`useEditNoteSheet`); Add's capability already allows its commands. The "Added" toast keeps Undo.
2. **#51 Show Duplicates.** Hidden, because no host passes `onShowDuplicates`; and its search `dupe:<id>,el perro` breaks at the space. Quote and escape it as Anki does (`rslib/src/search/writer.rs:153` `write_dupe`). Windows open by kind only, so the search is handed over in local storage; the Browse window takes it when it opens, or at once if it is open.
3. **#51 Export Selection.** Hidden, because no host passes `onExport`. Browse in the main window opens the existing Export sheet on the selected notes (`ExportScope::Notes`). Browse's own window may not write files (capabilities), so it stays hidden there.
4. **#36 Size.** Nothing reads `fontSize`: remove the control, keep the stored value.
5. **#77 Recording on Linux.** The WebKitGTK handler was installed once, at launch, on main. Install it as each webview is created, for main, Add and Browse only; audio only.
6. **"a sync".** One ungated sentence: the edit conflict. Onboarding, Note Types and Change Note Type already choose their text by the sync flag.

## What changed
- Add > History opens the note in the Edit sheet, in the Add window. Its keys no longer reach Add's own shortcuts.
- Show Duplicates in Add opens the Browse window on `"dupe:<note type>,<first field>"` (`platform/browse-search.ts`, `browser/BrowseWindow.tsx`). If Browse can't open, a toast says so.
- Browse > Actions > Export Selection… in the main window opens the frame's Export sheet on the notes of the selection, also when cards are selected. Hidden in Browse's own window.
- Note Types > Fields: no "Font size". New and stored values are unchanged.
- Linux: `shell/media_permission.rs` is a plugin hook on each webview, like `webrtc.rs`. Main, Add and Browse may record audio; video and every other window stay denied.
- The conflict sentence is "Another window updated it while you were editing."
- The mock's Browse search understands `"dupe:…"`.

No IPC command, contract, dependency or capability changed.

## Evidence
- **Green, app:** tsc 0, eslint 0, prettier clean; vitest 496 of 496 (add, browser, notetypes, `App.test.tsx`, i18n, undo-global). An earlier run also passed `platform/` and `edit-note`.
- **Red, app** (same tests on the base's product files): 8 failed, 131 passed. Two of the 8 fail only because the new function doesn't exist there.
- **Green, Rust:** jade-app lib 367 of 367 (8 ignored by default); 2 of 2 selected jade-core tests; clippy (`-D warnings`) and fmt clean.
- **Red, Rust:** with the old unquoted search `add_window_duplicate_searches_find_their_note` fails; with main only and no hook, 3 of the 4 microphone tests fail.
- **Across the seam:** `crates/core/tests/fixtures/add_duplicates_search.json` holds 6 first fields (spaces, quotes, backslashes, `*_%`, HTML). The app test checks Add writes exactly those searches; the core test adds the notes to a real collection and each search finds its note only.
- One flake: `undo-global` "(a) on Today…" failed once in the first run and passed in the second. Cause not looked into.

## Fix round (review of 6e2583b4; branch `agent/ui-authoring/HOST-WIRE-r2`, on top of it)
All three findings were right.
1. Asking again for the search Browse opened on did nothing. Only the first take at mount is skipped now.
2. A new search remounted Browse and could lose an unsaved edit. It now goes to the open Browser's own `runText`.
3. Export Selection's sheet died with the Browse screen. The frame's Export sheet takes the notes instead; Export pressed while it is open leaves it alone.
- **Red** (fix taken out): 3 failed, 8 passed, one failure per finding. "File > Export after it…" passes both ways: it guards the new frame state.
- **Green:** those 11 of 11; `browser/`, `add/`, `app-frame/` and `App.test.tsx` 751 of 751; tsc (`tsconfig.json`), eslint and prettier on the changed files clean.
- Another worktree holds the original branch, so this is a new branch: fast-forward `HOST-WIRE` to it.

## Tests changed
- `export-selection.test.tsx` "in the main window…" renders the whole frame, not the Browse screen alone, as the frame owns the sheet. Same checks.
- `add.test.tsx` "warns about duplicates with Show Duplicates": expects the quoted search. The old text was the bug.
- `media_permission.rs` `audio_only_from_the_main_window` is now `audio_only_from_the_windows_with_a_recorder`: it said Browse is refused, now main, Add and Browse are allowed. Video and six other windows are still checked as refused.
- New: `add/host-wire.test.tsx` (5), `browser/export-selection.test.tsx` (2), one in `notetypes.test.tsx`, one in `sqlwriter_tests.rs`, two in `media_permission.rs`.

## Not run
- The real app: recording with a microphone in Add and Browse on Linux, and an open Browse window taking a search from Add (tested in jsdom only; it listens for both `storage` and focus).
- Playwright. The nine `notetypes*` gallery pictures probably need new versions, as the Size control is gone.
- `tools/gates/run.sh`, and the full app and jade-core suites.

## Known limits
- A History entry keeps the text the note was added with; Anki reads it again each time. A deleted note's entry opens the sheet's "couldn't load" message.
- A new search from Add runs like a typed one: the selection goes. A Browse dialog left open stays; if its selection is gone it says so when confirmed.
- Import pressed during any export still replaces the Export sheet, as before this step: the job goes on unseen.
- `helper/ASK-BEFORE-LOSING` asks about Add's own note, not about unsaved text in the Edit sheet opened from History. Its edits to `AddWindow.tsx` touch the same few lines of `onKeyDown`: keep both early returns.
- Editing `add_duplicates_search.json` alone doesn't select the app test in the gate.
- Row 51 also names a TTS voice list, four imported preferences and LaTeX: not in this step.
