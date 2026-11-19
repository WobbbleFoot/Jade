# Notes — core-storage

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- `storage/` layout (P01.02): `sqlite.rs` (connection, collation, pragmas, trx, close, `From<rusqlite::Error> for AppError`),
  `migrations.rs` + `migrations/NNNN_name.sql` (runner, `app_meta`), `rows.rs` (generic row helpers), `col.rs` (col row + seeding),
  `data_safety.rs` (G3 durability tests; keep `#[cfg(test)] mod data_safety;` LAST in `storage/mod.rs` — the public-API
  snapshot stops reading a file at its first test attribute).
- **Every data write goes through `SqliteStorage::put_row(Table, &Row)` / `delete_row(Table, &key)`** (rows.rs). They return the
  before image. P01.10: add undo recording at the two `// P01.10: record …` comments; undo/redo replays `(table, before, after)`
  through the same helpers. Typed table files (`storage/deck.rs`, `card.rs`, …) convert struct <-> `Row` and must not write SQL.
  Only exception: `app_meta` (schema bookkeeping, outside undo). Bulk ops later may need a `put_rows` batch variant — keep it in rows.rs.
- `Table::columns()` must match the SQL column order exactly (test `table_columns_match_the_created_schema_in_order`).
  Primary key = leading `key_len()` columns (graves/fields/templates: 2).
- Migrations: add `NNNN_name.sql`, append to `MIGRATIONS`, bump `APP_SCHEMA_VERSION` (contract const → CCR). Compile-time
  assert + test enforce agreement. Runner is called inside the caller's trx (`upgrade_or_create`), so failures roll back.
- `app_meta` keys: `schemaVersion`, `migration:<name>` = applied-at ms.
- Error mapping: constraint violation → `Conflict`, no rows → `NotFound`, else `Db`.
- Transactions: `begin_trx` (BEGIN IMMEDIATE) / `commit_trx` / `rollback_trx` / `in_trx(f)`. `Collection::transact` (P01.10) should use them.
- `col.mod` setter `set_modified` exists for transact (P01.10); `set_schema_modified` only touches `scm`.

## Gotchas
- `crt` follows Anki's `v1_creation_date` (04:00 local of the creation day, or previous day before 04:00), not raw "now".
  `creationOffset` uses `clock.local_offset_mins_at(crt)`, `localOffset` uses `clock.local_offset_mins()` (minutes WEST).
- Seeded config = Anki schema-11 defaults + `localOffset` + `fsrs: true` (KIT_README: new collections default to FSRS on).
- Default deck/preset are seeded with mtime 0, usn 0 (Anki does the same so synced versions win). Name "Default".
- Config blob columns are JSON **text** (ADR-0002); `col.conf/models/decks/dconf/tags` hold `{}` (unused in schema 18).
- `foreign_keys=ON` is set but the schema has no FKs (Anki has none either).
- In-memory DBs report journal_mode "memory" — don't assert WAL there.
- Opening a non-Athena SQLite file (tables but no app_meta) is refused untouched; import goes through P08.
- `close(downgrade=true)` → `NotImplemented("P08.04")`.
- Test helpers need `use crate::time::Clock;` to call `now_millis()` on `FixedClock`.

## Ideas for later steps
- P01.03: config rows via `put_row(Table::Config, [KEY, usn, mtime_secs, val])`; val is JSON text.
- P12.07a Check Database can iterate `Table::ALL`.
