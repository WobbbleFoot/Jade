# WIRE-CMD-SYNC report

## Summary
- All 9 `stub!` bodies in `app/src-tauri/src/commands/sync.rs` are real. Signatures are unchanged (injected `State`/`Window` params only, like other wired commands).
- `sync_collection`, `sync_full`, `sync_media` run through `with_col_job` (JobRegistry: progress events, `jobs_cancel`) and emit `sync_state` (Syncing, then Idle / Error / NeedsFullSync; cancelled maps to Idle).
- `sync_login`, `sync_register`, `sync_logout`, `sync_whoami`, `sync_full_sync_summary` call `athena_core::sync_client::account`. `sync_whoami` returns `SyncIdentity` only (server and username).
- `SyncAuthStore` for the shell: `app/src-tauri/src/sync_auth.rs` (`ShellAuthStore`, per open profile). Backed by the new core `sync_client::FileAuthStore` (`<profile>/sync-auth.json`, 0600 on Unix, atomic temp+rename, no secrets in errors).
- Owner answers applied: A-P16.01 (sync optional; nothing runs unless the user signs in; signed-out status is Idle and whoami is None), A-P13.02 (no server change), A-Q6 (no external ids are read in the shell; core guards unchanged).

## Needs from the master
- lib.rs module line: `pub mod sync_auth;` after `mod shell;` (I added it locally to compile and left it uncommitted-out of scope: see Notes).
- Dependency request: `keyring` (crate), pin an exact 3.x, licence MIT OR Apache-2.0 (AGPL-compatible), because the spec asks for the OS keychain and none is in the tree. Until then the file store is the fallback; only `ShellAuthStore` changes.
- Optional: the UI may refresh after a sync; no `op_changes` event is emitted by these commands (sync is not an `OpOutput`).

## Tests
- Core unit: `auth_file::tests::round_trip_clear_and_permissions` (round trip, overwrite, 0600, idempotent clear, corrupt file leaks no secret).
- Shell unit: status mapping (cancel is Idle) and signed-out typed auth error.
- Integration, in-process server: `crates/sync-server/tests/client.rs::shell_flow_register_login_sync_whoami_logout_clears_the_store` (register, logout, login, sync + media sync, whoami without tokens, file mode, logout removes the file).
- Gate output: see the Gates section below.

## Notes
- The integration test lives in the sync-server crate because the app crate cannot depend on the server without a manifest change.
- Security scope (paths above): tokens stay out of IPC, logs and errors; file is 0600 and written via temp file created with the mode (no window with wider permissions). On Windows the profile folder ACL is the only protection until the keychain lands.
- Collection mutex is held during the network call (same as any job); cancel works through the token.

## Gates
See the hand-back message.
