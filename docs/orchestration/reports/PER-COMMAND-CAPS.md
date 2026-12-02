# PER-COMMAND-CAPS: per-window command permissions (P15.03 F5) and frame-reload hardening

Branch `agent/platform/PER-COMMAND-CAPS` (from `master/BATCH-4` @ dbb774a).

## Summary
- **F5 closed.** `build.rs` now declares every registered command in the app manifest (`AppManifest::commands`), read from the `collect_commands![..]` text in `commands/mod.rs` (one source of truth, build fails if the format changes). Tauri therefore denies any app command a window's capability does not grant.
- 149 commands are grouped into 27 permission sets (`app/src-tauri/permissions/command-groups.toml`, ids `cmds-*`). `capabilities/default.json` (main) lists every set; one new `capabilities/commands-<label>.json` per secondary window lists only the sets its screens call.
- **Lock tests** (`shell/capability_lock.rs`): a command in no set fails; a set naming an unknown command fails; a `WindowKind` without a command capability fails; main must equal the full registry; secondary windows can't reach main-only commands (stats window can't call `import_colpkg`, `import_apkg`, `profiles_remove`, `sync_full`); sync, plugins and backups are Settings-only; no capability has `remote`/`webviews` or targets a frame label; card and plugin frame CSPs have no IPC source.
- **Frame reload hardening.** `CardFrame` treats a second `ready` as a compromised frame: closes the key port, sets `ready` false, replaces the iframe with an `about:blank` element, ignores everything from the old window. The next card (new `card` object) gets a fresh element and a fresh key port. Replaced the old test "keeps the first port" (it asserted the weaker behaviour) with a stricter one, plus a recovery test.

## Window to command-group mapping (from what each screen invokes)
Derived by grepping every non-test file per feature directory for generated command names (the `ipc/queries.ts` hooks are generic, so names were matched as strings). Every window mounts `AppSettingsProvider` (calls `config_get_preferences`, `config_get_json`) and the platform bus (`windows_open`), hence `base`.

| Window | Groups |
|---|---|
| main | all 27 (the whole UI: screens, sheets, onboarding, profiles, import/export, maintenance, plugins) |
| add | base undo catalog-read config-write render notes |
| browse | base undo catalog-read render notes search browse-actions |
| note-types | base catalog-read notetype-admin render notes search |
| settings | base config-write backups sync jobs plugins |
| card-info | base stats-card |
| deck-options | base catalog-read config-write deck-config fsrs jobs export-apkg |
| stats | base stats catalog-read |
| about | base |
| card / plugin frames | none (opaque-origin iframes, no `remote` capability, CSP has no `ipc:`) |

Main-only: `import_*`, `export_colpkg`, `export_note_csv`, `profiles_*`, `maintenance_*`, `media_*` (except `media_add_file`), `deck-admin`, `tags-admin`, `filtered`, `study`, `app_take_deep_links`.

Group contents are in `permissions/command-groups.toml`; the grouping is by feature (`base`, `main-shell`, `undo`, `catalog-read`, `config-write`, `render`, `notes`, `search`, `browse-actions`, `deck-admin`, `deck-config`, `notetype-admin`, `tags-admin`, `study`, `filtered`, `fsrs`, `stats`, `stats-card`, `media-admin`, `maintenance`, `import`, `export`, `export-apkg`, `backups`, `sync`, `jobs`, `plugins`).

## Commands a window lost that its UI still calls
None today for rendered UI: secondary windows render only `AboutWindow` (appInfo, appLegal) or `WindowPlaceholder` (nothing), and `App.tsx` mounts the real screens (Settings, Stats, Browse, Add, Note types) inside the **main** window. The secondary-window groups are the prediction for when those become real windows (Browse "Open in New Window", A-Q24, etc.), based on the feature code they will reuse. When a window's screen starts calling a command outside its groups, the call is denied with "not allowed" and the fix is one line in that window's `commands-<label>.json` (platform paths); the lock test keeps the rest honest. Likely first cases: the settings window if it embeds Maintenance/Profiles panels (not granted: they are main-only), and `study_*`/`filtered` if Browse grows a study-from-search action.

## ARCHITECTURE.md patch proposed (IPC/security section, master applies)
> **Per-window command permissions (P15.03 F5).** `build.rs` declares all commands from the `collect_commands!` registry, so Tauri denies app commands by default. Commands are granted by `cmds-*` permission sets (`permissions/command-groups.toml`) listed in `capabilities/`: `default.json` (main, all sets) and `commands-<label>.json` (one per secondary window, only the sets its screens call). Adding a command: add it to `commands/mod.rs` **and** to a set, or the build's lock test (`shell/capability_lock.rs`) fails. Adding a window: add a `commands-<label>.json`. Card and plugin frames get no capability.

## Requests to master
- **Docs:** apply the ARCHITECTURE patch above; add the lock-test rule to `docs/contracts/ipc.md` ("a new command needs a set in `permissions/command-groups.toml`"; the other agents who add commands must edit that file, which is in my path, so send it to platform or grant them the file in dispatches). Because `commands/mod.rs` is master-owned and a new command now also needs a set, the cheapest workflow is: master adds the command to `mod.rs` and to the matching set in the same commit (one TOML line).
- **Cargo (optional, better test):** add `tauri = { features = ["test"] }` as a dev-dependency so a test can drive `tauri::test::get_ipc_response` against the real resolved ACL (deny proof from the actual runtime rather than my file resolver). Not done: manifests are not mine.
- **Manual check before merge** (no display here): `just dev`, open Settings/Stats/Browse in the main window and each secondary window from the Window menu; nothing should log "not allowed". I could only run the unit tests and the build (build proves every capability references real permission ids).
- CCRs: none.

## Tests added
| Test | Proves |
|---|---|
| `capability_lock::every_command_is_in_a_group_and_every_group_command_exists` | no unassigned or stale command |
| `capability_lock::every_window_has_a_command_capability_and_main_can_call_everything` | new window/missing capability fails; main = all |
| `capability_lock::secondary_windows_cannot_call_main_only_commands` | stats (and every secondary) can't import/replace/profile/maintain; sync/plugins/backups only in Settings |
| `capability_lock::frames_get_no_capability_and_no_ipc_source` | frames: no remote, no frame label, CSPs without IPC |
| `CardFrame.test.tsx` second ready blanks and ignores; fresh frame after next card | F4 follow-up from the 19:25Z RISK |

## Risks noticed
- Linux/Android cannot tell iframe requests from window requests in Tauri's ACL; frames stay blocked because their origin is non-local and no capability has `remote` (tested at the file level only).
- `build.rs` parses `commands/mod.rs` text; reformatting the macro (e.g. nested macros) trips an assert instead of failing open.
- Any step that adds a command without touching the TOML now fails `cargo test` (intended).

## Gates
- Quick gate (`app/src-tauri app/src/card-frame`): G8 PASS. G0 first run FAILED on `expect()` in `build.rs` (clippy), fixed in db3de6f; re-ran `cargo fmt --check` and `cargo clippy -p athena-app --all-targets -- -D warnings` by hand: PASS. G1 vitest 1456/1457: the one failure is the known `Reviewer.test.tsx` 50 ms timing test (68 ms under load, same as P15.03); card-frame suite 71/71, eslint and prettier clean on `src/card-frame`.
- Rust lib tests by hand (`cargo test -p athena-app --lib`): 170 passed (includes 4 new lock tests and the bindings-drift test). The disk hit 100% mid-run (shared `/home`), so the full nextest G1 was not re-run after the last build.rs commit; the gate needs a re-run at merge level.

Skills loaded: tauri-capabilities, tauri-permissions, security-audit (guidance mode), ponytail.

> Correction 2026-11-30 (SEC-S01a): the statements above that card and plugin frames stay blocked because their origin is non-local or because of the opaque origin, the missing `remote` capability and the CSP are wrong as written. Tauri counts our custom-protocol origins as local; the real barriers are listed in `docs/PLUGINS.md` §1 (one barrier on macOS and Linux).
