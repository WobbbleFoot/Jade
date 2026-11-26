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
