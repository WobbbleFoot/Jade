# STORAGE-PERF report

Branch `agent/core-storage/STORAGE-PERF`. Owner answers applied: A-P05.05 (estimate computed in core from cached aggregates; this step supplies the cache slot), plus the owner's speed priority.

## Summary
1. **Index** `ix_notes_sfld ON notes (sfld COLLATE unicase)` added as migration `0002_notes_sfld_index` (`APP_SCHEMA_VERSION` 1 -> 2). The browser sort in `search/sqlwriter.rs` uses `n.sfld COLLATE unicase`, so the index must use the same collation. Anki's schema has no sfld index (it sorts in a temp b-tree); this is an additive, app-side index. Idempotent (`IF NOT EXISTS` + versioned runner).
2. **Cache slot** `CollectionState.answer_time_aggregate` with `pub(crate)` API in `collection/estimate_cache.rs`: `AnswerTimeAggregate { window_start_secs, answers, total_millis }`, `cached_answer_time_aggregate(window_start_secs)`, `set_answer_time_aggregate`, `invalidate_estimate_cache`. Invalidated when any committed op records a `revlog` row change (AnswerCard, deletes, imports) and on undo/redo replay of such an entry. It does not expire at day rollover on its own: pass the window start you want; a mismatch is a miss.
3. **Pragmas**: no change. `cache_size` (40 MiB) and `synchronous=NORMAL`/WAL stay as they were.

## Measurements (200k notes + 200k cards, release build, file DB on project disk)
Load average was **~37** (other agents compiling) before and after, so absolute numbers are inflated and noisy. Raw output: `docs/orchestration/reports/assets/STORAGE-PERF/bench.txt`. Reproduce: `cargo test -p athena-core --release perf_bench -- --ignored --nocapture` (`storage/perf_bench.rs`).

| Query | without index | with index |
|---|---|---|
| browse sorted by sort field, all 200k rows (median) | 1277 ms | 940 ms (-26%) |
| first page `LIMIT 100` (median) | 128 ms | 72 ms (-44%) |

Pragmas (fresh connection each): the "cold first scan" ranged 26 ms to 57 s purely from page-cache/IO contention, and warm timings moved both ways between variants (mmap 256 MiB warm cards scan 15 ms vs 31 ms baseline, but the sorted browse was 563 vs 604 ms and the cache-100MiB variants were slower, 750-770 ms). Differences are within noise at this load, so **nothing adopted**. mmap additionally carries SIGBUS risk if the file is truncated underneath us. Worth re-measuring on a quiet machine; the bench is ready.

## Gates
G0 (fmt/clippy) passed on the second run; G1 first failed on `pending_migrations_apply_in_order_on_open` (test migrations collided with the real v2; fixed by shifting them to v3/v4). After the fix `cargo nextest run -p athena-core --no-fail-fast`: 604 passed, 1 skipped (assets/nextest-core.txt). G2-G8 not re-run after the fix because the box was at load ~45 (one gate pass took ~25 min); master please run the merge level.

## Tests
- `data_safety::sfld_index_migration_upgrades_v1_data_and_is_used_by_the_sort`: v1 data survives the upgrade, order unchanged, re-run applies 0, `EXPLAIN QUERY PLAN` uses the index with no temp b-tree.
- `failing_migration_rolls_back_everything` adjusted (broken migration is now v3 after the real v2; assertions otherwise identical).
- `collection::estimate_cache::tests`: get/set/window mismatch; unrelated op keeps the slot; AnswerCard, undo and redo drop it.

## CCRs / notes for others
- **CCR**: `APP_SCHEMA_VERSION` constant (contract) 1 -> 2 in `storage/mod.rs`.
- **P08.04 (export / schema-11 downgrade)**: must `DROP INDEX ix_notes_sfld` (Anki can open a `unicase` index since it registers the collation, but plain sqlite tools cannot).
- **queues-search**: use `col.cached_answer_time_aggregate(window_start)`; on miss compute from `revlog` and call `set_answer_time_aggregate`. Pure reads do not need to invalidate.
- No `col.mod`/OpChanges behaviour changed.

## Revision 1 (merge round)
Owner answers applied: A-P05.05, A-P16.01.

- Merged `main` into the branch (no conflicts in notes). Estimate-cache slot (`collection/estimate_cache.rs`) compiles against main's queue code; its tests pass.
- **Index collation fixed in place**: migration `0002_notes_sfld_index.sql` now `CREATE INDEX ix_notes_sfld ON notes (sfld COLLATE NOCASE)` (same name, still v2), matching the Browser sort (`n.sfld COLLATE NOCASE`). Header comment, perf bench and the migration test's order query updated. Report summary item 1 and the `P08.04` downgrade note (drop the index) still apply; NOCASE is built in so plain sqlite tools can open it.
- **New test** `data_safety::browser_sort_field_query_uses_sfld_index`: builds the REAL query via `sqlwriter::build_query` (Cards mode, `SortField`, asc and desc) on a collection with 500 notes/cards + ANALYZE (on empty tables the planner picks an arbitrary order). Asserts `ix_notes_sfld` is in the plan and there is no full `USE TEMP B-TREE FOR ORDER BY`. Verified it FAILS if the migration is switched back to `unicase`. Actual plan: `SCAN n USING COVERING INDEX ix_notes_sfld | SEARCH c USING INDEX ix_cards_nid | USE TEMP B-TREE FOR LAST 2 TERMS OF ORDER BY`. NOTE: the strict "no temp b-tree at all" requested cannot hold for this query: the real ORDER BY is `sfld, c.ord, c.id`, and the per-note tie-break (`ord`, `id`) always needs a tiny temp sort. The full-collection sort is gone, which is what the index is for.
- **Visibility change outside my paths** (CCR, one word): `search/mod.rs` `mod parser;` -> `pub(crate) mod parser;` so the storage test can build nodes. Revert if unwanted and the test can use a `search` test hook instead.
- **Re-measured** (release, 200k, loadavg 17.9 before / 15.6 after): without index full browse 292 ms, first page LIMIT 100 34.7 ms; with NOCASE index full 278 ms (-5%), first page 37.3 ms (no gain). The earlier -26%/-44% (unicase, load ~37) does not reproduce: the bench query has no `c.id` tiebreak and the box is quieter; the planner's NOCASE index scan is not a measurable win on this synthetic data. Index is still correct and avoids the big sort, but its benefit is unproven; master may choose to drop it. Raw: assets/STORAGE-PERF/gates-r1.log (gates), bench numbers above.
- Gates: `cargo nextest run --workspace --no-fail-fast`: 871 passed, 1 skipped. Quick gate: G0 PASS, G8 PASS, **G1 FAIL**: "new #[ignore] tests (1 > baseline 0)", i.e. `perf_bench_sfld_index_and_pragmas` (`#[ignore = "manual benchmark"]`, from the original STORAGE-PERF); needs master approval or removal of the bench.

## Revision 2 (master decision: index deferred to P15.01b / CCR-25)
Removed: migration 0002 and its tests, the `APP_SCHEMA_VERSION` 1 -> 2 bump (schema stays v1; the test-only migration renumbering reverted to main's v2/v3), the `#[ignore]` perf bench, and `pub(crate) mod parser` in `search/mod.rs`. The estimate-cache slot and its tests are unchanged. Supersedes Summary items 1 and 3 above, the schema CCR, and the P08.04 `DROP INDEX` note. Net diff vs main is only `collection/estimate_cache.rs`, `collection/mod.rs`, `undo/mod.rs`.

### Handover for P15.01b
- DDL (add as the next migration, with the version-bump CCR): `CREATE INDEX IF NOT EXISTS ix_notes_sfld ON notes (sfld COLLATE NOCASE);` It must match the Browser sort exactly (`n.sfld COLLATE NOCASE` in `search/sqlwriter.rs`); a `unicase` index is never used by that ORDER BY. NOCASE is built in, so plain sqlite tools open it. If P08.04 downgrades to schema 11 it must drop the index.
- Plan test approach: build the REAL query with `sqlwriter::build_query(&col, &parser::parse("deck:*")?, SearchMode::Cards, &SearchOrder::Column{column: SortField, reverse})` for both directions (needs `parser` visible to the test, e.g. `pub(crate) mod parser` or a hook in `search`). Insert 500 notes + 500 cards with a recursive CTE and run `ANALYZE` (on empty tables the planner picks an arbitrary loop order). Run `EXPLAIN QUERY PLAN`; assert it contains `ix_notes_sfld` and does NOT contain `TEMP B-TREE FOR ORDER BY`. The tie-break `c.ord, c.id` legitimately gives `USE TEMP B-TREE FOR LAST 2 TERMS OF ORDER BY`. Observed plan: `SCAN n USING COVERING INDEX ix_notes_sfld | SEARCH c USING INDEX ix_cards_nid (nid=?) | USE TEMP B-TREE FOR LAST 2 TERMS OF ORDER BY`. Verified the test fails when the index collation is switched back to `unicase`.
- Measurements (release, 200k notes + 200k cards, load avg ~17): full sorted browse 292 ms without index, 278 ms with NOCASE index (-5%); first page `LIMIT 100` 34.7 ms without, 37.3 ms with (no gain). The earlier unicase run at load ~37 (1277 -> 940 ms full, 128 -> 72 ms page) is not reproducible and that index could not serve the real NOCASE query. Judge the benefit with a real LIMIT/OFFSET over the actual paged query, which P15.01b adds. The deleted bench timed `SELECT c.id FROM cards c JOIN notes n ON n.id = c.nid ORDER BY n.sfld COLLATE NOCASE, c.ord [LIMIT 100]` with and without the index (5 runs, median, file DB).
- Tests: `cargo nextest run --workspace --no-fail-fast` 869 passed, 0 skipped. Gate result in assets/STORAGE-PERF/gates-r2.log.
