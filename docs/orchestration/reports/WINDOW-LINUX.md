# Report WINDOW-LINUX — a window opened again keeps its menu, its shortcuts and its size
**Agent:** platform · **Branch:** agent/platform/WINDOW-LINUX · **Base:** helper/OPTIONS-WINDOW-b@eb335ea9 + agent/platform/REAL-APP-WALK-a@b7961f61 (main c7b81ebb is in it)
**Status:** DONE. Full run: GitHub.

## Summary
- **Menu:** on Linux every new window gets the app's menu set a second time (`shell/windows.rs`, `attach_menu`). That drops the stale entry the menu library kept for a closed window at the same address. Nothing happens at close, so a refused close loses nothing.
- **Size:** on Linux the window-state plugin no longer keeps sizes. `shell/window_size.rs` saves and restores GTK's own size, which round-trips. The plugin still keeps position, maximized and full screen. macOS and Windows are unchanged.
- Sizes saved so far have grown, so they are not read: each window opens once at its default size (approved).

## Tests
Lint and tests are from the corrected Rust lane (after 11:00 ET). `cargo clippy -p jade-app --all-targets -D warnings` clean; `shell::` tests 153 passed. The tests below ran in real windows on the private desktop, once with the fixes and once with both taken out.

| Test (`shell/window_proof.rs`, ignored by default) | Without | With |
|---|---|---|
| a window at a closed one's address has its menu and Ctrl+K | FAILED: opening 2, address used before, 0 menu bars | ok: opening 2 had a closed window's address |
| a window opens again at the size the user gave it (default, then a resize, three openings) | FAILED: 812x769, not 760x680 | ok |
| a window kept open after a refused close keeps its menu and Ctrl+K | ok | ok (guards against detaching at close) |

`shell/window_size.rs` has 4 unit tests: limits, minimum per window, file round trip, missing or broken file.

## Walk
Build of this branch before OPTIONS-WINDOW b's newer commits (3a68e822 is not merged here).

- Full walk: 46 checks, 22 green, 23 KNOWN, 1 failed. The failure was the walk's own: WebKit prints scheduling warnings when it runs under `nice`, and the quit check took them for the app's. Fixed; scenario 1-2-6 was run again alone and has no failure.
- New and green: 12 openings with the same size, Ctrl+K and Ctrl+W each time; a size set with the window manager's resize kept over three openings; Add kept open twice at "Discard your changes?" with Ctrl+K working; the main window unchanged after three restarts.
- **Marks that went:** WINDOW-LINUX (menu), WINDOW-LINUX (growth, two checks), the card's picture and sound. With them the unused `sometimes` option.
- **Marks that must stay on this build** (still red): rows 2, 3, 4, 5 (twice), 8, 9, 10, 22, 25, 26, 27, S1 (10 checks), S3. Their fixes are not in this branch.

**One undo took more than 15 s (not explained).** In one of three runs of scenario 1-2-6, Ctrl+Z right after a grade reached the page, but the review was still in the collection 15 s later; the next check found it undone. The five failures of that run follow from it. Then 30 grade-and-undo pairs in a row took 37 to 368 ms, and the scenario passed. The machine was busy with builds, so it may be load; the reviewer's undo waits for pending answers and then for the collection, and I did not find which one was slow.

## Decisions & assumptions
Owner answers applied: A-MENUBAR-NATIVE (the bar stays the native GTK one).
Skills loaded: none in this dispatch (tdd, tauri-debugging and verification-before-completion were loaded earlier in the same session).
1. New direct dependency `gtk` 0.18 (MIT), Linux only; the same 0.18.2 tauri already builds.
2. When a window does get a closed one's address, GTK prints one `gtk_accel_group_detach` warning on stderr. Harmless: the closed window's shortcuts are already gone.
3. Sizes live in `window-sizes.json` next to the plugin's file, and like it are written when the app exits.
4. The real-window test may run on X11 in CI (`xvfb-run`); I ran it on Wayland only.

## Requests to master
- CI: add `window_proof` to the filter of the Linux step that runs `webrtc_proof|card_media_proof` (ci.yml:253).

## Risks noticed
- Which size a tiled window reports is up to the window manager; it is saved like any other size, as before.
