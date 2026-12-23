# Report WINDOW-LINUX — a window opened again keeps its menu, its shortcuts and its size
**Agent:** platform · **Branch:** agent/platform/WINDOW-LINUX · **Base:** helper/OPTIONS-WINDOW-b@eb335ea9 + agent/platform/REAL-APP-WALK-a@b7961f61 (main c7b81ebb is in it)
**Status:** RESULTS_STATUS

## Summary
- **Menu:** on Linux every new window gets the app's menu set a second time (`shell/windows.rs`, `attach_menu`). That drops the stale entry the menu library kept for a closed window at the same address. Nothing happens at close, so a refused close loses nothing.
- **Size:** on Linux the window-state plugin no longer keeps sizes. `shell/window_size.rs` saves and restores GTK's own size, which round-trips. The plugin still keeps position, maximized and full screen. macOS and Windows are unchanged.
- Sizes saved so far have grown, so they are not read: each window opens once at its default size (approved).

## Tests
RESULTS_TESTS

## Walk
RESULTS_WALK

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
