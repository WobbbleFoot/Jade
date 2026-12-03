# Phase 01 — Core: storage & domain model

**Outcome:** `jade-core` can create/open a collection whose SQLite layout mirrors Anki schema 18 (ADR-0002), with typed models for every object, transactional operations, undo/redo and change sets.

---

### P01.01 — Primitives, clock and errors
**Read:** ANALYSIS §4 (ids); ARCHITECTURE ADR-0004, §5 (errors).
**Do:**
- Newtypes: `NoteId, CardId, DeckId, NotetypeId, DeckConfigId, RevlogId` (i64), `Usn(i32)`, `TimestampSecs`, `TimestampMillis`.
- `Clock` trait (`now_millis()`, `local_offset_mins()`); `SystemClock`, `FixedClock` (settable, advanceable).
- `IdGenerator`: ms-timestamp ids, strictly increasing, +1 ms on collision (also checks the table).
- `AppError { kind, message, details }` with kinds from ARCHITECTURE §5; `thiserror`; `Result<T>` alias.
**Tests:** id monotonicity under a fixed clock; error serialisation.
**Done when:** `cargo nextest run -p jade-core` green.
**Commit:** `feat(core): primitives, clock, errors (P01.01)`

### P01.02 — Database schema, collation, migrations
**Read:** ANALYSIS §3.1; ADR-0002, ADR-0008.
**Do:**
- SQL for all tables in ANALYSIS §3.1 + indices + `app_meta(key, value)`. Config blobs as JSON text.
- Register a `unicase` collation (Unicode case-folding comparison) on every connection.
- Pragmas: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON` (where used), `temp_store=MEMORY`, sensible `cache_size`.
- Migration runner: ordered SQL files in `crates/core/src/storage/migrations/`, version in `app_meta`.
- `Collection::create(path, clock)` / `open` / `close()` (no in-place downgrade: STUB-CLOSE-DOWNGRADE, CCR-CLOSE-NO-DOWNGRADE); `crt` = creation time; `col` row with `ver=18`.
**Tests:** create → close → open round-trip; collation makes `'Ä' = 'ä'` match; migration idempotence.
**Commit:** `feat(core): schema, collation, migrations (P01.02)`

### P01.03 — Config store
**Read:** ANALYSIS §3.5.
**Do:** `ConfigKey` enum with JSON key names (`rollover`, `collapseTime`, `curDeck`, `curModel`, `nextPos`, `newSpread`, `creationOffset`, `localOffset`, `schedVer`, `sched2021`, `timeLim`, `sortType`, `sortBackwards`, `addToCur`, `lastUnburied`, `backups`) and `BoolKey` (`fsrs`, `newCardsIgnoreReviewLimit`, `applyAllParentLimits`, `loadBalancerEnabled`, `fsrsShortTermWithStepsEnabled`, …). Typed getters with the documented defaults (rollover 4, learn-ahead 1200 s, backups 12/10/9/30 min). Setting a value marks `usn=-1`, `mtime`.
**Tests:** defaults when missing; invalid JSON falls back to default.
**Commit:** `feat(core): typed config store (P01.03)`

### P01.04 — Decks
**Read:** ANALYSIS §2 (Deck), §3.7.
**Do:**
- `Deck { id, name: NativeDeckName, mtime, usn, common: DeckCommon, kind: Normal(NormalDeck) | Filtered(FilteredDeck) }` with all fields from §3.7.
- Name rules: `::` in the API ↔ `\x1f` in storage; trim components, collapse empty components, forbid empty names; unicase uniqueness (append `+` on clash, like Anki).
- Ops: add (auto-create missing parents), rename (moves children), reparent (drag & drop), remove (with cards → move or delete; graves), get tree (sorted, unicase), `Default` deck id 1 (cannot be deleted; re-created if missing).
- Daily counters in `common` reset when `last_day_studied != today`.
**Tests:** hierarchy creation, rename with children, uniqueness, counter reset.
**Commit:** `feat(core): decks (P01.04)`

### P01.05 — Deck option presets
**Read:** ANALYSIS §3.6.
**Do:** `DeckConfig { id, name, mtime, usn, inner: DeckConfigInner }` with every field and default from §3.6 (incl. FSRS fields, easy days, per-deck overrides on `NormalDeck`). CRUD; preset 1 "Default" undeletable; deleting a preset moves its decks to preset 1. Helper `config_for_deck(deck_id)` (filtered decks resolve via home deck when needed).
**Tests:** defaults exactly as §3.6 (snapshot); delete fallback.
**Commit:** `feat(core): deck option presets (P01.05)`

### P01.06 — Note type storage
**Read:** ANALYSIS §11.1–11.3.
**Do:** `Notetype { id, name, mtime, usn, config, fields: Vec<NoteField>, templates: Vec<CardTemplate> }` stored across `notetypes/fields/templates` tables; unicase-unique names; field/template ords contiguous; load/save; `kind` normal/cloze. (Schema-changing *operations* come in P02.08.)
**Tests:** save/load round-trip; name uniqueness.
**Commit:** `feat(core): note type storage (P01.06)`

### P01.07 — Notes and cards storage
**Read:** ANALYSIS §3.2, §3.3.
**Do:**
- `Note { id, guid, notetype_id, mtime, usn, tags: Vec<String>, fields: Vec<String>, sort_field, checksum }`; `\x1f` join/split; tags stored padded `" a b "`; base-91 GUID generator (alphabet in §3.2).
- `Card` with every column; `CardType`, `CardQueue` enums with the exact integer values; `CardData` JSON (`pos, s, d, dr, decay, lrt, cd`) with tolerant parsing (invalid values → None) and omission of unset keys.
- Raw CRUD (no card generation yet). Checksum helper per §3.2 (SHA-1 → first 4 bytes BE) — the HTML-strip function can be a simple placeholder until P02.01.
**Tests:** enum values; CardData JSON round-trip and invalid input; tags padding.
**Commit:** `feat(core): notes and cards storage (P01.07)`

### P01.08 — Tags registry
**Do:** `tags` table maintained when notes are saved; unicase; hierarchy `a::b`; ops: rename (incl. children, updating notes), reparent, remove (from notes), clear unused, set collapsed; `marked` and `leech` are ordinary tags.
**Tests:** rename parent renames children in notes; case-insensitive matching.
**Commit:** `feat(core): tag registry (P01.08)`

### P01.09 — Revlog and graves
**Read:** ANALYSIS §3.4, §2 (Graves).
**Do:** `RevlogEntry` (all fields, `RevlogReviewKind` 0–5, ivl sign convention helpers `interval_secs()`); insert/query by card. Graves written on deleting cards/notes/decks (`oid`, `type` 0 card / 1 note / 2 deck, `usn=-1`). Deleting a note deletes its cards (both graved).
**Tests:** cascade delete creates graves; ivl sign helpers.
**Commit:** `feat(core): revlog and graves (P01.09)`

### P01.10 — Operations, undo/redo and OpChanges
**Read:** ADR-0003; ANALYSIS §21.
**Do:**
- `col.transact(op: Op, f)` → begins a transaction, runs `f`, records every row-level change (table, before, after) in an `UndoableChange` list, commits, pushes onto the undo stack (max 30), returns `OpOutput<T> { output, changes: OpChanges }`.
- Storage writes go through helpers that record changes automatically (so no op can forget undo).
- `undo()` / `redo()` apply the inverse and return `OpChanges` + the op's label ("Answer Card", "Edit Note"…).
- Any non-undoable op (e.g. full sync, import with backup) clears the stack.
**Tests:** add/edit/delete note undo/redo restores rows byte-for-byte; failing closure rolls back and records nothing.
**Commit:** `feat(core): transactional ops with undo and change sets (P01.10)`

### P01.11 — Developer CLI
**Do:** `jade-cli` subcommands: `new <path>`, `info <path>` (counts per table, schema version, crt), `dump <path> <table> [--limit]`, `sql <path> "<query>"` (read-only). Uses `jade-core` only.
**Done when:** you can create and inspect a collection from the terminal.
**Commit:** `feat(cli): developer CLI (P01.11)`
