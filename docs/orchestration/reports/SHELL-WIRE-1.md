# Report SHELL-WIRE-1 — Shell wiring and small platform fixes
**Agent:** platform · **Branch:** agent/platform/SHELL-WIRE-1 · **Base:** main@7718808
**Status:** DONE (quick gate per the master's instruction; merge level left to the master)

## Summary
- Microphone (P12.06): `Info.plist` (`NSMicrophoneUsageDescription`) and `Entitlements.plist` (`com.apple.security.device.audio-input`, wired through `tauri.macos.conf.json`); `shell/media_permission.rs` installs a WebKitGTK `permission-request` handler on the `main` webview only, granting audio-only capture (never video, never other windows, other request types stay denied).
- ProfileSwitchedEvent: the typed event (`profile_switched`) was already in `events.rs` and `bindings.ts`, and `profiles_open` already emitted it on a real change. Added `commands::profiles::announce_switched(app, profile)` (shared emit helper) and a restore path: after a restore from the Backups tab the UI emits `profile_switched` so every window drops its caches (`announceRestore`). No new event, so no new bindings.
- Mounts in the main window (`app/src/app-frame/FrameMounts.tsx`, wired in `AppFrame.tsx`): `<OnboardingHost/>`, `<PluginRuntime/>`, a Profiles/Backups sheet opened by the `switchProfile` (Profiles tab) and `createBackup` (Backups tab) menu actions, and the state-aware `SyncButton` in the toolbar with its action, sign-in sheet and full-sync dialog. New `mounts` prop; default is all-real unless `screens` is injected (existing frame tests unchanged and untouched).
- Plugins tab in Settings (`SettingsWindow.tsx`, `strings.ts`; `pluginsApi` prop for tests).
- FLAKY-PLUGINS: the "starts a sandbox only for running plugins" test awaits the runtime's own `list` promise inside `act`, then asserts synchronously (no timeout race, no sleeps; same assertions).
- Done when: mic files + handler + unit tests ✔ (`media_permission` tests); event helper + restore announce ✔ (`a restore announces a profile switch`); each mount ✔ (`frameMounts.test.tsx`, 7 tests); Plugins tab ✔ (`settings.test.tsx`); flaky test ✔.
- Quick gate (final, at HEAD): `G0 PASS — rust app (219s)` · `G1 PASS — rust 1150 vitest 1275 (237s)` · `G8 PASS — brand clean · Rust licences ok` · `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`.
- Merge-level partial runs before the master said to stop (stale or under heavy load, not authoritative): G4 PASS, G5 PASS (`bindings api unchanged opchanges 5`) after making `announce_switched` `pub(crate)`; G1 vitest had one load-only timing failure each run (filtered.test, Reviewer 50 ms budget), both pass alone; G6 axe/visual found one real regression of mine (welcome dialog covering the gallery `frame` and mock e2e pages), fixed (`tauri={false}` or mock backend mounts no welcome flow); the frame axe/visual and app-info e2e then passed. G6 was not run to completion, G7 not run. Pre-existing and unrelated: `command-palette.spec.ts` strict-mode double h1 on Statistics. Needs master's merge run.
- Env trap: with sccache the gate failed ("path must be shorter than SUN_LEN"); I used `RUSTC_WRAPPER=` and an absolute `TMPDIR` (a relative TMPDIR breaks tempdir-based core tests).

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `shell::media_permission::tests::audio_only_from_the_main_window` | audio only, main only, never video | P12.06 |
| `shell::media_permission::tests::macos_declares_the_microphone` | plist, entitlement and config stay in place | P12.06 |
| `app-frame/frameMounts.test.tsx` (7) | welcome flow on first launch / not when done; plugin runtime lists; switchProfile/createBackup open the right tab; restore emits `profile_switched`; sync button shows Shift accelerator, runs from click and action, asks sign-in when signed out | A-Q18 |
| `settings.test.tsx` (+1, one updated) | Plugins tab renders; tab list now eight | — |
| `plugins.test.tsx` (changed) | deterministic mount await | FLAKY-PLUGINS |

## Decisions & assumptions
Owner answers applied: A-Q18 (Sync keeps the menu accelerator Mod+Shift+Y; the dispatch said ⌘Y/Ctrl+Y, but Ctrl+Y is Redo on Windows/Linux in the menu table, so a window-local Ctrl+Y would reuse a menu accelerator; the tooltip and action use the `sync` entry from `actions.json`), A-Q24 (Stats/Browse untouched, still in the main window; the Profiles/Backups surface is a sheet in the main window, not a new window), A-P16.01 (no account is required: signed-out sync shows "Sign in to sync", nothing blocks; no telemetry added).
Skills loaded: tauri-capabilities, tauri-frontend-events
1. Profiles/Backups is a Sheet over the main window rather than a new `WindowKind`: a new kind changes `bindings.ts`, which I may not edit, and A-Q24 favours one window.
2. `SyncButton`'s own default shortcut prop is "Mod+Y" (sync feature code); the frame always passes the action's accelerator. Suggest the sync owner change the default.
3. `PluginRuntime`/`PluginsSettings` call plugin commands by name; they are still not in `commands::all()`/bindings (see Requests). The runtime treats the error as "no plugins", so the main window is safe meanwhile.
4. Linux handler untested against a real microphone in this sandbox (headless); logic is unit-tested, installation compiles and is a no-op if the window is missing.

## Requests to master
- Dependencies: `webkit2gtk` 2.0 (features `v2_8`), target linux only, LGPL-2.1+ (already in the lockfile via wry); direct dependency needed to name `UserMediaPermissionRequest`. Edited `app/src-tauri/Cargo.toml` and one line in `Cargo.lock` under the dispatch grant for `app/src-tauri`; revert and re-apply yourself if you prefer.
- CCRs: none for ProfileSwitchedEvent (already registered, CCR-15). For core P08.05: `import_colpkg` should call `commands::profiles::announce_switched(&app, profile)` after it reopens the collection (needs an `AppHandle` parameter, hidden from bindings). Until then the UI emits it after a restore.
- Register `plugin_commands` in `commands::all()` and regenerate bindings (still pending from P14.01b).
- Follow-up: a `docs/` mention of the entitlements for P16.03 (signing reads `Entitlements.plist`).

## Risks noticed
- The merge gate takes about an hour on the loaded host (G0 rust alone 2063 s).
- AppFrame navigation test remains timing-sensitive under load (known).
- The macOS entitlement only matters once the app is signed with the hardened runtime (P16.03).
