# Notes — sync

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Wire types live in `crates/sync-types`; `endpoints::endpoints()` is the single table of routes. Server router (P13.02+) should be built/checked against it.
- Changing any wire type: `UPDATE_SYNC_SCHEMA=1 cargo test -p jade-sync-types --test schema_snapshot`, review diff, bump `PROTOCOL_VERSION` if not backward compatible.
- Conflict rule lives in `sync_types::conflict` — use it on both client and server, don't reimplement.

## Gotchas
- sqlx-sqlite can't coexist with rusqlite 0.43 (libsqlite3-sys `links` clash). Server account DB uses rusqlite; Postgres pending P13.02b decision.
- tracing callsite interest is cached process-wide: log-capture tests need their own test binary with a global subscriber (see sync-server/tests/logging.rs).
- clippy allow-unwrap-in-tests only covers #[test] fns; integration test files carry `#![allow(clippy::unwrap_used)]`.
- Scratch files/logs go under target/ (CARGO_TARGET_TMPDIR in integration tests), never /tmp. Disk on /home fills up; `cargo clean` own worktree if needed.
- The snapshot test also requires every endpoint to appear in SYNC_PROTOCOL.md (`METHOD /path`, or a `/*` wildcard parent).
- `/v1/sync/abort` was added by us (P13.01) to SYNC_PROTOCOL §4.2.

## Ideas for later steps
- Server layout (P13.02): app.rs (state, router, middleware, AuthUser extractor), wire.rs (ServerError, Wire<T>, decode_body), db.rs (Store, migrations in migrations/), limiter.rs, clock.rs (ManualClock for tests). Add sync routes inside the `v1` router so version check applies; raise DefaultBodyLimit per-route for chunk/upload.
- Test harness pattern: tests/accounts.rs `Harness` (oneshot + ConnectInfo ext + ManualClock).
- P13.03: call Store::purge_expired periodically; user dir = AppState::user_dir(id).
- P13.08: TRUST_PROXY / X-Forwarded-For for per-IP limits behind Caddy.
- P13.03: session store keyed by session_id with TTL; abort releases per-user mutex.
- P13.03: core `sync_client::engine` is the shared data side (server + P13.06 client). USN: session usn S=max(col.usn,1); finish → server col.usn=S+1, returns new_usn=S; client stamps S, last_sync_usn=S. Sanity graves always 0. Server session = thread running col.transact(SkipUndo) loop over an mpsc channel; tests/sync.rs has a protocol driver to reuse for P13.06.
- P13.04: per-user file lock in `Sessions` (session thread holds it; `exclusive(user)` aborts + waits). Integrity check must use core's connection (unicase collation) → `sync_integrity_ok`. Upload restamps with U=max(usn,1), col.usn=U+1, bumps scm.
- P13.05: server media = per-user users/<id>/media.db + shared FsStore blobs (refcount in media/refs.db; release on delete/replace/account deletion). S3 pending P13.05b (needs crate + MinIO).
- P07.03 media.db: core `media_sync::{MediaDb, MediaEntry}` (pub(crate)); table has extra `size` column.
- P13.06 client: `SyncTransport` trait (core, blocking); `HttpTransport` = std::net http:// only (TLS dep requested). E2E tests: sync-server/tests/client.rs (server on own tokio runtime, devices on test thread; FailOnce transport for interruption).
- Client last_sync_usn = col.usn; after sync col.mod = server mod via direct UPDATE (`sync_set_client_state`) because every transact bumps mod. After download last = server col.usn - 1.
- Test trap: note ids come from the clock; give devices clocks far apart or ids collide.
- Disk: build with TMPDIR=target/tmp CARGO_INCREMENTAL=0 when /home or /tmp is full.
- P13.07: UI maps progress labels in `sync_client::session::progress_labels`; FullSyncRequired outcome drives the choose-side dialog.
- P13.06b: `HttpTransport` https = ureq (rustls+ring+webpki), verification always on; test roots only via `#[cfg(test)] with_test_roots`. TLS fixtures in `sync_client/testdata/*.der` (openssl-generated, 100-year, test only; CA key discarded). Handshake failures surface as ureq `Rustls`/`Tls` or io `InvalidData`. Direct col write now `SqliteStorage::set_sync_client_state` (storage/col.rs). Full download backup uses `maybe_backup(force)`; P08.05 merged into this branch.
- P13.07 UI: `app/src/features/sync/` (useSync controller, SyncPanel, SyncButton, AccountSheet, FullSyncDialog, strings.ts, gallery.tsx). UI takes a `SyncApi` prop (commands + progress/state listeners) so tests inject fakes. Not yet registered in dev-gallery (master). Server-too-old is detected by message regex (fragile): ask core for a typed reason. No sync_register command, no counts command for the full-sync dialog. axe trap: `text-danger-text` on a tinted bg fails light contrast; use `text-label` + border accent. Playwright: set PW_PORT when another worktree holds 1430.
- SYNC-API (CCR-27): every client sync error has `details.reason` (`sync_client::reason`); server full-sync reason is `details.fullSyncReason`. `account.rs` = login/register/whoami over a `SyncAuthStore` trait (shell supplies keychain) + `full_sync_summary` (meta with `want_counts`). UI calls the 3 new commands by name via `invoke` in `features/sync/api.ts` until bindings land (replace marked block). Tauri bodies still stubs.

- P13.08: kit in deploy/, docs/self-hosting.md. client_ip(config, ext, headers) is the only way to get a client IP (TRUST_PROXY off by default). Cannot run docker here (no daemon): kit tests are static + script round trips. Heredocs in Bash are refused in this sandbox; use Write.
- P13.05b: media/s3.rs S3Store (SigV4 by hand over sha2, std http:// client only; https needs a ureq dep request). MEDIA_STORE=fs|s3. Shared contract in tests/media_store.rs with in-process fake S3; MinIO gated by JADE_TEST_MINIO_ENDPOINT. deploy/.env.example is gitignored by .env.*: must be force-added.

- P15.02: reliability suites are integration tests named `data_safety_*` (G3 filters on the name): core/tests/data_safety_{kill,fuzz}.rs, sync-server/tests/data_safety_sync.rs, sync-types/tests/data_safety_codec.rs. Seeded `StdRng` mutation fuzzing (no proptest/cargo-fuzz dep). Kill tests re-exec the test binary (`--exact data_safety_kill_worker`, env JADE_KILL_MODE) and SIGKILL it; libtest prints `test x ... READY` on one line, so match with `ends_with`. Integration tests can't see `Collection.storage`: count rows through a second `rusqlite::Connection`. Sweep helper `Flaky` (sync-server tests) fails the nth request Before send or After the server handled it. Clock skew limit is 300 s: keep device clock offsets small, note ids come from ms clocks. A-Q6 range checks now run inside `engine::sync_apply_{graves,small,chunk}` (both sides). Disk: this machine hit 100% once; `rm -rf target` of own worktree is fine.

- SYNC-GRAVES: `sync_apply_graves` deletes revlog of graved cards/notes cards; `sync_apply_chunk` skips revlog rows whose card has a card grave (graves table, key oid+type). Deliberately NOT "card missing => skip": revlog and card pages are independent, so a new card's revlog can arrive before its card. Server also records card graves for each card of a note grave.

- SYNC-KEYCHAIN: `ShellAuthStore` = keyring =3.6.3 first, `FileAuthStore` fallback and one-way migration (file deleted only after the keychain write succeeded). keyring mock errors are ONE-SHOT: you cannot script read-ok/write-fail. Tests build entries with `Entry::new_with_credential(default_credential_builder().build(..))` (no global builder). Fuzz harness: `crates/core/fuzz` (nightly, cargo-fuzz, root `exclude`, own `[workspace]`); build it from inside that dir. Heredocs are refused in this sandbox even inside python3 -; use Write/Edit. Cold `cargo test -p jade-app` takes 20+ min when other agents build.

- SYNC-HARDEN: login lockout key = (email, client IP); `client_ip` canonicalises mapped IPv6 and masks IPv6 to /64; `abort` now waits for the session thread to release the file lock (was the SYNC-FLAKE 409). Repro flakes with CPU spinners (`sh -c "while :; do :; done"`). Use `RUSTC_WRAPPER=` when sccache fails on long paths.

- CI-SPEED-SYNC: sync tests are one binary each (`tests/it/main.rs`; modules reliability, codec_fuzz, support, heavy). Never name a module `data_safety_*` (G3 selects by test name). Use `support::wait_until`/`wait_until_async`, never fixed sleeps; session idle timeout in reliability tests is 150 ms. `JADE_HEAVY_CASES` copy in `tests/it/heavy.rs` (canonical: core). Probe for "lock free" = start then abort. Guard refuses `cd`, heredocs and compound git commands: plain separate commands only.

- SYNC-JOBID: `features/sync/api.ts` re-exports `newJobId` from `maintenance/api.ts` (the one shared counter, starts at 1,000); do not add a per-feature counter. Core `JobRegistry::start` rejects a duplicate running id, cancel and progress are keyed by id only, so the UI counter is the only guard. Follow-up for the master: JOBID-EXPORT (ui-authoring), `features/options/extras/logic.ts:49` uses a random `nextJobId`; switch it to `newJobId`. TOOLING-2 supersedes the build-environment advice at line 31 (and any CARGO_TARGET_DIR advice): never set CARGO_TARGET_DIR; there is no CARGO_TARGET_DIR text at line 31 on this base, only the `TMPDIR=target/tmp CARGO_INCREMENTAL=0` tip, which stays a disk-full workaround only.

- FIX-CLOSESYNC-CI (2026-12-03): closeSync "inside Tauri ... harness reaches the handler" was a test race, not a product bug. The real loader registers the close listener asynchronously (dynamic import of @tauri-apps/api/window, then plugin:event|listen); `settle()` (one act + 30 microtasks) is no readiness signal, and under full-suite load the emit landed before the listen and was lost (empty <div/>, no dialog). Fix: the test observes listen/unlisten of tauri://close-requested by wrapping `__TAURI_INTERNALS__.invoke` (mockIPC shouldMockEvents answers event-plugin calls itself, never through the mockIPC handler) and `waitFor`s one live listener before emitting. Deterministic repro: 100 ms setTimeout before the dynamic import in closeWindow.ts. Natural repro rate locally 1 in 10 full runs; CI 2/2. Lesson: never emit a Tauri event into a listener registered behind a dynamic import without waiting for the listen. Trap: `pgrep -f`/`pkill -f` waiters match their own command line; poll a file instead.
