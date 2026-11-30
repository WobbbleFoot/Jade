# PERF-CHECKPOINT round 2: plan (agent a94e6ce4acb953cda phase 1, 2026-11-30)

The planner's worktree is gone; this file is the plan as the agent sent it. The master's answers are at the end.

PLAN PERF-CHECKPOINT-R2 (read-only; nothing created, edited or run. Base agent/core-storage/PERF-CHECKPOINT-r1 @ a81dc1a7, read with `git show`.)

## 0. Summary
- **The round-1 interrupt probably costs more than it saves.** I quote SQLite's own source below to show it. An interrupted PASSIVE pass keeps none of its progress. The backup's TRUNCATE then redoes the whole flush, under the collection lock. The round-1 comment and report said "keeps the progress made". That is wrong, and the build corrects it.
- **Not yet shown:** that the interrupt explains the 750–1049 ms against 414–547 ms. Load was 1.5–2.8 in the R1 proof and 0.2–0.7 in round 0, so disk noise from other builds is a rival cause. Measure first (section 2).
- **Recommended fix (a):** the backup waits, bounded, for a running pass to finish on its own. It interrupts only after the bound. Round 1's `pause()` and its tests stay byte-identical. No contract change.
- **Fix (b), the wait outside the lock, is the real lock-time fix if the measurement says a single flush alone is too slow.** It needs a caller change in `app/src-tauri/src/profile/periodic.rs` and a new `Collection` API. That is not my path, so it would need your explicit grant.
- **The 17.65 ms answer is very likely not our pass.** The 500-answer window is about 135 ms long. The idle trigger needs 2 s of quiet and the size trigger needs a WAL over 4 MiB, so a pass cannot start in that window. I'd confirm it by counting passes in the window.

## 1. The mechanism, from the code

**What holds the lock.** The call chain, in order:
- `periodic.rs::tick_start` calls `state.with_profile_blocking(|name, backups, col| …)`. That takes the collection mutex.
- Inside it, `col.start_backup(backups, false)` runs (`backup/job.rs:305`).
- `plan_backup` runs first: `create_dir_all`, `FolderGuard`, `list_backups`, `storage.modified()` and two `sweep_stale` directory scans. These are I/O but small.
- Then `take_snapshot` runs:
  - `checkpoint_truncate` takes the `Pause`: it interrupts and waits up to 2 s.
  - Then TRUNCATE, with 4 tries of 50 ms.
  - Then `copy_file` of the main db.
- The lock is released after `take_snapshot`. `BackupJob::run` is off-lock on its own thread.
- So the lock covers: plan (ms) + pause wait + TRUNCATE (the flush) + db copy. The copy is about 20 ms in the fast runs (22–24 ms total).
- The flush cannot leave the lock inside core. TRUNCATE needs the writer lock and an empty WAL so the copy is consistent, and `start_backup` is `&mut self` under the caller's mutex. The same holds for the sync `backup_now` path used on close, import and restore, which also falls back to a full live export on `Conflict`.

**What TRUNCATE does after an interrupted pass.** I read `walCheckpoint` in the bundled SQLite 3.54.1 (`libsqlite3-sys-0.40.0/sqlite3/sqlite3.c`, lines 69153–69345). The code quoted below is verified there, not recalled.
1. Per attempt, `nBackfillAttempted = mxSafeFrame` is set, then the WAL is fsynced (about line 69218).
2. Pages are copied from the WAL to the db file in db-page order (`walIteratorNext`).
3. In that loop, `if( AtomicLoad(&db->u1.isInterrupted) ){ rc = SQLITE_INTERRUPT; break; }` (line 69262).
4. After the loop, the db truncate, **the db fsync, and `nBackfill = mxSafeFrame` all sit under `if( rc==SQLITE_OK )`** (lines 69283–69296).
5. So an interrupt leaves: the WAL fsynced, some pages written into the db file's OS cache without an fsync, and `nBackfill` unchanged. The next checkpoint's iterator starts from the old `nBackfill` and copies every page again. Then it does one db fsync.
6. TRUNCATE adds, under `eMode!=PASSIVE`: if `nBackfill < mxFrame` it returns BUSY. Otherwise it takes read-lock slots 1..4, restarts the header and truncates the WAL to 0 (lines 69318–69345).
7. A PASSIVE pass that holds the checkpoint lock makes TRUNCATE return BUSY at once, and the busy handler is not called. That is why the old 4×50 ms retry lost to our own pass (lines 71290–71300, "R-53820-33897").
8. The interrupt flag is cleared when a statement starts with no active statement (line 94110). That is the lost-interrupt race round 1 handled by re-sending every 5 ms.

**Fsync and data safety in each case.**
- (i) TRUNCATE alone, no pass: WAL fsync, copy, db fsync. Durable, as before.
- (ii) A pass finished first: TRUNCATE finds `nBackfill == mxFrame` and skips all copying and fsync. It only restarts and truncates.
- (iii) An interrupted pass: still safe. The WAL was synced at pass start and stays authoritative because `nBackfill` did not advance. A crash after an interrupt recovers from the WAL. The db file may hold newer pages than `nBackfill` says. SQLite allows that, since a checkpoint can crash at any point.
- Not recalled but relied on, by section name from memory (no network): the sections "Checkpointing" and "Durability" of `wal.html`, and `PRAGMA synchronous`. In WAL mode, NORMAL syncs the WAL before a checkpoint and the db after a completed checkpoint, with no sync at most commits. This matches the code lines above.
- Data safety is the same in all three cases. The interrupt only wastes work.

**Not explained: why a backlog exists at all.**
- The fill's own COMMIT should run the 10 000-page backstop autocheckpoint. The hook is `sqlite3WalDefaultHook` (line 190856), triggered by `iCallback = iFrame` on commit (line 71218). That is a PASSIVE pass inside the COMMIT, which would flush everything and leave the later TRUNCATE nothing to do (22 ms).
- Yet 5 of 8 runs are slow, and before the pause 5 of 8 had `checkpointBusy`.
- Theories for the measurement to separate:
  - T1: the commit-time autocheckpoint was skipped (checkpoint lock taken by the thread's pass).
  - T2: it ran partly.
  - T3: the flush is only slow because of disk noise (other agents' builds).
  - T4: the interrupt-and-redo double cost.
- I can't pick between them from the code. The round-1 note "the TRUNCATE flushes the backlog itself" is an inference, not a measurement.

## 2. The measurement to add first (`cfg(test)` or bench only, no production behaviour change)

**Instrumentation.**
- `wal_frames(db) -> {mx_frame, n_backfill, n_backfill_attempted}`, read with `std::fs` from `<db>-shm`. The layout is verified in `sqlite3.c` (`struct WalIndexHdr` at 67193 and `WalCkptInfo` at 67266):
  - `mxFrame` is a u32 at byte 16.
  - `nBackfill` is a u32 at byte 96.
  - `nBackfillAttempted` is a u32 at byte 128.
  - The byte order is native.
  - It takes no SQLite lock and does not disturb the WAL.
- A `cfg(test)` `BackupTrace` recorded by `checkpoint_truncate_counted` and `take_snapshot`:
  - `pause_wait`
  - `pass_was_running`
  - `interrupts_sent` (a counter in `State`)
  - `deadline_hit`
  - `frames_left` and `attempted_gt_backfill`, read before and after the pause
  - `truncate_ms`
  - `attempts`
  - `plan_ms`
  - `copy_ms`
- Pass records through the existing observer: pass duration and Ok or Err (an interrupted pass returns Err).
- I fold the print into the existing `perf_bench_backup_lock_time` and `perf_bench_answer_…`, so there is no new `#[ignore]` (baseline is already 3).
- Also printed per run: `/proc/loadavg` and `/proc/pressure/io` (`some avg10`) before and after.
- Optional second arm, `ATHENA_BENCH_UNAIDED=1`: a second 200k fill with `stop_checkpointer_for_bench`, then TRUNCATE alone (one unaided flush, `T0`), alternated A/B so disk noise cancels.

**What each result tells me.**

| Observation | Meaning | Next step |
|---|---|---|
| `frames_left` after the fill's COMMIT is near 0 in fast runs and large in slow runs | T1/T2: the commit-time autocheckpoint is sometimes skipped | Fix (a) still stands; also record why |
| `interrupts_sent >= 1`, the pass ended with Err, `attempted > backfill` at TRUNCATE start, and `truncate_ms` is large (about 750+) | The redo theory is confirmed | Fix (a) is the fix |
| `pause_wait` is large (hundreds of ms), no interrupt, `frames_left` near 0, TRUNCATE tiny | The pass was already in its final fsync, which can't be interrupted. The lock is the wait for that fsync | No interrupt to remove; fix (b) is the only way to shrink the lock |
| `pass_was_running` is false and `truncate_ms` is 750+ with no interrupt | A single flush alone is 750–1049 ms. The round-0 value of 414–547 ms was disk noise | (a) cannot help; go to (b) or accept one flush as the physical floor |
| `deadline_hit` is true | The pass did not end within 2 s | Contradicts 0 of 8 `checkpointBusy`; investigate |
| `T0` (unaided) is about 800 ms in the same run | The cost is the disk, not the design | Same as the row above |
| PSI `some avg10` is high in slow runs and low in fast runs | I/O noise from other builds is the cause | Rerun in a quieter slot before changing code |

## 3. The candidate fixes

**(a) Let a running pass finish, with a bound. Recommended.**
- A new `Checkpointer::pause_for_backup(finish_wait)`, used only by `checkpoint_truncate`.
- It bumps `pauses`, so no new pass can start. Then it waits on `pass_done` for the registered pass to end by itself, up to `FINISH_WAIT`.
- If the pass is still running at the bound, it falls back to round 1's interrupt loop (the same 2 s, 5 ms re-send).
- `Checkpointer::pause()`, `Pause::new` and every round-1 pause test stay literally unchanged. `pause()` is `pause_for_backup(ZERO)`.
- `FINISH_WAIT` default is 4 s. I'd pick it from the measured pass durations in the proof.
- Worst-case lock is one flush: the remaining pass time plus a trivial TRUNCATE, or TRUNCATE alone. It is never a partial pass plus a full redo.
- Data safety: strictly safer. Fewer interrupted checkpoints, nothing new in what SQLite does.
- For the user: the backup right after a big write takes about one flush, not 1.5–2 flushes.
- Does not remove the flush from the lock (see (c)).
- The weakness is that if the measurement shows the flush alone is the slow part, (a) changes nothing.

**(b) Flush before taking the lock.**
- Mechanism: the backup asks the checkpointer for one complete pass and waits outside the lock, then takes the lock for a nearly empty TRUNCATE.
- It would give about 22 ms always, and TRUNCATE would have almost nothing left.
- It cannot be done inside core. The lock is held by the caller:
  - `periodic.rs::tick_start` is not in my paths.
  - `commands/export.rs` and `import.rs` hold the lock for `maybe_backup`.
- It needs: a new public `Collection` method that returns a clonable handle (`Arc<Shared>`) to wait on; a `periodic.rs` change to wait before `with_profile_blocking`; and a "flush now" wake on the thread. That is a contract addition plus another agent's file.
- It adds a race (a write after the wait leaves a small backlog) and a profile-switch edge case.
- Recommendation: do not build it in the last round. Make it a follow-up, done only if the section 2 results show a single flush alone breaks the budget or the user complains. Needs your grant for `periodic.rs`.

**(c) Keep the behaviour and split the budget.**
- The lock covers plan, the pause wait, the TRUNCATE flush and the db copy. The flush is inseparable from it, as shown in section 1. So the flush cannot move out of the lock without (b).
- Counting only the copy would make the test measure 22 ms. That would be weakening the bar, so I would not do it. But I'd print `plan_ms`, `pause_ms`, `truncate_ms` and `copy_ms` separately, so the report is honest.

**(d) Anything better.**
- A snapshot with no flush and no collection lock: a second read-only connection runs `VACUUM INTO` or the SQLite backup API from a WAL read snapshot. The backup would hold no collection lock and no checkpoint at all, and answers would continue.
- It would delete the pause, `checkpointBusy` and the lock problem together. But it replaces PERF-BACKUP's snapshot design (its copy semantics, tests and the `.colpkg` pipeline), so it is not a last-round change. Recommend as a separate step.
- Rejected, as unsafe: copying db and WAL files together, without a checkpoint, while a pass can still be writing.

**Recommendation.** Do the measurement, then (a). If the measurement shows a single flush alone is over about 750 ms without our help, tell me and I will bring a revised plan with (b).

## 4. Tests first (no sleeps)
All are in `storage/checkpoint_data_safety.rs`. The name contains `data_safety`, so G3 runs them. The red state comes from a stub `pause_for_backup` that behaves like `pause()` (interrupts at once), as in round 1.
1. `a_backup_waits_for_a_running_pass_and_never_interrupts_it`
   - A fake pass is registered through `register_pass`, with no statement running. `pause_for_backup(FINISH_WAIT)` runs on a scoped thread.
   - A `cfg(test)` channel signals "the pause is now waiting". The test asserts `interrupts_sent == 0`, then drops the pass guard. The pause returns, still with 0 interrupts.
   - Red now: round 1 interrupts at once (count ≥ 1).
2. `a_held_real_pass_completes_when_the_backup_pauses`
   - A `cfg(test)` gate holds the real thread's pass just after it registers.
   - The backup pauses on another thread, then the test releases the gate.
   - The observer receives a complete `Pass` (not an Err from an interrupted pass), and TRUNCATE then needs 1 attempt and the WAL is empty.
   - Red now: the pass is interrupted, so no complete pass arrives.
3. `a_pass_that_outlasts_the_finish_wait_is_interrupted_after_it`
   - A 1 ms bound passed explicitly, and an endless-query pass as in round 1.
   - Asserts `interrupts_sent >= 1` and that the pause returns. It keeps the round-1 guarantee as the fallback.
4. `pause_for_backup_resumes_on_every_path_and_cannot_deadlock_with_stop_close_drop`
   - Same shape as the round-1 test, over the new entry point.
5. `wal_frames_reads_the_shm_header`
   - After commits, `mx_frame > 0`. After a PASSIVE pass, `n_backfill == mx_frame`. After TRUNCATE, `mx_frame == 0`.
   - This guards the measurement code.

**Unchanged round-1 tests** (byte-identical):
- `pause_interrupts_an_in_flight_pass_and_waits_for_it_to_end` (asserts under 1.8 s, plain `pause()`)
- `a_paused_checkpointer_runs_no_pass_and_pauses_nest`
- `the_checkpointer_resumes_after_every_backup_outcome`
- `pause_stop_close_and_drop_cannot_deadlock`

**Round-1 tests that touch `checkpoint_truncate` (3 of the 22), which now go through the new waiting path:**
- `backup_truncate_succeeds_on_the_first_attempt_after_a_pass`
- `a_backup_during_a_real_pass_needs_one_truncate_attempt`
- `the_checkpointer_resumes_after_every_backup_outcome`

They should stay green. The third has a pinned reader and no running pass, so it is not delayed.

**No data-safety test changes.** The `Policy` change is additive (a `finish_wait` field with a default).

## 5. The proof (quiet slot, ext4, release)
- `TMPDIR=/home/wobbblefoot/.cache/athena-perf-checkpoint`, `ATHENA_HEAVY_CASES=full`, `--release --ignored --nocapture`.
- **8 runs** of `perf_bench_backup_lock_time`, 1000 ms budget unchanged, `ATHENA_BENCH_UNAIDED=1` for paired A/B.
- Start only at load below 1.0 and `/proc/pressure/io` `some avg10` below 5. Record both per run.
- Add 5 runs of `perf_bench_answer`, one answer-latency probe at a time.
- About 20–25 minutes in all.

**Pass criteria:**
1. 8 of 8 under 1000 ms.
2. `interrupts_sent == 0` and `deadline_hit == false` in all runs.
3. `checkpointBusy` 0 of 8.
4. Lock is no more than 1.3 times the unaided `T0` of the same pair, plus 50 ms, in at least 7 of 8 pairs.
5. If a run fails, I print the trace and the PSI numbers, and I do not rerun until it passes.

**Is 1000 ms right after a 200k fill the right bar?**
- It is a stress bar. The backup starts at 0 s after a single commit that wrote hundreds of MB.
- In real use:
  - The periodic check runs every 5 minutes, and a backup is due only if 30 minutes have passed since the last one and something changed.
  - A big import would have to land inside its own flush window of a few seconds. I estimate that at well under 1% of backups. That is my estimate, not a measurement.
  - When it happens, the user's answers freeze for one flush, about 0.4–0.55 s here, once. It scales linearly, so 20k cards is about 50 ms.
- Before PERF-CHECKPOINT, the flush happened inside the big write itself, an import commit that took 250–340 ms.
- So 1000 ms is a fair ceiling on this NVMe. It is disk-dependent: a SATA SSD or HDD would exceed it for any design that flushes under the lock. The test stays `#[ignore]` and I do not change the bar.

## 6. The 17.65 ms answer
- Before the big write, the 500-answer run takes about 135 ms (500 × 0.27 ms). The idle trigger needs 2 s of quiet, and the size trigger needs a WAL over 4 MiB. A pass cannot start during that window. A pass left over from the open also cannot, since the copied collection is closed cleanly.
- More likely causes at load 2.4: kernel writeback from the preceding "before" session (a 35 MiB WAL plus a 12 s backup job just before), or CPU preemption.
- **Check, no new test:** count `on_pass_start` signals during the answer loop and print the count. If an over-10 ms answer shows with 0 passes in the window, it is not ours.
- **Runs that settle it:** 5 quiet runs (load below 1.0) plus 3 at load around 2.5, 500 answers each.
- Pass: no pass counted in any answer window; in the quiet runs the maximum answer is under 10 ms in at least 4 of 5; any outlier is explained by the pass count. A single answer over 10 ms in a loaded run is not a failure.
- I would not add a permanent test, because it is timing-based.

## 7. Size and contracts
- **Files:**
  - `crates/core/src/storage/checkpointer.rs`: finish-wait phase, `interrupts_sent` and trace counters (`cfg(test)`), `wal_frames`, gate and signal hooks (`cfg(test)`), and corrected doc comments (no more "keeps the progress made").
  - `crates/core/src/storage/sqlite.rs`: `checkpoint_truncate` uses `pause_for_backup`; a `BackupTrace` (`cfg(test)`).
  - `crates/core/src/storage/checkpoint_data_safety.rs`: the 5 new tests.
  - `crates/core/src/backup/perf_bench.rs`: trace, unaided arm and answer-window pass count; assertion unchanged.
  - Docs: `docs/orchestration/reports/PERF-CHECKPOINT.md`, `docs/orchestration/notes/core-storage.md`.
- **Size:** about 450–550 changed lines. No split.
- **Contract change:** none. No manifests, bindings or public signatures change. `Policy` is `pub(crate)`.
- **Conditional extras (only if the section 2 table points to (b)):** a CCR for a `Collection` flush-wait handle, and a dispatch grant for `app/src-tauri/src/profile/periodic.rs`. The report would carry the CCR.

## Owner answers applied
- **A-ANKI-REF:** checked `tools/parity/anki-ref/rslib/src/storage/sqlite.rs:559–575`. Anki's `checkpoint` is a single `pragma wal_checkpoint(truncate)`, with no pause and no retry, so our wait and retry logic has no Anki equivalent. Parity is not at risk. The build will quote it in the report.
- **A-NAME-JADE:** the thread name and identifiers keep `athena-*` until JADE-RENAME. New text in docs says Jade. No user-visible strings change.

## Risks and questions for the master
1. **Evidence strength.** The SQLite source quotes are verified. The doc-section quotes (`wal.html`, `PRAGMA synchronous`) are from memory, with no network. The redo theory is a hypothesis until the trace confirms it.
2. **Round-1 error to correct.** The "keeps the progress made" claim in the `checkpointer.rs` doc comment and in the R1 report is wrong. I'll fix the comment and state the correction in the report.
3. **Decision for you:** is `FINISH_WAIT` 4 s OK as the starting bound? It is a worst-case lock, but only when a pass is already running longer than 4 s.
4. **Decision for you:** approve the decision tree in section 2? If the measurement shows a single flush alone is the cost, I stop and send a revised plan for (b). That would need a grant for `periodic.rs` and a `Collection` method (CCR).
5. **Test-interface point:** to keep all 22 round-1 tests byte-identical, the new waiting goes through a new `pause_for_backup`. If you would rather change `pause()` itself, `idle_checkpointer` and one pause test need a one-line edit. I do not recommend it.
6. **Ignore baseline:** unchanged at 3, because no new `#[ignore]` test is added.

## Master's answers (PLAN-OK, 2026-11-30)
1. **Order: measure, then fix (a).** Build the instrumentation and the five tests first and commit them. Then stop with "PARTIAL: QUIET SLOT NEEDED" for a first measuring slot on the round-1 behaviour (4 paired runs is enough), so the section-2 table is answered by numbers before the fix is judged. Then build (a), then the proof slot.
2. **The decision tree in section 2 is approved.** If a single unaided flush is the cost, stop and send a revised PLAN; do not build (b) in this round.
3. **`FINISH_WAIT`:** start at 2 s and set the final value from the measured pass durations; never above 4 s. Say in the report what the worst-case lock is and when it can happen.
4. **`pause_for_backup` as a new entry point: approved**, so the round-1 tests stay byte-identical.
5. **The 1000 ms budget stays.** Print plan, pause, truncate and copy times separately. Do not narrow what the test measures.
6. **Correct the round-1 claim** ("keeps the progress made") in the code comment and say so in the report, with the SQLite source lines. Mark anything about SQLite's documentation that is from memory as such.
7. **The 17.65 ms answer:** the pass count in the answer window, as planned; no permanent timing test.
8. **Follow-ups queued by the master, not for this round:** BACKUP-FLUSH-OUTSIDE-LOCK (your fix b; needs platform's `periodic.rs` and a `Collection` handle) and BACKUP-SNAPSHOT-NOLOCK (your option d: a snapshot from a read connection with no collection lock; a design step of its own).
9. No new `#[ignore]`. Build: fresh agent, effort high, skills m07-concurrency and m10-performance, branch `agent/core-storage/PERF-CHECKPOINT-r2` cut from `agent/core-storage/PERF-CHECKPOINT-r1` @ a81dc1a7.
