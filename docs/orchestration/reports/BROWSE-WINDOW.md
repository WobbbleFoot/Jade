# BROWSE-WINDOW report (platform)

Owner answers applied: A-Q24, A-Q18 (no new accelerator; Mod+B kept), A-P16.01 (nothing outward-facing).

## Summary
- Base: `agent/platform/PLATFORM-WIRE-2` + merge of `agent/ui-authoring/P11.09` (clean, no conflicts).
- The `Browse` WindowKind, singleton open-or-focus (`windows_open`), `?window=browse` page and
  least-privilege `secondary.json` capability already existed, so no new kind was needed.
  One detached Browse window at most is guaranteed by the single label `browse`.
- `openBrowse` is now "Browse in New Window" (actions.json) and is the ONLY entry in the Window menu
  (native Mac/Linux in `shell/menu.rs`, Windows ••• menu in `app-frame/windows-menu.ts`).
  Open Main / Note Types / Statistics moved to the Go menu so each action is still placed once.
- OpChanges events are emitted app-wide (specta `emit`), so the main and detached windows both
  refresh; no extra code.
- Tests: new `window_menu_lists_only_the_detached_browse_window` (menu.rs), new
  `detached_browse_window_is_a_least_privilege_singleton` (windows.rs); existing capability/placement
  tests and `frame-logic.test.ts` still lock the layout. Needs a display: actually opening/focusing
  the second window and seeing both refresh (not run headless).
- Gate: see bottom.

## Follow-ups / requests
- Browse in the MAIN window by default (A-Q24): `openBrowse` formerly opened a window and still does.
  The main-window route is the frontend's; the Browser/AppFrame owner should add a distinct way to
  go to Browse in main (sidebar already does). Mod+B still opens the detached window until then.
  Suggest ui-authoring re-bind Mod+B to in-main Browse and give the detached window a new action
  (needs a new `MenuAction` variant, so CCR below).
- Browser-side "Open in New Window" button: NOT added (needs i18n strings and a toolbar slot, owned by
  ui-authoring). Wire it to `commands.windowsOpen("browse")` (or `openWindow("browse")` from
  `platform/windows.ts`).
- No CCRs for lib.rs / commands/mod.rs / bindings.ts were required (no new command or MenuAction).
  Optional CCR: add `MenuAction::OpenBrowseWindow` (bindings.ts regen) if the owner wants the split above.

## Gate results (honest)
- `tools/gates/run.sh --level quick --paths "app/src-tauri app/src docs/orchestration"`: G0 PASS (app:
  eslint, tsc, prettier; prettier fixed windows-menu.ts), G1 PASS (vitest 470), G8 PASS. NOTE: for these
  paths the script ran only the `app` (TS) part of G0, no cargo fmt/clippy/nextest.
- `cargo fmt --all --check`: clean.
- `cargo clippy -p athena-app --all-targets -D warnings` and `cargo nextest run -p athena-app`: NOT RUN
  to completion. The /home disk is 100% full (603 MB free; ENOSPC "No space left on device" writing
  target/ incremental files). The two new Rust tests and the menu layout change are therefore UNVERIFIED
  by the compiler. Master: free disk (stale worktree target/ dirs) and run
  `cargo clippy -p athena-app --all-targets -- -D warnings && cargo nextest run -p athena-app shell::`.

## Revision 1 (CCR-28 approved)
- Verified the previous commit: `cargo clippy -p athena-app --all-targets -- -D warnings` clean.
- `MenuAction::OpenBrowseWindow` added (events.rs). `openBrowse` ("Browse", Mod+B, unchanged accelerator)
  is now an in-main navigation: no longer a window action in `window_for_action`; the frame registers
  `openBrowse` -> `go("browse")` (AppFrame.tsx). `openBrowseWindow` ("Browse in New Window", no
  accelerator, A-Q18) opens/focuses the detached window (`WINDOW_ACTIONS`, `window_for_action`).
- Menus: Window menu = only `openBrowseWindow` (native + Windows ••• menu); `openBrowse` placed once in Go.
- Tests: menu.rs window-menu + route tests updated; windows.rs asserts OpenBrowse -> None and
  OpenBrowseWindow -> Browse; new AppFrame test "opens Browse inside the main window".

### CCR block (for master, bindings.ts regeneration)
`app/src-tauri/src/events.rs` `MenuAction`: add variant `OpenBrowseWindow` directly after `OpenBrowse`.
Regenerated `bindings.ts` `MenuAction` union must gain `"openBrowseWindow"` after `"openBrowse"`.
I did not edit bindings.ts, so `tsc`/vitest on app/src fail until it is regenerated (actions typed as MenuAction).
