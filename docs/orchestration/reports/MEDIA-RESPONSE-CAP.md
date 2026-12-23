# MEDIA-RESPONSE-CAP: report (platform, 2026-12-23)

Branch `agent/platform/MEDIA-RESPONSE-CAP`, base `lane/base-core`.

## 1. jade-media (`protocols/media.rs`, `protocols/mod.rs`)
- One answer carries at most **100 MiB**. A larger file, or a longer range, gets a 206 with a true `Content-Range`, also without a Range header. 100 MiB is the largest file Anki syncs (`MAX_INDIVIDUAL_MEDIA_FILE_SIZE`, `rslib/src/sync/media/mod.rs:27`), so every picture, font or script of a deck that syncs still comes whole.
- Two requests are answered at a time; the others wait without a thread or a buffer.
- **The cap and the two slots were not enough.** In a real WebKitGTK, 80 requests for a 1 GiB file still took the app past 5 GB, until my watchdog stopped it. WebKitGTK reads answers in small pieces on the main loop (about 120 MiB/s here), and its web process takes them more slowly still (about 65 MiB/s), so they queue inside our process. Two additions:
  - a slot comes back only when WebKitGTK has read the answer (a low-priority idle source; on Windows and macOS, a task on the main thread);
  - `Pace`: 200 MiB go out freely, then 32 MiB a second.
- Peak app memory for that card, same test: over 5 GB (stopped), 1.6 GB with the first addition, **685 MB** with both, back to 178 MB between answers.

How each engine asks for media:
| Engine | Behaviour | Source |
|---|---|---|
| WebKitGTK 2.54 | First request without Range, then `bytes=N-`. Takes the first answer's length for the whole file | measured |
| WebView2 | Expected to use `bytes=N-` and ask again after a short 206 | from memory and wry's example, not run |
| WKWebView | Expected to use bounded ranges | from memory, not run |

**Known limit, Linux:** a sound or video over 100 MiB ends at the 100 MiB mark (a 70 s test file ended at 68 s), and an MP4 with its index at the end probably won't play. These worked before. AnkiWeb can't sync such files, but a local package can hold them.

## 2. Single instance on macOS (`lib.rs`)
The plugin is not registered there. Read, not run: files and `jade://` links opened while the app runs arrive as `RunEvent::Opened`, which calls `open::deliver`; that shows main, also when it is hidden, and sends the link. Starting the binary by hand from a terminal makes a second process, which the profile lock keeps out of the data.

## 3. Private folders (`profile/store.rs`)
The app-data root, `profiles/` and each profile are created 0700. At start, existing ones lose group and other access if they belong to this user. The user id is read from a short-lived file in the root, because std has no call for it and a new dependency was not allowed; the file is written only when a folder needs tightening. Failures are logged and never stop the start. Linked profile folders are not followed. The "belongs to someone else" branch has no test (it needs a second user).

## Tests
- Red first, then green: `a_huge_file_is_answered_in_bounded_parts` (sparse 1 GiB; was 1073741824 bytes), `new_folders_are_private`, `existing_folders_are_tightened_at_start` (both were 0755), `single_instance_is_not_registered_on_macos` (a source check).
- `a_card_asking_again_and_again_...` (real webview): red without the two additions, now green.
- Never seen red: `the_biggest_file_anki_syncs_comes_whole` (guards what already worked), `only_a_few_files_are_read_at_once`, `a_flood_of_large_answers_is_slowed_down`, `a_card_plays_and_seeks_large_sounds`.
- Existing tests changed: none. The proof's helpers `Built::new` and `observe` were refactored; its two tests and their assertions are the same.
- Results: `cargo nextest run -p jade-app` 394 passed, 10 skipped; `card_media_proof` 4 of 4 in WebKitGTK on a headless mutter; clippy `-D warnings` and `cargo fmt` clean.
- Not run: anything on Windows or macOS (not compiled there either), a video file, tsc/eslint/prettier (no app file touched).

## Requests and follow-ups
- `Cargo.toml` (not mine to edit): move `tauri-plugin-single-instance` to a non-macOS target table; it is still compiled there, unused.
- ADR-0006 in `docs/ARCHITECTURE.md`: add the 100 MiB cap, the two slots and the pace.
- The migration (`profile/migrate.rs`, not wired in yet) creates its staging folder with the default mode until the next `ProfileStore::new` tightens it.
- Owner decision: is the Linux limit over 100 MiB acceptable?
- Surprise: running `pnpm exec` inside a Rust lane made pnpm reinstall `node_modules`, downloading packages from the npm registry into `.pnpm-store` in my worktree. I deleted that store; the lockfile is unchanged.
