# Notes — platform

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- `app/src-tauri/src/shell/` (private `mod shell;` in lib.rs): `actions.rs` (catalogue + shortcut grammar), `menu.rs` (layout data, build, `route`, `handle_menu_event`), `windows.rs` (labels, specs, `open_or_focus`, chrome). `commands/windows.rs` is the IPC adapter and owns `WindowKind`.
- ONE action table: `app/src/platform/actions.json` (menus, windows, shell, actions). Rust `include_str!`s it; TS imports it with `satisfies Record<MenuAction, …>`. Adding a `MenuAction` variant = add a JSON entry + place it in `menu::layout` (tests enforce both).
- Shortcut grammar `Mod+Ctrl+Alt+Shift+<Key>`; `Mod`=⌘/Ctrl, `Ctrl`=⌃ (mac only), `shortcutOther` = non-mac override. Only shortcuts with ⌘/Ctrl/⌥ become native accelerators; bare keys are handled by the bus (skipped in editable targets).
- Window labels: main, add, browse, note-types, settings, card-info, deck-options, stats. Page = `index.html?window=<label>`. Capabilities: main → default.json, the rest → secondary.json (test-locked).
- Frontend: `app/src/platform/` — `commandBus`, `installCommandBus()` (called in main.tsx), `openWindow`, `currentWindowKind`, `actionShortcutLabel` for tooltips/palette.

- Profiles (P09.01): `app/src-tauri/src/profile/` — `store.rs` (pure fs: folders + profiles.json, name validation), `lock.rs` (std `File::try_lock` on `collection.lock`), `state.rs` (`AppState`, Arc-cloned, managed in setup; `run_blocking`, `with_col`). Feature commands take `state: State<'_, AppState>` (invisible to bindings) and call `with_col(&state, |col| ...)`. Close-on-quit is in `RunEvent::Exit`.
- Single-instance forwards argv[1..] as untyped `open_files` event; P09.06 should type it.

## Gotchas
- Never `pkill -f` with a pattern that also matches your own shell command line (exit 144, killed the edit).
- Tauri events: a JS `listen()` with the default `Any` target receives events `emit_to`'d to OTHER windows. Always listen on `getCurrentWebviewWindow()` for per-window events (menu_action does).
- macOS menu accelerators are global and win over webview keydown: window-local shortcuts must not reuse them.
- GTK has no Quit/Close Window predefined items → `ShellItem` (`shell.quit`, `shell.closeWindow`) handled in Rust.
- macOS `transparent` needs Tauri feature `macos-private-api` (requested in P09.05, not yet granted) — sidebar vibrancy is configured but invisible until then.
- `git reset --soft main` while squashing: main may have moved — only commit your own paths, then `git checkout --` the rest.
- First `cargo build -p jade-app` takes ~7 min; run long builds in the background.

## Ideas for later steps
- P09.06 drag & drop / deep links: route through the bus too (e.g. an `import` action with payload) or a separate event.
- Windows ••• menu needs the layout in TS: export `menu::layout` as JSON or move the layout into actions.json.
- Menu item enable/disable + Undo/Redo labels (`collection_undo_status`) need a `menu_set_state` command (CCR).

## Identity & legal (P16.01)
- Icon master `packaging/icon/jade-icon.svg` → `packaging/icon/render.sh` (rsvg-convert + `pnpm -C app exec tauri icon`). Needs `pnpm -C app install --frozen-lockfile` first.
- Notices: `packaging/legal/generate_notices.py` (cargo metadata + pnpm licenses) → `THIRD_PARTY_NOTICES.md`; `--check` for staleness. Regenerate after any dep change.
- `shell/legal.rs` = About content (licence, SOURCE_URL, credits, compat note); has a dead_code allow until `app_legal` command is registered (requested).
- Owner pending: trademark check for "Jade", public source URL, copyright holder.
- Gates: `--paths` takes ONE quoted space-separated string.

## Command layer (P09.02)
- Pattern: reads `with_col(&state, |col| …)`; mutations `profile::mutate(&window, &state, |col| …)` (emits op_changes, skips empty). Doc in `profile/ops.rs`.
- Query keys `[namespace, endpoint, ...args]`; `app/src/ipc/invalidation.ts` maps OpChanges → prefixes. queries.ts/useMutationOp wait on @tanstack/react-query (requested).
- New command ⇒ also add a handler in `app/src/ipc/mock/base.ts` or tsc fails. Run prettier on new TS.
- P09.02b: hooks in `app/src/ipc/queries.ts` (READ_QUERIES table + named `use*` hooks, `useMutationOp`, `IpcQueryProvider` in main.tsx). New read command ⇒ add to READ_QUERIES + named hook (test enforces). ESLint is strict: no `!`, braces on void arrows. TODO P09.07: invalidate ["study"] on day rollover; clear client on profile switch.

## Jobs (P09.03)
- `profile/jobs.rs`: JobRegistry (managed), with_col_job / mutate_job / run_job; caller-chosen job_id; progress throttled 100 ms (final always). Owners wire job commands.
- Disk can fill up (ENOSPC): build with CARGO_INCREMENTAL=0; only ever clean your own target/.

## Opens / deep links (P09.06)
- `shell/open.rs`: all OS opens/drops/links → validated `deep_link` to main; internal `jade://import?file=`, external only `jade://study/<deck>`. Queue drained by `app_take_deep_links`. TS: `platform/deeplinks.ts` (installDeepLinks).
- OS registration of jade:// waits on tauri-plugin-deep-link (requested).
## Periodic (P09.07)
- `profile/periodic.rs`: Periodic::tick (rollover via core timing, maybe_backup every 5 min; NotImplemented ignored), thread spawned in lib.rs. Hook background-sync idle there (P13.x).
- TS: queries.ts listens to dayRolledOver (applyDayRollover) and exports useOpenProfile (clears cache).
- P09.06 r1: deep-link plugin only registers the scheme (no on_open_url: argv/Opened already handled). ProfileSwitchedEvent emitted by profiles_open on real change; provider clears cache.
- Tauri event mocks in Vitest: mockWindows + mockIPC(..., {shouldMockEvents:true}); unmount before clearMocks or unlisten throws.
- AppFrame navigation test is flaky under load (3 timeouts so far): rerun once, report it.
## Fork-ready build (P16.08)
- Secret-dependent release features live ONLY in tools/release-config.mjs (overlay via tools/build-release.sh). P16.03/P16.04: add vars there, keep tauri.conf secret-free; extend release-config.test.mjs (`node --test`).
- Doctor: tools/doctor.sh / doctor.ps1 (`just doctor`); keep version pins in sync with docs/BUILDING.md.
- Sync server image: packaging/sync-server/Dockerfile (context = repo root).
- Bash commands mentioning `.github` paths get blocked by the worktree guard: keep them out of gate --paths.

## Packaging (P16.02)
- Smoke tests: packaging/smoke/{repo_checks.py,linux.sh,macos.sh,windows.ps1}; fork-build runs them. linux.sh verified on real deb/rpm.
- export_bindings needs `--features dev-tools` (kept out of installers).
- Local bundling: /tmp tmpfs is near quota → TMPDIR=$PWD/target/tmp. Release build ~15–25 min.
- Every report needs "Owner answers applied: A-…" (docs/ANSWERS_FOR_OPEN_QUESTIONS.md, ranks above the plan).
## LINUX-MIME
- Linux-only bundle settings live in `app/src-tauri/tauri.linux.conf.json` (merged over `tauri.conf.json`). File types: `packaging/linux/jade-flashcards.xml`.
- Package check without building the app: copy `/usr/bin/true` to `<target>/release/jade-app`, run `tauri bundle --no-binary-patching --bundles deb,rpm`, then `packaging/smoke/linux.sh <target>/release/bundle`. The AppImage works too when `~/.cache/tauri` has the tools.
- Ask `gio` or `xdg-mime` with `XDG_CURRENT_DESKTOP=GNOME`: in generic mode `xdg-mime` uses `file` and never reads the definitions. `PKGSYSTEM_ENABLE_FSYNC=0` makes `update-mime-database` fast.
- `packaging/linux/jade.desktop.hbs` is Tauri's own menu entry plus `%U` in `Exec` (CLI 2.12.6 has none). Compare it with the default after a CLI update. Without `%U`, `gio open jade://…` starts the app with no arguments.

## PLATFORM-WIRE-1
- WindowKind::About added (9 kinds). Adding a WindowKind needs: commands/windows.rs ALL, shell/windows.rs label/spec, actions.json `windows`, secondary.json, bindings regen, TS LABELS.
- Menu-driven window opens go through the focused window's TS bus (WINDOW_ACTIONS), not Rust, whenever a window is focused.
- Main capability uses explicit dialog/opener permissions; never `*:default`.
- `profile/state.rs` + `periodic.rs` NotImplemented backup arms: remove once core P08.05 lands.
## Protocols (P09.04)
- `app/src-tauri/src/protocols/`: csp.rs = single source of URL forms + CSPs (app CSP test-locked to tauri.conf). media.rs/card.rs pure `serve(req, lookup)` → unit-testable without a runtime.
- TS URLs: `app/src/platform/protocols.ts` (cardFrameUrl, mediaBase). CardFrame.tsx (ui-study) must adopt them (requested).
- AppFrame navigation test can time out under gate load (flaky); rerun.
- Handoff rule (§2a): write docs/orchestration/handoffs/<STEP>.md + wip commit before slow gates; delete it in the final commit.

## Plugins (P14.01a)
- Plugin Rust lives in `protocols/plugin*.rs` (lib.rs is master-owned). `jade-plugin://localhost/<id>/<path>`; frame doc generated at `/<id>/__frame.html`; SDK at `/__sdk.js` (`plugin_sdk.js`, include_str!).
- TS in `app/src/plugins/`: `capabilities.ts` is the permission table (test-locked to the Rust `Permission` enum); `PluginSession` is the DOM-free broker; `PluginFrame` is the iframe wrapper.
- P14.01b done: `protocols/plugin_store.rs` (install/uninstall/state, pure), `plugin_commands.rs` (adapters, NOT registered until master adds them to `commands::all()` + bindings; TS `features/plugins/api.ts` calls them by name until then). zip 9.x: `ZipFile::name()` returns `Result`, use `by_index_raw` for metadata, `add_symlink` to build test zips.
- Approval state is per profile (`<profile dir>/plugins.json`, via `AppState::current_dir`); files are global. A plugin runs only if enabled + approvals cover every declared permission + install stamp (`.install`) matches.
- TS: `plugins/handlers.ts` (real MethodHandlers over `commands`), `plugins/host.ts` (registry + hook functions for UI owners), `features/plugins/` (PluginsSettings tab, PermissionPrompt, PluginRuntime). `PluginRuntime` must be mounted once in the main window (requested).
- Lint traps (react-hooks plugin): no setState call directly in effect bodies (use `.then` callbacks), no ref reads/writes or state mutation during render.
- Big-noise zip tests: build with Stored (Deflate of 22 MiB in debug takes a minute on a loaded box).
- `pnpm install --offline --frozen-lockfile` in app/ works in a fresh worktree. tsconfig has noPropertyAccessFromIndexSignature: use typed raw interfaces. Heredocs in bash trip the worktree sandbox check; use Write.
## SHELL-WIRE-1
- Frame hosts (onboarding, plugin runtime, Profiles/Backups sheet, sync button) via `app/src/app-frame/FrameMounts.tsx`; `AppFrame` `mounts` prop defaults to all-real unless `screens` is passed (tests stay IPC-free). Profiles/Backups is a Sheet, not a window kind (a new kind would change bindings).
- Sync uses the `sync` action's accelerator (Mod+Shift+Y); Mod+Y is Redo on Win/Linux (A-Q18). Never pass "Mod+Y" to SyncButton.
- Mic: `shell/media_permission.rs` (Linux WebKitGTK handler, audio only, main window only; needs direct `webkit2gtk` dep, v2_8), `Info.plist` + `Entitlements.plist` (referenced from tauri.macos.conf.json).
- `commands::profiles::announce_switched(app, name)` emits profile_switched; P08.05 `import_colpkg` should call it after reopening. Until then the UI emits it after a restore (`announceRestore`).
- Shared scratchpad dir: use a unique script filename (another agent overwrote mine).
- Heredoc python in Bash is refused for big scripts by the worktree guard: use Write for files.

## Security review (P15.03)
- Frame (card JS) keys go through `frameActionForKey` (no chords, never undo/redo/delete). New reviewer shortcuts must be checked against that list. Report: docs/orchestration/reports/P15.03.md (F1-F11, open: F4 reveal gap, F5 per-command capabilities, F8-F10 sync).
- Capabilities test in shell/windows.rs bans fs/shell/http/remote/wildcards; add new plugin permissions deliberately.
- Quick gate on a cold target takes ~40 min under load: run it in the background with CARGO_INCREMENTAL=0 and write to a file.

## FRAME-NO-REVEAL (F4)
- Frame keys travel only on a private MessagePort (`port2` transferred in the first `ready`), forwarded only if `event.isTrusted`. A window `key` message is ignored by `CardFrame`. Tests simulate the frame with `card-frame/test-key-port.ts` (`connectKeyPort`, `forgeWindowKey`). Any new frame->host message that triggers an action must also use the port.
- SECURITY.md exists (private advisories, no email).

## PER-COMMAND-CAPS (F5)
- App commands are denied unless a `cmds-*` set (`app/src-tauri/permissions/command-groups.toml`) is listed in the window's capability. New command = add to `commands/mod.rs` AND a set, else `shell/capability_lock.rs` fails. `build.rs` reads the command list from the `collect_commands![]` text.
- New window = add `capabilities/commands-<label>.json`. Card/plugin frames get nothing.
- `CardFrame`: a second `ready` blanks the frame (`about:blank`, fresh element on the next card).

## Real-webview smoke (REAL-WEBVIEW-SMOKE)
- `tools/smoke/` + `just smoke[-dev|-dist]`: dependency-free Node harness over `/usr/bin/WebKitWebDriver` (no tauri-driver); app needs `TAURI_WEBVIEW_AUTOMATION=true`. README lists caveats (close your Jade: single-instance; port 1420 free).
- Always redirect its output to a file when running from a tool (vite grandchildren hold pipes); children are killed by process group. Do not `pgrep -f` a pattern that appears in your own bash -c line (infinite wait).
- Dist flavour builds into `target/smoke-dist` (about 4.5 min cold). Case (c) is red until the window screens are mounted (R27).

## WIRE-DECKOPTIONS
- `WINDOW_ACTIONS` (platform/windows.ts) is the place for any action that only opens a window: `registerDefaultHandlers` registers all of them. `openDeckOptions` is one now (bare "O" works from any main-window screen, decision D).
- `platform/handlers-coverage.test.ts` is a static ratchet: a literal `dispatch("x")`/`current("x")`/`withCurrent(id,"x")` needs a handler in `WINDOW_ACTIONS`, `app-frame/`, `platform/` or the dispatcher's own `features/<x>/`; a catalogue action needs a handler anywhere. Allowlists `KNOWN_GAPS` / `DISPATCH_GAPS` carry the follow-up step id and fail when stale (delete the entry when its step lands). New action with no handler: it fails CI, add the handler or a gap entry.
- It reads sources with `import.meta.glob(..., { query: "?raw" })`; a new loop-style registration (handlers added from a table, like the Reviewer's) needs a `MenuAction[] = [...]` array in the same file or the scanner will not see it.
- Found, not fixed (not my paths): native Study menu Show Answer/Again/Hard/Good/Easy have no bus handler (keys reach the session directly); Card Info's Edit fallback dispatches `editNote`, handled only by the Reviewer.
- Slip: I once ran a python heredoc via Bash to edit a file (protocol says Edit/Write only). Use Edit.

## SIZE-CRATETYPE (audit 3.3)
- `app/src-tauri/Cargo.toml` `[lib] crate-type = ["rlib"]` for desktop: the `staticlib` and `cdylib` outputs had no consumer and were relinked on every build. `lib.rs` `cfg_attr(mobile, tauri::mobile_entry_point)` is kept.
- **P17.01 must restore `["staticlib","cdylib","rlib"]`** (cargo-mobile2 `src/android/target.rs:74` errors without all three) or add a mobile wrapper crate. Cargo has no target-conditional `crate-type`. Prove the choice by building desktop again (size and link time) and one mobile target.

## BRAND-JADE-a (product name Jade)
- Name flows from `APP_NAME` (brand.rs / brand.ts / bindings.ts line). Conf files and the plist cannot import it, so Rust tests (`lib.rs` tauri_conf / bundle_metadata / info_plist / legal_copyright) and `i18n/brand-name.test.ts` (html titles, catalogues) lock them to it. Only `brand.rs` has a literal "Jade" test.
- `translate()` always passes `{ appName: APP_NAME }` (explicit param wins). Permanent default: AW strings use `{appName}`; do not remove it as unused. No literal product name (current or former) in `locales/en/*.json` (test).
- `generate_notices.py` reads APP_NAME from brand.rs. The committed THIRD_PARTY_NOTICES.md was already stale (keyring etc. missing); no gate runs `--check`. Regenerated, so the diff is large. Suggest a gate.
- Kept internal at the time: the scheme, protocol, plugin, SDK-global, header, icon and binary names (renamed by JADE-RENAME-a on 2026-11-30), and the localStorage keys, keychain service and APP_ID (JADE-RENAME-b and BRAND-JADE-b2).
- Gallery: only about-{light,dark,light-hc} showed the name. Playwright `--grep` does not match the "@visual" tag text with a space: use `--grep "about"` and check with `--list`.
- Tools: heredocs and `git -C ..` are refused by the worktree guard; cargo fmt is part of check-fast (run `cargo fmt --all` before it).
## BRAND-JADE-b1 (app-id data migration engine)
- `profile/migrate.rs` (+ `migrate/tests.rs`): pure, NOT wired. `migrate(Os::current(), &BaseDirs::from_system()?, APP_ID, &clock, &Hooks)`; b2 calls it before `Builder::build`, puts the keychain re-key in `Hooks::before_commit`, shows a native dialog from `Err.details {oldPath, step}`, and removes the `#[allow(dead_code)]` on `pub mod migrate` in `profile/mod.rs`.
- Rules: never delete/modify old data (only our own `<new>.migrating` folders); stage+verify ALL roots, then hook, then marker+rename; new present (even empty or a dangling link) = leave both alone; only Data is essential, other roots report `Failed`.
- Traps: `Collection::open` writes, so the integrity check runs on a scratch copy beside the db (`.verify-*`); plain files are size-compared only (SQLite + WAL are byte-compared); the test helper `TempDir` is `profile::store::tests::TempDir`; clippy `cloned_ref_to_slice_refs` wants `std::slice::from_ref`.
- Test pattern: `World::run_roots` snapshots the temp tree before/after (bytes + unix mode) and asserts nothing deleted and old roots unchanged, so every new case gets the data-safety check for free. Mutation proof script lived in the scratchpad (sed a line, run, restore).
- macOS/Windows are covered by root derivation tests only; first real runs are the CI fork-builds and b2.
- Plain-command rule: a python heredoc and a `git status; just ...` compound were both refused by the worktree guard; use Edit/Write and one command per call.
## BRAND-JADE-b2 (the move is live; id `…jade`)
- `shell/moving.rs` `move_data()` is the first line of `run()` (source test in `lib.rs`): anything put before it may create the new folders. `profile/migrate/start.rs` decides (`plan`), takes `<new>.moving.lock` and runs the engine; the engine's `Hooks::at` is where tests fail or kill it at any `Step`.
- **Never start the real app on the owner's machine outside `tools/smoke/session.mjs`**: a first start copies his data at that moment, and what he does later in the old version would then stay behind.
- No event loop runs twice in a process: the notice of a long move is a second process (`--moving-data-notice`, ends when its stdin closes); a failed move shows its dialog in a Tauri app without windows and exits 1.
- Links: `profiles`, `profiles/<name>` are followed (copied), `collection.db*` refused, all others kept. A target inside the old folder is rewritten to the new one.
- A new folder that was in use is never replaced (`plan`, `in_use`): marker, used profile in `profiles.json`, anything (also a link) under `profiles`, or the file `<new>.moved` beside it, which is all that is left when a disk mounted on the folder is away. The old copy comes in again only when the user removes or renames the new folder. Next to the data folder there can be `.migrating`, `.set-aside[-n]`, `.moving.lock` and `.moved`.
- A move that brings no `collection.db` is never committed (`Tree::collections`): no profile in the old folder → nothing is written and a later start can still move; used profiles without a collection → `NO_CARDS`, the start ends.
- Known, left as it is (b2-r2): the web view store and the window sizes get one start. If their copy fails, only stderr says so and no later start tries again.
- Errors without `details.oldPath` are about the new folder: the dialog must not say that the cards are in the old one.
- v1 has no keychain re-key (sync off): see `sync_auth.rs`, "The app id".
- What the user hears once (`News`: moved, or older profiles left alone) is kept as `told` in `.migrated-from.json`, so a cut-off start says it again.
- `Session.startWith(mounts, program, ...args)` starts any program in the walk's sandbox without the driver; `tools/smoke/move.test.mjs` proves the move in the real app. Pictures of GTK dialogs: `Xwayland :97 -listen local` in the session, `GDK_BACKEND=x11`, then `import -window root`.
## Real-app walk (REAL-APP-WALK a)
- `tools/smoke/walk.sh`; `WALK_BIN=<jade-app>` skips the build. Everything that starts the real app on Linux goes through `session.mjs` (private bus, mutter, bubblewrap, `/proc` check). A fixed bug turns its check red until its `knownBug` mark is removed.
- Traps: a window misses the first key ever pressed on the display (`launch` presses Shift); the driver's window and the one with the real keyboard can differ (check `document.hasFocus()`); type a file dialog's path again until it closes; gvfs in the session starts a network scanner (`GIO_USE_VFS=local`); presets are stored as JSON, not protobuf; close a window with Alt+F4, not the driver (which leaves its shell).
- muda (GTK) knows windows by address and never forgets one, so `windows::attach_menu` sets the menu again on every new window. Never detach it on CloseRequested: a close can be refused.
- On Linux tao's `inner_size()` includes shadow and title bar but `set_size()` does not: use `gtk_window().size()` (`shell/window_size.rs`), never save `inner_size()`.
- The window manager can maximize or full-screen a window without tao knowing: read `gtk_window().window().state()`. The first `Resized` of a new window is its default size, even when another was asked for at once.
- The first sound of a user with an empty `~/.cache/gstreamer-1.0` freezes the page while WebKit scans the plugins (2 s and more).
- Real-window Rust tests off the owner's screen: build the test binary, then run it with `sandboxArgs` and a `Session` from `tools/smoke/session.mjs`. Test helpers with `unwrap` need a bare `#[cfg(test)] mod x;` (clippy).
## DEEPLINK-RUST
- `shell/open.rs::on_window_event` is the one hook for drops and for main going away (`PendingLinks` waits again on main's `Destroyed`). `IMPORT_EXTENSIONS` mirrors the picker's list in `features/import/logic.ts` (tested); the OS associations stay `.apkg`/`.colpkg`.
- `opens_import` splits a drop: those files become import links, every other path goes to the page (`files_dropped`). The page says a file can't be imported when no field took it (`useUntakenDrop`). Import's hook runs first (DEEPLINK-JOIN).
- MockRuntime never sends `Destroyed`: call the hook with `&WindowEvent::Destroyed` on a mock window.
## START-LINKS
- `PendingLinks` starts as "building" (setup). Until `setup_finished` (last step of setup, pinned by a source test) and during every later `open::building(…)`, a launch only queues its links; main comes forward afterwards. Any new window builder must go through `building`. Tests that expect main to open call `setup_finished` first.
- An opened URL or argument: look at the scheme before `to_file_path()`, which ignores it.
- `packaging/smoke/double-start.ps1` starts the real app on the real profile: CI only.
## DAMAGED-WAY-OUT-1 (commits 1 and 2 of the plan)
- Opening goes through core `SqliteStorage::open_collection`: size check without SQLite, then reads only (`open_checked`), then pragmas and migrations, then `start` (checkpoint-on-close and the checkpointer). Anything new that writes on open belongs after `open_checked`.
- `details.reason` on open errors: `missing | damaged | inUse | newer | unreadable`. Map a new SQLite call in the open path with `open_error`, or a busy file or full disk is reported as damage.
- `CollectionBuilder::create(false)` = "there was a collection here". The shell passes `ProfileStore::is_new` (not in `profiles.json`, no `backups/` content). `create`/`rename` in the store drop a stale `lastOpened` stamp, or a re-created profile would be refused.
- Everything that replaces a collection file goes through `AppState::replace_collection` (it makes the safety copy). `open_closed` = `lock_profile` + `open_locked`; `take_over` puts the result into the slot. Callers that keep the lock use the steps. `.restoring-<backup>` is the second name of a backup being restored; `ProfileStore::clean_up` puts it right at a start.
- `AppState` guards a `Slot { open, failed }`. `failed` is the last profile that couldn't be opened, also while another one is open.
- RECOVERY-SEAMS-r1: `Inner.opening` is the number of the current opening, written last in `take_over`. `run_blocking` binds the state it passes on to the number at the command's arrival, and `with_open` refuses another one (`anotherCollection`). Reach the open profile only through `with_open`; a new number and `profile_switched` go together (a rename and a restore that changed nothing keep it).
- RECOVERY-SEAMS-r2: a command with more than one step takes `let state = state.pinned();` first. `commands::profiles::announce` is the one place that tells the windows of a switch or a restore: `profile_switched`, then the health (it waits for the collection), then the FSRS resume. In the page, whoever goes on after a failed write asks `isForAnotherCollection` first: the refusal arrives before `profile_switched`, and the next command would be accepted.
- RECOVERY-SEAMS-r3: `app/src/ipc/invoke.ts` closes that for the whole window: after the refusal, only the commands on its `FREE` list go out until `collectionEpoch()` rises. Read again at `onNextCollection`, never in a `profile_switched` listener of your own (listeners run in any order). Code that waits for something other than a command between a press and a write still compares the epoch itself. `export_bindings` swaps the import line.
- `open` opens the target before it closes the current profile. Backup and close failures are logged (`log_failed`), never returned from a switch or rename. `close` holds the slot until the lock is free.
- SQLite traps: an empty main file makes SQLite delete the `-wal`; the first read plays back and deletes a `-journal`; dropping the last connection checkpoints the `-wal`; with a `-wal`, SQLite doesn't notice a main file cut short (`check_size` does).
- FIX1: launch follows `lastUsed` in `profiles.json` even when the folder is gone, so whatever moves or removes a folder must write the index or undo itself. Hidden names in `profiles/`: `.removed-<n>` is deleted at the next start, `.rename-<pid>` is a live profile: never sweep it.
- To hold a read snapshot from a jade-app test (no rusqlite there): an endless `inspect_query` on a second `Collection` in a thread, then `start_backup(..).is_err()` until it is pinned.
## MEDIA-RESPONSE-CAP (2026-12-23)
- WebKitGTK reads a custom-protocol answer in small pieces on the main loop, and its web process takes them more slowly; both queues sit in our process. Limiting reads alone doesn't bound memory: `Lanes` (`ReadSlots` + bounded waiting) + `drop_when_taken` + `Pace` do. Keep one `Pace` count for all lanes: a separate allowance per lane adds up when a card floods them all (1.4 GB). Measure with `card_media_proof` (VmHWM).
- WebKitGTK sends the first media request without a Range and takes that answer's length for the whole file, so a short 206 cuts a sound or video there.
- Run a hostile-memory proof with a watchdog on MemAvailable: `systemd-run --user --scope` failed in one of the lane runs.
- Don't run `pnpm exec` inside `slot.sh rust`: the lane mount makes pnpm reinstall `node_modules` from the network.
## MAC-PROXY (2026-12-23)
- wry ignores `proxy_url` on macOS in silence without Tauri's feature `macos-proxy`. `shell::webrtc::dead_proxy` is the one switch; main (from the config) gets it in `app_context`, all others in `windows::chrome`.
- `webrtc_probe --dead-proxy` also runs on Linux, headless: use it to try a harness change before the macOS CI run. `--dns-port` only where the system's resolver points there (a private network namespace on Linux, `/etc/resolver` on macOS).
- `webrtc::NO_CONSTRUCTORS` is a macOS-only plugin script for all frames. `webrtc_probe --no-constructors` measures it without the plugin's Linux setting, so it can be tried on Linux.
- The quick gate's G1 can run Vitest: inside `slot.sh rust` that makes pnpm reinstall `node_modules`. Use `--only G0,G8` there and run the tests on their own.
- MAC-PROXY-GATE: the macOS step is required. `judge_*` in `webrtc_harness.rs` hold the rules, with unit tests in `webrtc_proof.rs`; the workflow only runs the probe.
## SOUND-UBUNTU (card sounds on older WebKitGTK)
- WebKitGTK before 2.54.5 plays no `<audio>`/`<video>` from a custom scheme (GStreamer gets http, https and blob only). Every current Ubuntu is older. `[sound:]` files then play in the app page (`card-frame/host-sound.ts`, `render_card_sound`); the frame learns only whether they played.
- Quick check of another distribution: podman with its WebKitGTK, xvfb and the app's test binary (`--exact --ignored shell::card_media_proof::…`), `app/dist` mounted at the path the binary was built with. `GST_DEBUG='webkit*:5'` names the refusal.
- r1: bytes for the page go out raw (`SoundBytes`: `IpcResponse` + a `specta::Type` that says `ArrayBuffer`); as a `Vec<u8>` in JSON, 5 MB stops the page for 0.3 s. A card's script can send any frame message, so the shell decides (`page_plays_sounds`), not the message. The frame asks only if the render has `hostPlays`, and gives up after 5 s without `audio:hostHeard`.
- Proofs with a fallback must record who did the work (`playedBy`), or the fallback hides a broken first way.
## UNDO-ROUTE
- Undo/Redo from the menu or palette go to the focused text element first as its own key (`offerKey` in `platform/bus.ts`, also used by zoom), then to the webview's undo, then to the handlers. An editor that isn't a text element registers `undo`/`redo` on the bus while it is in use (`OcclusionEditor`).
- WebKitGTK's `execCommand("undo")` reaches ProseMirror's history only when something was typed in that page before; a cut, paste or bold alone leaves the webview's list empty.
- Walk: `type` returns before the page has the keys. Wait for the text before moving the focus. `<input type=file>` opens no dialog under WebKitWebDriver: `sendKeys` a path to it.
- Walk (tools/smoke): the driver's clicks and mutter's real keys are two paths, so a click can overtake a key: wait between them. In a card, `activeElement` says nothing; type and read the value. Input method: `scenario(…, { inputMethod: true })`; wry turns preedit off on Linux. Pointer: moves count from the last one, so go to the corner first and trust only what each point reports.
## SAFE-EDGES (2026-12-23)
- Installer texts: `packaging/windows/English.nsh` replaces Tauri's whole English file. After a CLI update run `packaging/smoke/repo_checks.py`: it compares names and deleted folders with the template inside `cli.*.node` (readable with `strings`).
- Case-only renames go through `profiles/.renaming/<old name>` under the root's `collection.lock`; `ProfileStore::new` finishes a cut-off one. `.rename-<pid>` is the old form: only reported, never put back by a guess.
