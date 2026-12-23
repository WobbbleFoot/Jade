# MEDIA-RESPONSE-CAP: report (platform, 2026-12-23)

Branch `agent/platform/MEDIA-RESPONSE-CAP`; fix round on `agent/platform/MEDIA-RESPONSE-CAP-FIX`, on top of its head c013bed2 (the worktree guard refused detaching the first one).

## 1. jade-media (`protocols/media.rs`, `protocols/mod.rs`)
- One answer carries at most **100 MiB**. A larger file, or a longer range, gets a 206 with a true `Content-Range`, also without a Range header. 100 MiB is the largest file Anki syncs (`MAX_INDIVIDUAL_MEDIA_FILE_SIZE`, `rslib/src/sync/media/mod.rs:27`), so every picture, font or script of a deck that syncs still comes whole.
- Three lanes, chosen by the size of the answer before the file is read: up to 8 MiB (8 at a time), larger (2), and jumps in a large file, i.e. a range starting after 0 (2). Waiting takes no thread or buffer. What waits is bounded (256 MiB small, 1 GiB in each of the others); beyond that the answer is 503.
- **The cap and the two slots were not enough.** In a real WebKitGTK, 80 requests for a 1 GiB file still took the app past 5 GB, until my watchdog stopped it. WebKitGTK reads answers in small pieces on the main loop (about 120 MiB/s here), and its web process takes them more slowly still (about 65 MiB/s), so they queue inside our process. Two additions:
  - a slot comes back only when WebKitGTK has read the answer (a low-priority idle source; on Windows and macOS, a task on the main thread);
  - `Pace`: one count for all lanes, paid off at 32 MiB a second. Large answers pause above 200 MiB, jumps above 500, small ones above 600.
- Peak app memory for that card, same test: over 5 GB (stopped), 1.6 GB with the first addition, **671 MiB** now. A card flooding all three lanes: **969 MiB**.

### Fix round: both findings were right
| Finding | Before (real WebKitGTK) | Now |
|---|---|---|
| Huge files queue in front of everything | small picture not answered in 14 s | 1926 ms (63 to 2449 ms in four earlier variants) |
| Jumps in a 92 MB sound use up the allowance | slowest of ten: 2426 ms | 759 ms |
- A card can still leave up to about half a minute of queue in the lanes for large answers and about 8 s for small ones; the engines don't tell us that a page is gone.
- Cost: a full lane refuses, so a card with more than about 1.2 GB of large files, or 256 MiB of small ones asked for at once, shows some as broken.

How each engine asks for media:
| Engine | Behaviour | Source |
|---|---|---|
| WebKitGTK 2.54 | First request without Range, then `bytes=N-`. Takes the first answer's length for the whole file | measured |
| WebView2 | Expected to use `bytes=N-` and ask again after a short 206 | from memory and wry's example, not run |
| WKWebView | Expected to use bounded ranges | from memory, not run |

**Known limit, Linux (owner decision open, through the master):** a sound or video over 100 MiB ends at the 100 MiB mark (a 70 s test file ended at 68 s), and an MP4 with its index at the end probably won't play. These worked before. AnkiWeb can't sync such files, but a local package can hold them.

## 2. Single instance on macOS (`lib.rs`)
The plugin is not registered there. Read, not run: files and `jade://` links opened while the app runs arrive as `RunEvent::Opened`, which calls `open::deliver`; that shows main, also when it is hidden, and sends the link. Starting the binary by hand from a terminal makes a second process, which the profile lock keeps out of the data.

## 3. Private folders (`profile/store.rs`)
The app-data root, `profiles/` and each profile are created 0700. At start, existing ones lose group and other access if they belong to this user. The user id is read from a short-lived file in the root, because std has no call for it and a new dependency was not allowed; the file is written only when a folder needs tightening. Failures are logged and never stop the start. Linked profile folders are not followed. The "belongs to someone else" branch has no test (it needs a second user).

## Tests
- Red first, then green: `a_huge_file_is_answered_in_bounded_parts` (sparse 1 GiB; was 1073741824 bytes), `new_folders_are_private`, `existing_folders_are_tightened_at_start` (both were 0755), `single_instance_is_not_registered_on_macos` (a source check).
- Real webview: `a_card_asking_again_and_again_...` was red without the two additions. Fix round, red first: its small picture in `a_card_asking_again_and_again_...`, and `a_card_seeks_ten_times_...`. `a_card_flooding_every_lane_...`: with separate allowances its first form (jumps only, limit 1 GiB) failed at 1.18 GiB and the present one reached 1.40 GiB; its limit is 1.25 GiB.
- Fix round, not seen red (new functions): `a_request_is_measured_before_it_is_read`, `a_queue_of_huge_files_holds_up_nothing_else`, `jumping_about_in_a_large_sound_is_not_a_flood`.
- Changed from the first round: `a_flood_of_large_answers_...` passes the level as an argument (same assertions); the 80-request proof always runs its 15 s.
- Never seen red: `the_biggest_file_anki_syncs_comes_whole` (guards what already worked), `only_a_few_files_are_read_at_once`, `a_flood_of_large_answers_is_slowed_down`, `a_card_plays_and_seeks_large_sounds`.
- Existing tests changed: none. The proof's helpers `Built::new` and `observe` were refactored; its two tests and their assertions are the same.
- Results: `cargo nextest run -p jade-app` 397 passed, 12 skipped; `card_media_proof` 6 of 6 in WebKitGTK on a headless mutter; clippy `-D warnings` and `cargo fmt` clean.
- Not run: anything on Windows or macOS (not compiled there either), a video file, tsc/eslint/prettier (no app file touched).

## Requests and follow-ups
- `Cargo.toml` (not mine to edit): move `tauri-plugin-single-instance` to a non-macOS target table; it is still compiled there, unused.
- ADR-0006 in `docs/ARCHITECTURE.md` (not my path, not granted), after "path-traversal checked).": "One answer carries at most 100 MiB; a larger file gets a 206. Small answers, large ones and jumps in large files wait in separate bounded lanes, and one pace keeps what is sent below what the webview takes (`protocols/media.rs` `Lanes`, `Pace`)."
- WebView2 and WKWebView: how they ask for files over the cap stays unverified. The Windows CI job that already runs `card_media_proof` will measure WebView2 after the merge (look for `SUMMARY card with large sounds`); nothing covers macOS.
- The migration (`profile/migrate.rs`, not wired in yet) creates its staging folder with the default mode until the next `ProfileStore::new` tightens it.
