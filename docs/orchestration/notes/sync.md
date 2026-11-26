# Notes — sync

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Wire types live in `crates/sync-types`; `endpoints::endpoints()` is the single table of routes. Server router (P13.02+) should be built/checked against it.
- Changing any wire type: `UPDATE_SYNC_SCHEMA=1 cargo test -p athena-sync-types --test schema_snapshot`, review diff, bump `PROTOCOL_VERSION` if not backward compatible.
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
- P07.03 media.db: core `media_sync::{MediaDb, MediaEntry}` (pub(crate)) with dirty_entries / mark_clean / last_media_usn / set_last_media_usn for P13.06; remove the dead_code allow on `impl MediaDb` once used. Table has extra `size` column.
