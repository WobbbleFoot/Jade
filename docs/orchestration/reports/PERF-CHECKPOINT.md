# PERF-CHECKPOINT: a background PASSIVE checkpointer; commits never checkpoint (core-storage)

STATUS: **PARTIAL.** Code, tests and gates are done. The timing is not: `QUIET SLOT NEEDED: 200k answer-latency + WAL + backup-lock probe before/after, ~15 min`.

Branch `agent/core-storage/PERF-CHECKPOINT`, base main@4368144a (equal to `main`, no fast-forward needed). Commits: 7479d424 (red tests and stub), 772dfa5b (implementation), the rustfmt commit, d3cd1ef8 (probe, notes, handoff), and the one with this report. Plan: `docs/orchestration/plans/PERF-CHECKPOINT.md`, master answers 1-5. Skills loaded: m07-concurrency, sql-queries, m10-performance. Owner answers read: A-P16.01, A-Q6, A-ANKI-REF, A-NAME-JADE, A-FIX-IMPORT-1 (none changes this step; the restore guard is untouched).

## Summary
- Every connection now sets `wal_autocheckpoint = 10000` (a backstop; commits do not checkpoint in normal use) and `journal_size_limit = 4 MiB`.
- New `storage/checkpointer.rs`: a core-owned `std::thread` ("athena-checkpointer") per file-backed collection. Every 500 ms it looks at `<db>-wal` (no query on the collection connection, so no collection-lock contention) and runs a pass when the file is larger than a reset leaves behind (> 4 MiB), or has changed and been quiet for 2 s. A pass opens its own connection (`READ_WRITE`, never creates the file, busy timeout 0), runs `wal_checkpoint(PASSIVE)` and closes it explicitly. An unchanged WAL (same length and mtime) is not checkpointed twice; an unfinished pass (a pinned reader) retries after 2 s. Errors are ignored (the next poll retries); no `unwrap`, no panic path; `Instant` is the only clock.
- Lifecycle: the `checkpointer` field is the first field of `SqliteStorage` (dropped before the connection); `SqliteStorage::close` stops and joins it (Condvar wake, immediate) before the `FULL` checkpoint; `Drop for Checkpointer` joins on every other path (the sync full-swap `old.close()`, tests, an in-memory collection has none). A pass in flight finishes first (milliseconds).
- Unchanged: `checkpoint_truncate`, `FULL` at close and before a full upload, `synchronous = NORMAL`, every public signature. No CCR.

## Deviations and decisions (logged as they happened)
1. **Backstop deviation from the audit (master answer 1, recorded as asked).** The audit (§2.3) proposed `wal_autocheckpoint = 0`. I set **10000 pages (about 41 MiB) plus `journal_size_limit` 4 MiB**, so a failed or stopped thread (spawn failure, a pinned reader, a huge import) can never grow the WAL without bound, while a normal commit still never reaches it (the thread runs long before).
2. **Size trigger = "WAL file > 4 MiB", not "backlog >= 1000 pages" as the plan text said.** A PASSIVE pass never shrinks the WAL file: it keeps its high-water length and the next writer reuses it from the start, so file length cannot show a backlog. With `journal_size_limit` the file is truncated to 4 MiB on the first commit after a complete pass, so "longer than 4 MiB" really means "grew past what a reset keeps" (a big write, or a reader holding the tail). A "1000 pages" test on length would be true all the time after warm-up (4 MiB is about 1018 frames). Change detection is length plus mtime of the WAL (mtime is read from the file system, never compared with the wall clock). Idle trigger and "no repeat on an unchanged WAL" are as planned.
3. **File-system granularity risk.** If two commits land inside one mtime tick with an equal length, the second is missed until the next change; the only cost is a few unflushed frames. Noted, not worked around.
4. **Test seam:** `NoCheckpointer` (a thread-local, `cfg(test)`) keeps `open_file` from starting the thread so tests can look at the WAL; `Checkpointer::spawn_observed` reports passes on a channel so the one real-thread test waits on the channel instead of sleeping. `SqliteStorage::stop_checkpointer_for_bench` (`cfg(test)`) is the probe's "before" baseline.
5. No backup pause hook (master answer 3): the flag is added only if the quiet-slot probe prints `checkpoint_busy=true`.
6. ADR-0008 line: for the master at merge (answer 4).
7. The sandbox accepted a `python3 -I` heredoc for two multi-replace edits (`storage/mod.rs`, `storage/sqlite.rs`); everything else used Edit/Write. Nothing was refused.

## Tests (red first)
`storage/checkpoint_data_safety.rs` (the name contains `data_safety`, so G3 runs it). It was written against a stub (types only, no behaviour) and failed 15 of 17 first (`7479d424`: the 2 that passed were the in-memory and the empty-WAL trigger case); all 17 pass on the implementation. No test sleeps.
1. `commits_never_checkpoint_even_past_a_thousand_pages`: thread off, WAL grown past 1500 frames, the main file's length is unchanged (with the old default it grows).
2. `file_connection_sets_the_checkpoint_pragmas`: `wal_autocheckpoint` 10000, `journal_size_limit` 4 MiB.
3. `run_once_flushes_the_wal_and_the_next_commit_trims_the_file`: a WAL beyond the limit; one pass is complete, pages reach the main file, the next commit leaves the WAL file at most 4 MiB.
4. Trigger rules on synthetic `Instant`s (`trigger_ignores_a_missing_or_empty_wal`, `..._fires_at_once_when_the_wal_outgrows_a_reset_file`, `..._after_two_idle_seconds_and_a_change_restarts_the_wait`, `..._does_not_repeat_on_an_unchanged_wal`, `..._retries_an_incomplete_pass_only_after_the_pause`) plus `poll_once_reads_the_real_wal_and_runs_a_pass_only_when_the_trigger_fires` (real file, synthetic time).
5. `concurrent_passes_keep_every_commit_and_the_file_intact`: a thread runs `run_once` in a loop while 150 `add_deck` ops and 6 undos run; no pass fails, `integrity_check` ok, undo still works after, a reopen has the same deck count and passes `integrity_check`.
6. `a_pinning_reader_does_not_block_the_pass_or_the_writer`: the pass returns at once, not complete, `busy = 0`; commits continue; after the reader ends the next pass is complete.
7. `backup_truncate_succeeds_on_the_first_attempt_after_a_pass`: busy timeout 0, `wal_checkpoint(TRUNCATE)` returns 0, the WAL is empty; `checkpoint_truncate` then succeeds.
8. Lifecycle: `a_file_collection_runs_a_checkpointer_and_close_joins_it`, `dropping_a_collection_joins_the_checkpointer_and_frees_the_files` (close and drop, reopen of the same path as the sync swap does, `remove_dir_all` of the folder succeeds = the Windows file-deletion case; a `Weak` of the shared state proves the join), `an_in_memory_collection_has_no_checkpointer`, `the_thread_runs_a_pass_by_itself_and_stop_is_idempotent` (waits on the channel).
9. `passes_leak_neither_statements_nor_handles`: 300 passes, each closes its connection explicitly (an unfinalized statement would be a `close` error), then close and `remove_dir_all`.
Also green: the whole of `athena-core` (1017 lib + 20 `it`, including `data_safety_kill_*`, with the thread running) and `perf_bench_answer_probe_runs_at_small_scale` (the probe's code path, untimed).

## Gate lines
- `just check-fast`: OK, 1038 tests passed, 3 skipped (after the probe commit).
- **Quick gate at the final commit** (`tools/gates/run.sh --level quick --paths "crates/core/src/storage crates/core/src/backup/perf_bench.rs"`): G0 PASS (9 s) - **G1 FAIL: "new #[ignore] tests (3 > baseline 2) - needs a master-approved reason"** (11 s) - G8 PASS. The only failure is the count of `#[ignore]` tests: the probe `perf_bench_answer_latency_wal_and_backup_lock` is a third benchmark (like the existing `perf_bench_backup_lock_time` and the storage-perf bench, it must be `--release --ignored`, 10 to 15 minutes). No test was weakened; the rest of G1 passed at the same tree (check-fast: 1038 passed). **Request: approve the ignore baseline 2 -> 3** (the master owns the baseline), or tell me to fold the probe into an env-gated test instead.
- Quick gate at the implementation commit: G0 PASS (177 s) - G1 PASS rust 1037 - G8 PASS.
- Merge-level `--only G1,G3`: **G1 PASS rust 1402 (221 s) - G3 PASS 75 data_safety tests (6 s)**.
- Not run: G2/G4/G5/G6/G7 (not in scope of a storage-internal change; no contract, binding or UI change).

## Measurements: NOT TAKEN (waiting for the quiet slot)
QUIET SLOT NEEDED: 200k answer-latency + WAL + backup-lock probe before/after, ~15 min. I did not time anything, as instructed.
- Probe: `backup/perf_bench.rs::perf_bench_answer_latency_wal_and_backup_lock` (ignored). It builds one 200k-card collection, closes it, copies it twice, and measures the old settings (thread stopped, `wal_autocheckpoint = 1000`, no size limit) on one copy and the new on the other. Per session: 500 `answer_card` timings (max, p99, mean, count over 10 ms), one big write (`UPDATE cards SET mod = mod + 1`) and the first answer after it, the WAL size when a backup starts, the backup lock time and whether it came back `checkpointBusy`.
- Command: `ATHENA_HEAVY_CASES=full cargo test -p athena-core --release --lib perf_bench_answer -- --ignored --nocapture` (about 1 release build plus the fill, 10 to 15 minutes alone). `ATHENA_BENCH_PACE_MS=2100` runs the paced variant (idle trigger between answers, like real use); the default 0 is the worst case (size trigger alone). Also `perf_bench_backup_lock_time` once for the unchanged 25-28 ms lock figure.
- Targets: answer max/p99 under 10 ms, a first-answer-after-big-write with no 0.5-1.9 s stall, a small WAL at backup, `checkpoint_busy=false`.

## Follow-ups / requests
- Master: ADR-0008 line (backstop, size limit, thread). Nothing for contracts.
- If the probe shows `checkpoint_busy=true`: add the "pause the thread while a backup starts" flag (answer 3). Not built.
- Not covered: another process writing the same collection file (the app opens a profile once); the Windows delete case is tested on Linux by the same sequence, native CI on main covers Windows.
