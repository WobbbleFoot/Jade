# Notes — sync

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Wire types live in `crates/sync-types`; `endpoints::endpoints()` is the single table of routes. Server router (P13.02+) should be built/checked against it.
- Changing any wire type: `UPDATE_SYNC_SCHEMA=1 cargo test -p athena-sync-types --test schema_snapshot`, review diff, bump `PROTOCOL_VERSION` if not backward compatible.
- Conflict rule lives in `sync_types::conflict` — use it on both client and server, don't reimplement.

## Gotchas
- The snapshot test also requires every endpoint to appear in SYNC_PROTOCOL.md (`METHOD /path`, or a `/*` wildcard parent).
- `/v1/sync/abort` was added by us (P13.01) to SYNC_PROTOCOL §4.2.

## Ideas for later steps
- P13.03: session store keyed by session_id with TTL; abort releases per-user mutex.
- P07.03 media.db: core `media_sync::{MediaDb, MediaEntry}` (pub(crate)) with dirty_entries / mark_clean / last_media_usn / set_last_media_usn for P13.06; remove the dead_code allow on `impl MediaDb` once used. Table has extra `size` column.
