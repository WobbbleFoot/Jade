# PERF-CHECKPOINT: a background PASSIVE checkpointer; commits never checkpoint (core-storage)

STATUS: **R1 proof run: 7 of 8, not 8 of 8.** The pause removed `checkpointBusy` (0 of 8 runs; it was 5 of 8 before), but one run failed the bench's own 1000 ms lock budget (1049 ms), and the lock time is bimodal (22-24 ms in 3 runs, 750-1049 ms in 5). The re-probe is not "unchanged": 1 answer over 10 ms, max 17.65 ms (see "R1 proof" below). Round 0 result for answers stands in the 500-answer runs of round 0 (max 5-6 ms), but the one re-probe at load ~2.4 did not reproduce it.

## Review round 1 (master, PERF-CHECKPOINT-R1.md): the backup pauses the checkpointer
Finding 1 (blocking): a backup right after a huge commit lost to our own multi-second PASSIVE pass (`checkpointBusy`, 5 of 8 runs on ext4). Fix, as asked, no new public API:
- `SqliteStorage::checkpoint_truncate` (so every caller: `start_backup`, tests) takes a `Pause` guard right after its transaction check. `Pause::new` bumps a pause count, then, while a pass is registered, calls the pass connection's rusqlite `InterruptHandle::interrupt()` and waits on a `Condvar` (`pass_done`) in 5 ms slices, up to `PAUSE_WAIT` = 2 s. The interrupt is re-sent each slice because one sent just before the statement starts is lost (SQLite clears it at statement start); a checkpoint honours it between frames, keeps the progress made, and releases the checkpoint lock. Drop resumes (count back down, thread notified), so success, `transactionOpen`, `checkpointBusy` and any `?` all resume. Pauses nest.
- The thread side (`run_once_with`): a pass registers its interrupt handle right before its checkpoint statement and unregisters right after (a `PassGuard`); it does not start while paused or stopping (`begin_pass` returns `None`, the pass returns `Conflict("paused")`, and the trigger retries after its 2 s pause). The poll loop does nothing while paused, and the trigger keeps its state, so the pass it wanted runs right after the resume. `Shared` now holds one `Mutex<State { stop, pauses, pass }>` plus the `wake` and `pass_done` Condvars.
- Deadlock analysis: the pause holds the state mutex only while it interrupts and between waits (a `Condvar` wait releases it); `interrupt()` takes rusqlite's db lock, which the pass thread takes only in `close()` after its `PassGuard` dropped (no cycle, and it is a no-op on a closed connection); `Pause` owns an `Arc<Shared>` so it can outlive the checkpointer; `stop` wins over a pause (no new pass can register); the wait is bounded. After the deadline the backup's own bounded TRUNCATE retry and `checkpointBusy` still apply.
- Tests (red first: the 3 that can fail on a stub failed, commit `test(storage): ... R1 red tests`): (a) `pause_interrupts_an_in_flight_pass_and_waits_for_it_to_end` (an endless query on a registered "pass" can only end by the interrupt; a watchdog ends it after 20 s and fails the test), `a_backup_during_a_real_pass_needs_one_truncate_attempt` (real thread, real pass, `checkpoint_truncate_counted() == 1`; a regression guard, a pass that already finished also passes it); (b) `the_checkpointer_resumes_after_every_backup_outcome` (success, `transactionOpen`, `checkpointBusy`); (c) `pause_stop_close_and_drop_cannot_deadlock` (pause then `close`, pause then `drop`, pause then `stop`, a pause after the stop); plus `a_paused_checkpointer_runs_no_pass_and_pauses_nest`; (d) the original 17 stay green: 22 `checkpoint_data_safety` tests, repeated 6 times without a flake. `just check-fast`: 1043 passed, 3 skipped.
- No sleeps in tests (channels, `Weak`, synthetic `Instant`); the 5 ms slices are production code.
- Finding 3 (known limit, idle trigger stays at 2 s): the paced 2.1 s run (60 answers, max 10.5 ms, one answer over 10 ms, mean 1.17 ms against 0.43) is an adversarial alignment of pass and answer; any idle value collides with some study pace. Documented here, not changed.
- Finding 4 (env knobs kept): `ATHENA_BENCH_PACE_MS`, `ATHENA_BENCH_ANSWERS`, `ATHENA_BENCH_SETTLE_MS` (probe in `backup/perf_bench.rs`). **Timing only means something with `TMPDIR` on a real disk** (this machine's `/tmp` is tmpfs, where fsync is free and no stall shows); the probe's module comment says so too.
- Setup note: `tools/agent-target.sh` does not exist on my base (main@4368144a), so I used the worktree's default `target/` and never set `CARGO_TARGET_DIR`.
- Proof: see "R1 proof" directly below (run in the quiet slot, 2026-11-30, branch `agent/core-storage/PERF-CHECKPOINT-r1`, no Rust file changed since e3a89036).

### R1 proof (quiet slot, ext4 `TMPDIR=/home/wobbblefoot/.cache/athena-perf-checkpoint`, `ATHENA_HEAVY_CASES=full`, release)
`perf_bench_backup_lock_time` x 8, each run once, none repeated; the budget in the test is lock under 1000 ms. Raw output of every run was kept while the runs lasted; run 1's failure is quoted below.

| Run | Start (UTC) | uptime load at start (1 min) | Result | lock ms | checkpointBusy |
|---|---|---|---|---|---|
| 1 | 17:33:37 | 1.46 | **FAIL** (`lock held 1049 ms at 200000 cards`, perf_bench.rs:154) | 1049 | no |
| 2 | 17:34:05 | 1.98 | pass | 23 | no |
| 3 | 17:34:32 | 2.53 | pass | 24 | no |
| 4 | 17:35:00 | 2.82 | pass | 22 | no |
| 5 | 17:35:28 | 2.72 | pass | 782 | no |
| 6 | 17:35:55 | 2.65 | pass | 848 | no |
| 7 | 17:36:23 | 2.57 | pass | 750 | no |
| 8 | 17:36:51 | 2.41 | pass | 898 | no |

Real count: **7 of 8 pass, 1 of 8 fails** (the 1000 ms budget, not `checkpointBusy`). The coordinator's load check (below 2) was met for the first run only (1.46); the load was 2.0-2.8 for runs 2-8, which my own runs raised (the 1-minute average includes them). The `date -u` and `uptime` of every run end are in the scratchpad `summary.txt` (not committed); the starts are above.

Failed-run output (run 1): `perf_bench backup cards=200000 lock_ms=1049 job_ms=12723 job_peak_rss_mib=311 live_ms=12602 live_peak_rss_mib=282 colpkg_mib=8`, then `lock held 1049 ms at 200000 cards`.

What it shows about the pause:
- The pause does its job: no run hit `checkpointBusy` and none needed a second TRUNCATE attempt to fail (5 of 8 failed that way before the fix). A backup no longer queues behind our pass.
- The remaining failure is a different thing: the lock time is bimodal, 22-24 ms in 3 runs (the checkpoint backlog was already flushed, so TRUNCATE had nothing to do) against 750-1049 ms in 5 runs (the TRUNCATE flushed the backlog itself, under the collection lock). Before the fix the "pass had not started yet" case measured 414-547 ms; now it is 750-1049 ms, and the 1000 ms budget sits inside that spread.
- I did NOT instrument the pause, so I cannot say from this data whether the 2 s `PAUSE_WAIT` expired in any run or whether the interrupt was honoured at once. A hypothesis, not a finding: an interrupted pass has already written part of the backlog into the main file without the fsync the pass would have done at its end, so the backup's TRUNCATE has to sync that too, which would explain 750-1049 against 414-547 ms. I cannot name the cause, so per the brief I changed no code and wrote no test.
- Options for the master (not built): (1) let the pause wait for a pass that is near its end instead of interrupting it, (2) count the lock budget from after the TRUNCATE (the lock the user feels is the copy, not the flush), or (3) instrument the pause (time spent waiting, whether the deadline hit, WAL frames left at TRUNCATE) and re-run 8 in a quiet slot to name the cause before changing anything.

500-answer ext4 re-probe (`perf_bench_answer`, 17:37:18 UTC, load 2.41): 
| | answers | max ms | p99 ms | mean ms | over 10 ms | big write ms | first answer after it ms | backup lock ms | checkpoint_busy |
|---|---|---|---|---|---|---|---|---|---|
| before (old settings, same run) | 500 | 638.75 | 54.49 | 2.244 | 10 | 357.6 | 9.20 | 36 | false |
| after (checkpointer + pause) | 500 | **17.65** | 0.39 | 0.270 | **1** | 87.3 | 0.26 | **864** | false |

Not "unchanged from the earlier probe": the earlier runs had max 5.5-5.8 ms and none over 10 ms; this one had one answer at 17.65 ms. p99 and mean are the same as before (0.39 against 0.38-0.43; 0.27 against 0.24). The machine load was 2.3-2.8 for the whole proof (the earlier probe ran at 0.8-1.0), and a single one-off outlier is consistent with that, but I have a single run and cannot tell load from a real regression. Not repeated, as the brief says. The probe's backup lock after the big write with no settle is 864 ms (earlier probe: 505 ms): the same bimodal-high value as the lock-time bench.

Cache directory deleted afterwards. No code changed in this round.
- Gate lines for R1 (commit 50fda50a plus a comment-only edit): `just check-fast` OK, 1043 passed, 3 skipped. Quick gate: G0 PASS (64 s) - **G1 FAIL only on "new #[ignore] tests (3 > baseline 2)"** (24 s; approved by the master, baseline applied at integration; the tests themselves passed in check-fast) - G8 PASS (4 s).

(The sections below are from round 0 and are kept as they were, apart from the finding, which round 1 answers.)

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

## Measurements (200k cards, release build, quiet machine)
Probe: `backup/perf_bench.rs::perf_bench_answer_latency_wal_and_backup_lock` (ignored). One 200k collection is built and closed, then copied twice. "before" = the old settings on one copy (thread stopped, `wal_autocheckpoint = 1000`, no size limit); "after" = the new code on the other. Per session: N `answer_card` timings on scattered cards, then one big write (`UPDATE cards SET mod = mod + 1`, a 35 MiB WAL), the first answer after it, then `start_backup`.

**Which disk matters.** `/tmp` is tmpfs here (fsync is free), which hid every stall: runs A and B show no difference on tmpfs. The real numbers use `TMPDIR=/home/wobbblefoot/.cache/athena-perf-checkpoint` on the NVMe ext4 `/home`. This deviates from "temp files under /run/media/.../Cache" (an exfat disk, where fsync cost would not represent the user's machine). The probe first used neighbouring card ids (answers rewrite the same pages, so a checkpoint is cheap); the final probe scatters them.

| Run | Start-end (UTC) | Load (1 min) start / end | Setup |
|---|---|---|---|
| A | 13:22:04 - 13:25:21 | 0.91 / 1.00 | tmpfs, neighbouring ids (includes the release build) |
| B | 13:25:46 - 13:28:37 | 0.74 / 1.02 | tmpfs, scattered ids |
| C | 13:28:53 - 13:28:57 | 0.80 / 0.89 | ext4, 500 answers, no pause before the backup |
| D | 13:29:08 - 13:32:18 | 0.76 / 0.98 | ext4, 500 answers, 3 s settle before the backup |
| E | 13:32:22 - 13:36:43 | 0.98 / 0.11 | ext4, paced 2100 ms, 60 answers, 3 s settle |
| F | 13:36:55 - 13:40:39 | 0.17 / 0.68 | `perf_bench_backup_lock_time` x 8 (see "Finding") |

| Run | | answer max ms | p99 ms | mean ms | over 10 ms | big write ms | first answer after it ms | WAL at backup MiB | backup lock ms | checkpoint_busy |
|---|---|---|---|---|---|---|---|---|---|---|
| A tmpfs | before | 0.59 | 0.44 | 0.202 | 0 | 91.7 | 0.23 | 10.79 | 21 | false |
| A tmpfs | after | 0.34 | 0.26 | 0.208 | 0 | 91.2 | 0.24 | 34.64 | 29 | false |
| B tmpfs | before | 0.90 | 0.86 | 0.211 | 0 | 90.8 | 0.23 | 11.66 | 21 | false |
| B tmpfs | after | 0.50 | 0.36 | 0.216 | 0 | 84.0 | 0.26 | 35.37 | 32 | false |
| **C ext4** | before | **342.90** | **39.05** | 1.383 | **6** | 248.8 | 5.01 | 11.66 | 30 | false |
| **C ext4** | after | **5.80** | **0.38** | 0.239 | **0** | 86.3 | 0.26 | 35.37 | **505** | false |
| D ext4 (3 s settle) | before | 539.73 | 43.15 | 1.886 | 6 | 311.4 | 7.73 | 11.66 | 32 | false |
| D ext4 (3 s settle) | after | 5.48 | 0.43 | 0.241 | 0 | 84.7 | 0.25 | 35.37 | **18** | false |
| E ext4 paced 2100 ms x 60 | before | 5.38 | 5.38 | 0.434 | 0 | 254.1 | 4.83 | 13.34 | 37 | false |
| E ext4 paced 2100 ms x 60 | after | **10.51** | 10.51 | **1.166** | **1** | 85.3 | 0.26 | 10.65 | 16 | false |

Reading:
- **Answers: the goal is met on a real disk.** The old 1000-page autocheckpoint put 6 answers over 10 ms in 500 (max 343 and 540 ms in two runs, p99 39-43 ms, mean 1.4-1.9 ms). With the thread: max 5.5-5.8 ms, p99 under 0.5 ms, none over 10 ms, mean 0.24 ms. The first answer after the big write: 5.0-7.7 ms before, 0.26 ms after. The big write itself is 3 times faster (85 ms against 249-311 ms) because its commit no longer checkpoints.
- **WAL at backup (file length):** 35 MiB after the big write, against 11-13 MiB before. A PASSIVE pass does not shrink the file; the next commit resets it and `journal_size_limit` truncates it to 4 MiB (test 3). What matters for the backup is the unflushed backlog, which runs C and D show.
- **Backup lock:** with 3 s between the big write and the backup (D), 18 ms (the pass had flushed the 35 MiB). With no gap (C), the TRUNCATE flushed the whole backlog under the lock: 505 ms (still under the 1 s budget, 28 times the settled case). Before the change the same case was 30 ms only because the big write's own COMMIT paid for the checkpoint (249 ms inside the write).
- **Paced run E is not better for the thread: max 10.5 ms, one answer over 10 ms, mean 1.17 ms against 0.43 before.** The 2.1 s pace is almost exactly the 2 s idle trigger, so each pass starts as the next answer arrives and the two compete for the disk (the pass fsyncs the main file). It is an adversarial alignment, not the shape of real study (irregular 3-30 s gaps), and only 60 answers were taken (the run takes 4.5 minutes), so the mean is an estimate. It does show the idle pass can cost an answer a few ms when they coincide. I did not change the design; a longer idle (for example 5 s) or a pass that skips while the previous poll saw a change are the options.

## Finding for the master: `checkpointBusy` does happen
Instruction 6 said to stop and report if `checkpoint_busy=true` shows. The answer probe never printed true (all runs false), but `perf_bench_backup_lock_time` (PERF-BACKUP's bench, which backs up straight after its 200k-row fill) **fails 5 times out of 8 on ext4** at `col.start_backup(...).unwrap()` with `Conflict, "the collection is busy; the WAL could not be checkpointed", details.reason = "checkpointBusy"`. It passes on tmpfs (lock 23 ms, as PERF-BACKUP's 25-28 ms) and passes on ext4 only when the pass has not started yet (lock 414-547 ms).
- Cause: the fill is one huge commit; the thread's size trigger starts a pass within 500 ms, which takes seconds on ext4 (hundreds of MiB, fsync). `start_backup`'s TRUNCATE tries 4 x 50 ms and gives up while the pass holds the checkpoint lock.
- No data is at risk: the periodic backup logs "postponed" and retries on the next 5-minute check; the on-close and pre-restore backups already fall back to a live export on any Conflict; `checkpoint_truncate` is unchanged.
- Real-world exposure: a backup tick that lands while a pass flushes a big import (seconds, once).
- Not built, as instructed. Options: a pause flag (the thread skips or waits for a running pass while `start_backup` runs, about 15 lines in `checkpointer.rs` and `sqlite.rs`), or a longer TRUNCATE wait when the busy cause is our own thread. I suggest the flag, as a follow-up dispatch.
- I left `perf_bench_backup_lock_time` unchanged (PERF-BACKUP's code); it needs a settle or an error-tolerant start on a real disk. The new probe has `ATHENA_BENCH_SETTLE_MS`.

## Follow-ups / requests
- Master: ADR-0008 line (backstop, size limit, thread); ignore baseline 2 -> 3 (approved, applied at integration).
- Decide on the backup pause hook above, and on the idle value (see run E).
- Probe knobs (env): `ATHENA_BENCH_PACE_MS`, `ATHENA_BENCH_ANSWERS`, `ATHENA_BENCH_SETTLE_MS`. Run with `TMPDIR` on a real disk, never tmpfs.
- Not covered: another process writing the same collection file (the app opens a profile once); the Windows delete case is tested on Linux by the same sequence, native CI on main covers Windows.
