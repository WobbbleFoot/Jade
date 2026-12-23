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

**The undo that took more than 15 s** is explained in Revision 1.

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

## Revision 1 (review, and the slow undo)
Merged master/BATCH-249 (4c917602: OPTIONS-WINDOW b r1 and main).
1. **Full screen from the window manager.** `window_size.rs` reads GTK's own window state together with the size and stores nothing while it holds FULLSCREEN or MAXIMIZED.
2. **Position.** It moved from the plugin to `window_size.rs`: it is restored when any part of the window, at its real size, shows on a screen. Positions in the plugin's file are not read, so on X11 each window is placed anew once. The rule is unit-tested; on real X11 it is **not measured** (Wayland tells a window no position, and the private desktop has no X11).
3. **A saved size plus maximized.** Partly true. The user's size was lost there, but not to the default: tao learns of "maximized" too late, so a size on the way to maximized (1252x857) was stored. Item 1 fixes that. The default replacing it was **not reproduced**: with only that safeguard taken out, five maximized openings still kept the size. The safeguard (`worth_keeping`, 6 lines and a unit test) stays, because the order of a new window's first events is not guaranteed.

| Real window, on the private desktop | Without | With |
|---|---|---|
| reopened maximized four times, then unmaximized: the user's 800x710 | FAILED: 1252x857 | ok (3 runs, one without the safeguard) |
| full screen from outside the app, closed, reopened: 800x710 | FAILED: 1400x1000 | ok (2 runs) |

"Without" had the app's own state in place of GTK's and no safeguard. The three earlier real-window tests stay green. Clippy is clean, the `shell::` tests pass (156). Without a window manager (CI's `xvfb-run`) the two new tests print NOT MEASURED and pass.

**Walk on the combined build.** The full walk had 6 checks "looks fixed" and 1 real failure (below). After the marks went and the walk waited a second before closing Add, the scenarios with changes ran again: 23 checks, 21 green, 2 KNOWN, 0 failed.
- **Marks that went:** rows 4, 5 (twice), 10, 25, 26.
- **Still red, so they stay:** rows 2, 3, 8, 9, 22, 27, S1 (10 checks), S3. Rows 8 and 9 still fail because the screen part of OPTIONS-WINDOW is not in the batch.

**New finding: a close right after the first letter doesn't ask.** `platform/leave.ts` starts to hold the window's close only once something is typed, and that takes a lazy import and a call to the shell. Add, one letter, then Ctrl+W: closed without asking after 86, 91, 94 and 169 ms; asked after 114 and 166 ms and in all ten closes later than that. The full walk lost five letters this way on a busy machine. Suggested fix: import the window API when the page opens, so only the call to the shell is left; if that is still too slow, listen from the start on pages that can hold unsaved work.

**The slow undo.** Not the collection and not Study's own waits: the page stood still. The first sound a user plays makes WebKit scan all GStreamer plugins (264 here) on the page's main thread and write `~/.cache/gstreamer-1.0`. Every walk session has an empty cache, and the card after the first grade has the walk's first sound. Measured on this machine, disk cache warm: empty cache, page frozen 1934 and 1941 ms, undo after 1879 and 1974 ms, the plugin scanner running meanwhile; filled cache, no freeze, undo after 160 and 95 ms. In the slow run even the screenshot waited 7 s, just as the sound started. **The 15 s and more was not reproduced**; that a colder disk and a busy machine stretch the same scan that far is an inference.
The walk now fills the cache at the start of each session, and `page.json` lists every time the page stood still for more than a second.

**New finding: the undo message covers Show Answer.** After an undo in Study, "Undid Answer" lies over the middle of the Show Answer button for 4230, 4322 and 4329 ms (three rounds, 1200x800 window). A click there does nothing; the button's left and right parts and the Space key work. It is why the walk's grade and undo check takes about 6 s even when nothing freezes.
