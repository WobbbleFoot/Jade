# Report DEEPLINK-RUST: opened and dropped files are never lost in the shell
**Agent:** platform · **Branch:** agent/platform/DEEPLINK-RUST · **Base:** lane/base-core

## Plan (checked against the code and Anki)
1. Main closing (`WindowEvent::Destroyed`) sets `PendingLinks.ready` back to false, so links wait for the next main page. Tauri runs this on the event loop, where a new main is also built.
2. A dropped file of another type is passed on as an import link; the sheet already says "isn't a file type that can be imported". One per drop, after the importable files. Folders stay ignored.
3. `IMPORT_EXTENSIONS` becomes the picker's list (`features/import/logic.ts`), and a test holds the two together. The OS associations stay `.apkg` and `.colpkg`.
4. Security: read what is accepted, add tests, change nothing unless a gap shows.
5. Anki (`qt/aqt/main.py:108-138`): a drop takes existing files of any type, not folders, skips `.colpkg`, and imports the first only. Jade keeps `.colpkg` (Replace confirmation) and takes files in turn (DEEPLINK-WIRE).

## What changed
- `shell/open.rs`: the above. New `on_window_event` holds the drop code that was in `lib.rs` plus the reset; `deliver` is generic over the runtime so the mock runtime can test it.
- `shell/windows.rs`: only its test helpers became `pub(crate)`. No product change on the UI side, no new text, dependency or IPC change (`public-api.txt` is the same).

## Fix round 1 (branch agent/platform/DEEPLINK-RUST-FIX1, on top of 50ded5dc)
- Finding (photo dropped on a note field in Add brings main forward with the wrong message): right. The native handler always returns true (tauri-runtime-wry 2.12.5), so the field never sees the drop. Add, Browse and Card Info hold note editors.
- Fix: only a drop on **main** reports an unsupported file; every other window passes on importable files only. `on_window_event` filters, `links_from_drop` is unchanged.
- "Main closing" (missing part 1): right, not fixed because it isn't small. A held close can still be cancelled, so a link kept back would need a new hand-over with the page.
- New test `only_main_reports_an_unsupported_drop` (Add, Browse, Card Info, then main). Red before the fix: 13 run, 12 passed, 1 failed (Add sent the photo). Green: whole `jade-app` package 394 run, 394 passed, 8 skipped. Clippy then asked for two test asserts without `clone()`; after that clippy (`-D warnings`, all targets) and `cargo fmt` pass, and `shell::open` 13 of 13.
- No existing test changed. No file under `app/src` changed, so vitest, tsc and eslint were not run again.

## Security: what is accepted today (no gap found, no change)
- From outside only `jade://study/<deck>` passes. `jade://import?file=…` is made only by the shell, from a file the OS or a drop handed over.
- Tested with an existing file: the shell's own link, `JADE://`, `jade:`, `jade:///`, `study/../import?…` and `study/x&import?…` are all refused.
- An import link only opens the sheet, with the file's name. For text files the sheet reads the file at once to show its columns; importing still needs the Import button (tested).

## Tests
- Red (window code moved, behaviour unchanged): 12 run, 8 passed, 4 failed: the picker's list, the text file, the unsupported file, main closed ("nobody listens yet": 3 sent, 2 expected).
- Green: the whole `jade-app` package, 393 run, 393 passed, 8 skipped (all 12 in `shell::open`).
- Across the seam with real core: `日本語 100% #1 & über+.csv` on disk → link → decoded path → `Collection::get_csv_metadata` reads its rows. `deeplinks.test.ts` decodes the same encoded name after a Windows path with backslashes.
- Vitest: `deep-links.test.tsx` and `deeplinks.test.ts`, 43 of 43. The first run had 1 failure, "Custom Study closed by leaving its deck" (dialog not found in time); the same files passed on the rerun, so it looks like a slow machine, not proven. The 4 new UI tests were green from the start: the UI already handled this.
- tsc, eslint and prettier (touched files): pass. clippy (`-D warnings`, all targets) and `cargo fmt`: pass. Clippy first asked for a change in two test asserts; the 12 `shell::open` tests passed again after it.

## Existing tests changed
- `package_files_become_import_links`: its "not importable" example was `notes.txt`, now `photo.png`.
- `drops_ignore_folders_and_other_files` → `drops_ignore_folders`: other files are no longer ignored (new test `a_drop_reports_one_unsupported_file`); a plain folder was added and the exact link is compared.
- `os_registers_exactly_our_scheme`: compared the associations with `IMPORT_EXTENSIONS`; now with exactly `apkg`, `colpkg`, each of which must be in that list.

## Not run
- The real app: no real drop, double-click, "Open With" or window close on any OS. The mock runtime does not send `Destroyed` itself; the test calls the hook, and a source check pins the hook in `lib.rs`.
- Playwright, the full suites, the gate (the master's).

## Known limits
- Media dropped on a note field still does nothing in Add, Browse and Card Info. In the Edit sheet inside main (Study) it says "isn't a file type that can be imported". Audit #20 must take the drop before this hook.
- An unsupported file dropped on any window but main is silent, as before this step.
- An unsupported file given on the command line or by "Open With" on Linux and Windows is still silent; the step names drops only. macOS says so.
- A link that reaches main's page while that page is closing (the close-sync overlay, sync on), or waits there behind a dialog, is lost with the page.

## Found, not fixed
- A relative path (`jade deck.csv` in a terminal) and a `file://` argument are ignored by `links_from_args`.
