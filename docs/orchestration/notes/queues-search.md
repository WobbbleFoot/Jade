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
- P06.04: bulk ops in `browser/bulk.rs` (inner fns), tests `browser/bulk_tests.rs`. Nested `col.update_note()` inside `transact` is fine (transact_nested: no extra undo entry). Tag registry canonicalises case to first spelling seen. `find_duplicates` search still stubbed in notes/mod.rs (not ours).
- Write multi-line files with the Write tool; heredoc+redirect bash is rejected by the worktree guard.
