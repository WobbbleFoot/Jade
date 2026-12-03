# Sync Protocol & Server (Jade Sync v1)

_Wire identifiers such as the `X-Jade-Sync-Version` header use the product name (A-NAME-JADE)._

> Our own protocol and server. It reuses Anki's proven *concepts* (USN, mtime, graves, schema-change → full sync, separate media sync) but is not wire-compatible with AnkiWeb, and never talks to it.

---

## 1. Server architecture

- **Binary:** `crates/sync-server` (axum, tokio). Stateless HTTP layer.
- **Accounts & sessions:** `sqlx` with **Postgres** (production) or **SQLite** (single-user self-host), selected by `DATABASE_URL`.
- **Collections:** one SQLite collection file per user on a data volume (`/data/users/<user_id>/collection.db`), opened through **`jade-core`** storage code — the server applies changes with the same code the client uses, which removes a whole class of divergence bugs. Per-user async mutex: one sync at a time per user.
- **Media:** content-addressed blobs (`sha1`) on disk or any S3-compatible store (`MEDIA_STORE=fs|s3`), plus a per-user `media` table (`fname`, `sha1 | NULL when deleted`, `usn`).
- **Deploy:** Dockerfile + `docker-compose.yml` (server, Postgres, optional MinIO, Caddy for automatic TLS). Health `GET /healthz`, Prometheus `/metrics`, structured JSON logs. Config via env vars only.

## 2. Transport

- HTTPS only. JSON request/response bodies, `Content-Encoding: zstd` for bodies > 1 KB.
- Header `X-Jade-Sync-Version: 1`; the server rejects unsupported versions with `426` and a message the client shows ("Please update Jade").
- Auth: `Authorization: Bearer <access_token>`.
- Errors: `{ "error": { "kind": "...", "message": "..." } }` with kinds `auth`, `conflict`, `full_sync_required`, `quota`, `invalid`, `server`.
- **Body limits.** Each route group has a body cap: auth, account and the media JSON requests (`media/begin`, `changes`, `download`, `sanity`; SYNC-EXPECT-FOLLOW): `MAX_AUTH_BODY_BYTES`; sync: `MAX_SYNC_BODY_BYTES`; full upload: `MAX_COLLECTION_BYTES`; `media/upload`: 101 MiB (a 100 MiB batch plus zip overhead). A declared `Content-Length` over the cap is refused from the headers with `413` and kind `quota`, before the body is read. A body without one (chunked) is read only once the handler runs, and is cut off with `413` once it passes the cap: on bearer routes that is after the bearer check, on `/v1/auth/*` after the rate limiter (SYNC-EXPECT-FOLLOW-2a). Every `413` for a request body over the route's body cap, from the header check or from the body reader, carries the JSON error with kind `quota` and the message "request body is larger than allowed". Exception: `/v1/sync/upload` (full upload) takes the raw body without the generic body reader, so a chunked upload over the cap is cut only by the decompressed-size check ("collection is larger than allowed"); a bounded reader for it is follow-up SYNC-UPLOAD-LIMITED-BODY. Other `413`s are JSON `quota` errors with their own message: a full upload over the collection limit ("collection is larger than allowed"), a decompressed body over its limit (the codec's message), and a media batch over its size or the account's media quota ("media batch too large", "media quota exceeded").
- **Refusal order.** Checks from the headers run in this order: `426` (protocol version), `413` (declared length over the route's cap; before auth and before the rate limiter, so an anonymous oversized request gets `413`, not `401`, and does not count against the per-IP limit), `429` (auth endpoints' rate limiter), then `401` (bearer token, checked by the handler). `media/upload` then runs upload admission (§5: `409` or `503` busy) before it reads the body.
- **`Expect: 100-continue` (SYNC-EXPECT-CONTINUE, 2026-12-03).** The client sends it with every body of 1 MiB or more, except on Windows (below). The server answers `100 Continue` only when the handler starts reading the body, so a refusal from the headers (`401`, `413`, `426`, `429`) goes out before the client uploads anything. `media/upload` reads it only once the upload is admitted (§5), so a device waiting for its slot, or refused busy, gets no `100 Continue`. The client stops waiting for it after 1 s and starts sending; that body is not read while the request waits (it backs up in the connection until admission), and a busy refusal goes out unread, delivered by the lingering close. The `http://` client waits up to 1 s for an answer and then sends the body anyway (a server or proxy that ignores `Expect`); `https://` (ureq) does the same. On a fresh connection ureq 3.4.2 notices a final status sent during that wait only once the server closes the connection (on a reused keep-alive connection it reads it at once); the server does close after refusing an unread body.
- **`417 Expectation Failed` (SYNC-EXPECT-FOLLOW).** A server or proxy that refuses `Expect` answers `417`; the client then repeats the request once without `Expect` (RFC 9110 §10.1.1), over `http://` and `https://`. A `417` to that second request is the answer and is not retried. The resend happens unless `100 Continue` came before the body went out (SYNC-EXPECT-FOLLOW-2a, round 1). A `417` that arrives before the body, or after a body the client sent only because the 1 s wait ran out (a refusal that landed just too late, which a keep-alive proxy over `https://` can cause), still refuses `Expect` and is resent. Exception: over `https://` on a fresh keep-alive connection that stays open, a `417` sent during the wait stalls ureq until the connection closes or its 120 s timeout (see the proxies bullet below; follow-up HTTPS-417-STALL). A `417` after a body sent following `100 Continue` is the server's answer to the request and is returned as is, so such a body is never uploaded twice. Over `http://` the client's own wait tells a `100` from silence; over `https://` ureq consumes the `100` itself, so the client notes it in the last link of its connector chain and checks that note when ureq first reads the body. A server that ignores `Expect`, reads the body after the wait and then answers `417` gets the body a second time; `417` means a refused expectation, so a server should not answer that way.
- **No `Expect` on Windows (SYNC-EXPECT-FOLLOW).** Waiting for `100 Continue` is a socket read with a timeout, and the body is then sent on the same socket. On Windows a socket whose receive hit `SO_RCVTIMEO` is left in an indeterminate state and should not be used again (Microsoft's SOL_SOCKET documentation); ureq 3.4.2 reuses it that way (`tcp.rs:267-284`, `run.rs:441-480`). So the Windows client sends big bodies without `Expect`. **Known limit (Windows):** a refusal from the headers of a body over 64 MiB (an expired token, an upload over the cap) arrives only while the server's drain lasts; past 64 MiB or 30 s it can be lost and the client sees a connection error instead of the `401`/`413`. Follow-up WIN-BIG-UPLOAD-PRECHECK narrows this with a cheap authenticated request before such a body.
- **Proxies and `Expect`.** Behind a reverse proxy, refusals from the headers reach the client unsent only if the proxy forwards `Expect` (or answers `100` itself only after the upstream does) and closes the client connection after relaying a refusal of an unread body. A proxy that answers `100 Continue` itself makes the client upload the whole body before any refusal. One that relays the refusal but keeps the keep-alive TLS connection open leaves ureq (which notices a refusal sent during its wait only when the connection closes) waiting until its 120 s timeout; the client then reports a connection error. The deploy kit's Caddy setup is checked and fixed in DEPLOY-EXPECT.
- **Lingering close (WIN-SYNC-ABORT, SYNC-EXPECT-CONTINUE).** The server closes every connection lingering, including after errors hyper writes itself (`400`, `431`): after the full reply it sends FIN, then reads and discards what the client still sends, so a refusal that went out before the body was read reaches the client instead of a connection reset. The drain runs in 5 s windows; a window that discards at least 16 KiB earns another, so a slow uplink keeps its reply while an idle or trickling client is dropped after one window. It ends at the client's EOF, after 30 s in total, or after 64 MiB. Graceful shutdown waits for lingering connections, so it can take up to 30 s longer than the last reply. SIGTERM (what `docker stop` sends) and SIGINT both start it: the server stops accepting connections, answers the HTTP requests in flight, logs `shutdown complete` and exits 0 (SYNC-SIGTERM). Only the request in flight completes: a sync session spanning the stop is cut off and, as with any sync that never reaches `finish`, changes neither side; the client retries it. **Known limit:** a refusal decided after the handler has started reading (an invalid or over-quota upload stream, a `413` from the decompressed size) comes after `100 Continue`, so it relies on the drain alone: a client still sending past 30 s or 64 MiB can lose that reply.

## 3. Accounts

| Endpoint | Purpose |
|---|---|
| `POST /v1/auth/register` | email + password (argon2id; min 10 chars; breached-password check optional). Registration can be disabled (`ALLOW_REGISTRATION=false`) for private servers. |
| `POST /v1/auth/login` | Returns `access_token` (1 h) + `refresh_token` (90 d). Tokens are 256-bit random; only SHA-256 hashes are stored. |
| `POST /v1/auth/refresh`, `POST /v1/auth/logout` | Rotation and revocation. |
| `POST /v1/auth/password-reset/*` | Only when SMTP is configured. |
| `GET /v1/account`, `DELETE /v1/account` | Info (quota usage) and full deletion (collection + media + account). |
| `GET /v1/account/export` | Download the server copy as `.colpkg`. |

Rate limits on auth endpoints (per IP and per account). Lockout with exponential backoff.

## 4. Collection sync

Client and server collections each have: `usn` (server's counter), `scm` (schema modified time), `mod` (last modified), and the client stores `last_sync_usn`. Locally modified rows carry `usn = -1`.

### 4.1 Meta
`POST /v1/sync/meta { client_version, scm, mod, last_sync_usn, empty }` →
`{ server_usn, scm, mod, empty, decision }` where `decision` is one of:
- `no_changes` — client has no `usn=-1` rows and `server_usn == last_sync_usn`.
- `incremental`
- `full_sync_required { reason: schema_changed | first_sync | sanity_failed | server_reset }` — if *both* sides have content, the user must choose upload or download; if one side is empty the other wins automatically.
- Optional (additive, no version bump; CCR-27): request field `want_counts` (default `false`); when `true` the response adds `counts: { notes, cards, revlog }` so the client can show what a full sync would replace. Servers compute counts only when asked.

### 4.2 Incremental sync (one session, all steps idempotent by `session_id` + `seq`)
1. `POST /v1/sync/start { last_sync_usn }` → `{ session_id, server_graves }` (graves with `usn > last_sync_usn`). Client applies deletions.
2. `POST /v1/sync/graves { client_graves }` — client's pending graves; server applies. **Graves also remove revlog:** applying a card grave (or a note grave, for each card of the note) deletes that card's revlog rows in the same transaction, and a revlog chunk row whose card has a grave is not inserted. The card grave is the tombstone for the review history, so no protocol field carries revlog graves; the server records a card grave for each card of a note grave.
3. `POST /v1/sync/small { decks, deck_configs, notetypes (with fields & templates), tags, config }` (client rows with `usn=-1`) → server returns its small objects with `usn > last_sync_usn`. **Conflict rule: newer `mtime` wins per object**; a notetype schema conflict can't happen here because schema changes force full sync.
4. Large objects in both directions, chunked (≤ 500 rows per table per chunk):
   - `GET /v1/sync/chunk?session_id&seq` → `{ revlog[], cards[], notes[], done }` (server rows with `usn > last_sync_usn`).
   - `POST /v1/sync/chunk { seq, revlog[], cards[], notes[], done }`.
   - Cards/notes: newer `mtime` wins. Revlog: insert-or-ignore by id (append-only).
5. `POST /v1/sync/sanity { counts }` — client sends totals (cards, notes, revlog, graves, decks, deck configs, notetypes, tags, plus per-queue card counts). Mismatch → server marks `full_sync_required(sanity_failed)` and aborts. The `graves` count is always 0 on both sides: the server keeps graves for other clients while a client deletes its own once delivered, so the totals could never match.
6. `POST /v1/sync/finish` → returns `{ new_usn, mod }`. **Usn numbering:** a session's usn is `S = max(server col.usn, 1)`; rows changed in the session carry `S` on both sides; at finish the server sets its `col.usn = S + 1` and returns `new_usn = S`; the client stamps all its `usn=-1` rows with `S`, sets `last_sync_usn = S`, commits. `S` is never 0 so that `last_sync_usn = 0` always means "never synced", and `new_usn` is `S` rather than `S + 1` because the server sends rows with `usn > last_sync_usn`, so returning `S + 1` would hide rows a later session stamps `S + 1`.

Any failure before `finish` → client rolls back its local transaction; the server discards the session. A client that fails on its side sends `POST /v1/sync/abort { session_id }` so the server can release the session (and the per-user lock) immediately instead of waiting for its TTL.

### 4.3 Full sync
- **Upload:** `POST /v1/sync/upload` streaming a zstd-compressed collection file. The server runs `PRAGMA integrity_check` and a schema/version check before atomically replacing the user's collection.
- **Download:** `GET /v1/sync/download` streams the server collection; the client verifies it, backs up the local one, then swaps.
- After a full sync both sides set fresh `usn`/`scm`.
- **Client state after a download:** the client sets `last_sync_usn = server col.usn − 1` (never below 0). The server's `col.usn` is the *next* usn to hand out (§4.2), so the last usn the downloaded data already contains is one less; storing `server col.usn` itself would make the next `meta` look like a server reset. After an upload the client adopts the `server_usn` returned by the upload response.
- **`col.mod` copy:** after any sync the client also copies the server's `col.mod` (and, after a full sync, `col.scm`), so the next `meta` can answer `no_changes`. A normal transaction would reset `col.mod` to now, so this is a single storage-level write of the sync bookkeeping columns (`usn`, `mod`, `scm`, `ls`) and nothing else (OPEN_QUESTIONS "P13.06 exception").
- **Transport:** `https://` endpoints verify the server certificate (webpki roots); verification cannot be disabled. `http://` is allowed for LAN use or behind a TLS-terminating proxy.

## 5. Media sync

Runs after collection sync (or alone).
1. `POST /v1/media/begin` → `{ media_usn }`.
2. `GET /v1/media/changes?since=<last_media_usn>` → list of `{ fname, sha1 | null, usn }`.
3. Client downloads needed files: `POST /v1/media/download { fnames[] }` → zip (≤ 25 files / 100 MB per batch). Deleted files are moved to the local media trash, as Anki's `remove_files` does, with two differences: the trash is `<media folder>.trash`, not Anki's `media.trash`, and a different file already in the trash under that name is kept (the new one goes in as `name-<sha1>.ext`) where Anki overwrites it (anki-ref `rslib/src/media/files.rs:357`, `:376`). The move comes before the tracking change and the usn; a failed move records nothing and the next sync repeats it.
4. Client uploads local changes: `POST /v1/media/upload` zip with a manifest `{ fname, sha1 | null }[]`. Server stores blobs by sha1 (dedup), updates its table, returns new `media_usn`.
   **Upload admission (SYNC-EXPECT-FOLLOW-2b1, A-MEDIA-UPLOAD-WAIT).** One upload per user runs at a time; a second device's upload waits for the user's slot instead of failing. Order: bearer token (`401`), then the user's slot, then a server slot, then the body. The user's slot is handed out in arrival order; a request waits at most 30 s, and at most 2 requests wait behind a running upload (the next is refused at once). A request still waiting after 30 s, or refused by that cap, gets `409` kind `conflict` ("media upload in progress on another device; try again") with `Retry-After: 30`. A waiting request holds no server slot. The server slot (`MAX_CONCURRENT_MEDIA_UPLOADS`, default 2, all users together) is never waited for: when all are taken the answer is `503` kind `conflict` ("server busy; try again") with `Retry-After: 5`, and the user's slot is released. An admitted upload must send its whole body within 150 s, or it gets `408` kind `invalid` and both slots are freed. A refused or timed-out upload stores nothing. Metrics: `jade_media_upload_waiting`, `jade_media_upload_active`, `jade_media_upload_busy_total{scope="user"|"server"}`. **Known limit:** two slow authenticated uploads can hold both default server slots for up to 150 s, and other users' media uploads meanwhile get `503` busy; per-IP connection limits belong to the reverse proxy. **Known limit (not tested):** a client that disconnects while its upload waits most likely keeps its place in the queue until it is admitted or the 30 s bound ends, because the server does not read a connection whose body it has not started reading, so it does not notice the close. Admitted, such a ghost fails its body read at once and frees the slot, so a retry behind it only waits a little longer; but a quick retry that finds the holder and two ghosts already counted gets a `409` at once, though nothing is uploading. The client then retries after `Retry-After: 30`. An admitted upload keeps its slots until its write ends, also when its client goes away during the write.
5. Conflicts (same name, different sha1, both changed): server version wins; the local file is kept as `name-<sha1>.ext`, or, when that is over the 120-byte name limit, under Anki's cut-to-fit hashed name (`add_hash_suffix_to_file_stem`), and uploaded as a new file. When that name already holds a different or unreadable file, or this OS refuses it (a Windows device name), the local file goes to the media trash instead; no file is ever replaced. **Known limit:** the user is not told today when a conflicting edit is renamed or goes to the trash; MEDIA-SYNC-CONFLICT-NOTICE is queued for that.
6. `POST /v1/media/sanity { file_count }`.

Local media tracking table: `media(fname PRIMARY KEY, sha1, mtime, dirty)`, refreshed by a folder scan before syncing.

## 6. Client behaviour & UX

- Sync on open/close (default on), manual sync (⌘Y), optional periodic background sync while idle.
- Toolbar status: idle · syncing · error · needs full sync.
- Full-sync dialog: "Your devices have changes that can't be merged. Choose which copy to keep." Buttons: **Keep this device's** (upload) / **Keep server's** (download) / Cancel, with counts of what each side contains.
- Never auto-resolve a full sync when both sides have content.

## 7. Security & privacy checklist

TLS only · argon2id · hashed tokens · per-user path isolation (no user-controlled paths) · zip-slip and size limits on uploads · request body limits · CORS disabled (desktop client) · account deletion & export · no analytics · server logs never contain card content.
