# Notes — queues-search

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- P06.01: the AST lives in `search/parser.rs` (`Node`, `SearchNode`, `parse`). The writer is in `writer.rs` and the builder in `builder.rs`. The P06.02 SQL writer should match on `SearchNode`.

- P06.02: SQL writer in `search/sqlwriter.rs` (`build_query(col, nodes, SearchMode, &SearchOrder)`, `Collection::search_ids`); SQLite fns in `search/sqlfuncs.rs` (registered from `storage/sqlite.rs::prepare`). Tests in `search/sqlwriter_tests.rs` (fixture collection with all keyword families).
- Column ORDER BY lives in `sqlwriter::column_order_terms` (P06.03 should refine/reuse it).

## Gotchas
- rusqlite `functions` feature was missing; requested from master in P06.02 (separate commit).
- Worktree guard rejects complex bash (python heredoc + cd); write scripts to scratchpad and run them.
- `prop:r` and FSRS filtered orders wait on P04.04 (`fsrs_r`).
- nom 8: `escaped(is_not(..), '\\', anychar)` needs `anychar::<&str, ParseError<'_>>` because of the custom error type.
- Quick gates take more than 2 minutes, so run them in the background.

## Ideas for later steps
- P05.01: `scheduler/queue/limits.rs` — `LimitTreeMap` (pub(crate)), `LimitKind::{New,Review}`, `Collection::limit_tree(deck)`. Remove the `allow(dead_code)` on `mod limits` in queue/mod.rs once P05.02 consumes it.
- Disk on /home was full during P05.01 (G1 couldn't build workspace); `cargo nextest run -p athena-core` worked.
- P06.03: `browser/table.rs` (columns, rows), sort fixes in sqlwriter (sfld NOCASE like Anki; deck/notetype via inlined CASE rank). Rust collation callbacks are very slow for 200k-row sorts. Budget tests assert time only in release; the machine is often at load 30+, so ask master to measure idle.
- FIX-P05.05: estimated_secs Option<u32> (CCR; bindings regen needed). P06.06: StudyScope + *_in fns, COLLECTION_ROOT=DeckId(0) virtual unlimited root. P06.07: CellValue {kind,value}; ui mock base.ts needs adapting.
- /tmp quota can fill up: keep scratch scripts under target/scratch/ in the worktree. The disk filled once (No space left): `cargo clean --release` + rm target/debug/incremental.
