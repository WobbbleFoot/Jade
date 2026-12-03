# Phase 13 — Sync (own server, self-hostable)

**Outcome:** reliable multi-device sync through our own server, deployable publicly or self-hosted with one command.

---

### P13.01 — Shared sync types
**Read:** SYNC_PROTOCOL §2–§5.
**Do:** `crates/sync-types`: request/response structs for every endpoint, chunk types, sanity counts, error kinds, protocol version constant; serde with zstd body helpers; JSON schema snapshot test so client/server can't drift.
**Commit:** `feat(sync): shared protocol types (P13.01)`

### P13.02 — Server skeleton and accounts
**Read:** SYNC_PROTOCOL §1, §3, §7.
**Do:** axum app with config from env, `sqlx` migrations (users, tokens, sessions) for Postgres and SQLite, argon2id hashing, register/login/refresh/logout/account/delete/export endpoints, rate limiting (tower-governor or equivalent), request size limits, `/healthz`, `/metrics`, JSON logs (no card content).
**Tests:** integration tests with an in-process server and SQLite; brute-force lockout.
**Commit:** `feat(sync-server): accounts (P13.02)`

### P13.03 — Server incremental sync
**Read:** SYNC_PROTOCOL §4.1–4.2.
**Do:** Per-user collection files opened with `jade-core`; per-user async mutex; session store (in memory with TTL) keyed by `session_id`; endpoints meta/start/graves/small/chunk (both directions)/sanity/finish; conflict rules (newer mtime wins; revlog insert-or-ignore); usn assignment; abort cleans up.
**Tests:** two simulated clients editing different and same objects converge; sanity mismatch → `full_sync_required`.
**Commit:** `feat(sync-server): incremental sync (P13.03)`

### P13.04 — Server full sync
**Read:** SYNC_PROTOCOL §4.3.
**Do:** Streaming upload (zstd) to a temp file → integrity check + schema check → atomic replace (keep one previous copy); streaming download.
**Commit:** `feat(sync-server): full sync (P13.04)`

### P13.05 — Server media sync
**Read:** SYNC_PROTOCOL §5.
**Do:** `MediaStore` trait with filesystem and S3 implementations (content-addressed by sha1), per-user media table + usn, endpoints begin/changes/download/upload/sanity, quotas.
**Tests:** dedup across users doesn't leak (blobs are shared only by hash, listing is per user).
**Commit:** `feat(sync-server): media sync (P13.05)`

### P13.06 — Client sync engine
**Do:** In core: `sync_collection(endpoint, auth)` state machine implementing §4 (local transaction, chunking, applying remote rows through storage helpers without bumping usn, stamping usn on finish, rollback on error), full sync upload/download with backup first; `sync_media()` using P07.03 tracking. Progress events. Client keeps `last_sync_usn`, `last_media_usn`.
**Tests:** end-to-end against the in-process server: add/edit/delete on two clients, schema change → full sync, interrupted sync recovers.
**Commit:** `feat(sync): client engine (P13.06)`

### P13.07 — Sync UI
**Read:** DESIGN_SYSTEM §5.11 (Sync), SYNC_PROTOCOL §6.
**Do:** Account sheet (server URL — default to the official instance once it exists, custom URL for self-hosters; sign in/up; sign out), toolbar sync button states, ⌘Y, auto-sync on open/close, full-sync choice dialog with counts, error toasts with retry, Settings → Sync tab.
**Commit:** `feat(ui): sync (P13.07)`

### P13.08 — Deployment kit
**Do:** Multi-stage Dockerfile (static binary, non-root), `docker-compose.yml` (server + Postgres + optional MinIO + Caddy with automatic HTTPS), `.env.example`, docs `docs/self-hosting.md` (VPS, Fly.io/Render examples, backups of `/data` and Postgres, upgrades), container image published by CI.
**Done when:** `docker compose up` on a clean machine gives a working HTTPS sync endpoint the desktop app can use.
**Commit:** `feat(sync-server): deployment kit (P13.08)`

### P13.02b — Postgres account store (deferred after 1.0)
> **Status: DROPPED — project is non-commercial, no public release pipeline; the SQLite account store is final** (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL). The text below is kept for reference; the step is not dispatched and blocks nothing.
**Read:** ANSWERS A-P13.02
**Do:** Only after 1.0 and on request: store trait + tokio-postgres backend (no sqlx).
**Tests:** Shared store test suite on both backends.
**Commit:** `feat(sync): postgres store (P13.02b)`

### P13.05b — S3 media store
**Read:** SYNC_PROTOCOL §5
**Do:** S3-compatible media blob store behind the MediaStore trait; MinIO-tested; MEDIA_STORE=fs|s3.
**Tests:** Store suite against MinIO.
**Commit:** `feat(sync): s3 media store (P13.05b)`
