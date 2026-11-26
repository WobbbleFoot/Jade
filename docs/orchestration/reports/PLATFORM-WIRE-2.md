# PLATFORM-WIRE-2

Owner answers applied: A-Q18, A-P16.01, A-Q24 (read; no conflicts).

## Summary
1. F11 Full Screen on Windows/Linux via a new shell-handled `ShellItem::Fullscreen` (no new MenuAction, no contract/bindings change). macOS keeps the predefined role. Titles entry added to app/src/platform/actions.json (shell.fullscreen). Test: layout per OS + accelerator. Needs a display: the actual toggle.
2. Capabilities: main gets explicit opener:allow-reveal-item-in-dir, dialog:allow-open, dialog:allow-save (the profiles/backups UI lives in main; there is no separate window kind). New capabilities/settings.json grants dialog:allow-open/save to the settings window only (Plugins tab). secondary.json unchanged (its least-privilege test still passes).
3. Deck export save dialog: @tauri-apps/plugin-dialog and tauri-plugin-dialog are already dependencies, and save permission is granted; the frontend can call `save()` (no change made, frontend not mine).
4. SKIPPED: `git grep restore_colpkg` finds nothing on this base; import_colpkg stays stub.

Tests: cargo test --lib 83 passed. Not run: full gate script.
