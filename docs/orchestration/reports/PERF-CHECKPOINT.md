# PERF-CHECKPOINT: a background PASSIVE checkpointer; commits never checkpoint (core-storage)

## Round c (PERF-CHECKPOINT-c, 2026-12-02, after the round-2 review)
**Agent:** core-storage · **Branch:** agent/core-storage/PERF-CHECKPOINT-c · **Head:** see the final message · **Base:** 6995d211 (proof head) + main@3be3e771 (merge b29ef727)
**Status:** DONE

### Summary
- **Item 1 (blocking), done.** `SqliteStorage::checkpoint_full()` (storage/sqlite.rs) holds `Checkpointer::pause()` around `PRAGMA wal_checkpoint(FULL)` and returns `Ok(false)` when SQLite still reports busy; `full_upload` (sync_client/session.rs, the call site only, cross-path grant) now calls it and keeps its error text ("collection busy; try again"). Cause confirmed in the source: `sqlite3WalCheckpoint` takes `WAL_CKPT_LOCK` with no busy handler (sqlite3.c 71291-71300, SQLite 3.54.1), so a pass of ours holding it made the upload's FULL return busy at once.
- Red first: `a_full_upload_during_a_pass_pauses_it_instead_of_failing_busy` failed on 6995d211 + main with `AppError { kind: Db, message: "collection busy; try again" }` (commit 2ec49acf), passes with the fix, and fails again with the same error when only the `_pause` line is removed (checked, then restored).
- **Items 2-8, all done** (list below). The pause path itself (`Pause::new`, `checkpoint_truncate_counted`) is unchanged, so no new timing run: no "QUIET SLOT NEEDED".
- `just check-fast`: exit 0, nextest 1092 passed, 4 skipped. `jade_rename.py --check`: clean. Quick gate: see "Gate lines (round c)".

### The review items, one by one
| # | Item | Done? | Where / evidence |
|---|---|---|---|
| 1 | `full_upload` FULL checkpoint not paused (blocking) | done | `checkpoint_full`; test above (red, green, red with the pause removed) |
| 2 | backlog marked done on a signature that may include a commit made during the pass | done | `settled_signature` in checkpointer.rs; test `a_commit_during_a_pass_is_flushed_by_a_later_pass` (red before: "the commit made during the pass was never flushed") |
| 3 | `stop()` and a pass in flight | done | `stop()` sets `stop`, then takes a `Pause` (interrupts the registered pass, bounded by `PAUSE_WAIT`) before it joins; comment rewritten. Test `stop_interrupts_a_pass_in_flight` (red before: its 10 s watchdog had to end the pass) |
| 4 | `Pause::drop`'s notify had no effect (the thread's wait predicate is `!stop` only) | done (docs route) | the no-op `notify_all` is removed and the docs say the resume is seen at the next poll (at most `Policy::poll`). Making it effective would change the post-backup timing the R2 proof measured, so I did not |
| 5 | load-bearing `let pause`; stale ~0.3 s lock bound | done | comments in `checkpoint_truncate_counted` and `checkpoint_full`; the constant's doc now adds "up to `PAUSE_WAIT`, 2 s" |
| 6 | new names say Jade | done | thread `jade-checkpointer`; bench env vars `JADE_BENCH_*` (see decision 1); test temp prefix `jade-ckpt-` |
| 7 | bench clamp | done | `run_answer_probe` refuses `answers == 0` or `answers >= cards` before the fill; `measure` checks the exact review-card count; two `should_panic` tests |
| 8 | report R1 text | done | line "Review round 1" bullet 1: "keeps the progress made (wrong, see R2: ...)"; its "thread notified" marked as the no-op removed here |
| 9 (review) | loaded runs not run | not done | not in the approved plan; the master's brief says no new timing run unless the pause path's timing changes, and it does not |

### Tests added (all in `storage/checkpoint_data_safety.rs`, so the data_safety group runs them, plus two bench guards)
| Test | What it proves |
|---|---|
| `a_full_upload_during_a_pass_pauses_it_instead_of_failing_busy` | a full upload (`full_sync_with`, fake transport) while a registered pass holds the checkpoint lock succeeds: the pause interrupts the pass, the upload body decompresses to a collection holding the last commit (the FULL really ran), the checkpointer is resumed |
| `a_commit_during_a_pass_is_flushed_by_a_later_pass` | a commit landing right after a pass's statement (cfg(test) `after_pass` hook) is flushed by a later pass, then the trigger rests |
| `stop_interrupts_a_pass_in_flight` | `stop()` ends a registered endless pass by interrupt, no watchdog needed |
| `perf_bench_answer_probe_refuses_zero_answers`, `..._more_answers_than_cards` | the bench stops with a clear message before the fill. Not run red separately: before the guard these inputs panicked with an index/unwrap message, which the `expected` text does not match |

How the first test holds the lock: a PASSIVE pass cannot be held open from a test (it never calls a busy handler, `sqlite3.c` 71279-71283), so the stand-in "pass" is a FULL checkpoint on another connection, registered through the same `register_pass` seam, that takes `WAL_CKPT_LOCK` and then waits in a custom busy handler for the writer lock (a `BEGIN IMMEDIATE` connection holds it). It holds exactly the lock a long PASSIVE pass holds. A watcher releases it when the pause's first interrupt is seen (or after the upload gave up, on the old code).

### Decisions and assumptions (round c)
Owner answers applied: A-NAME-JADE (thread, env vars, temp prefix), A-ANKI-REF (SQLite source read from the vendored libsqlite3-sys, nothing fetched), A-P16.01/A-Q6 (nothing in scope). No owner answer covers backups or checkpoints beyond these.
Skills loaded: m07-concurrency, m10-performance, tdd.
1. **Env var names: `JADE_BENCH_*`, not `ATHENA_BENCH_*`.** The plan (item 6) said keep `ATHENA_BENCH_*` "for consistency with the existing bench vars; JADE-RENAME renames them all". JADE-RENAME-a has since landed on main (3be3e771): the existing bench vars are now `JADE_BENCH_*` (`benches/browser_first_page.rs`) and the brief requires a clean `--check`, which `ATHENA_BENCH_*` fails (16 hits). So the consistent name is now `JADE_BENCH_*`. Old proof commands in this report keep the old names (history, skipped by the rename script).
2. **Item 2 is slightly stricter than the plan's wording.** Plan: done when the signature after equals the one before, or the backlog is `Some(0)`. Built: when the backlog is readable it alone decides (`== 0`); signature equality decides only when it is unreadable. Reason: a commit that restarts the WAL in place keeps its length, and the mtime is coarse (kernel tick), so "equal signature" can hide a real commit; the backlog from `-shm` cannot. The signature is read before the backlog, so a commit between the two reads leaves a non-zero backlog, never a stale "done". Cost: at most one extra pass when the backlog is unreadable (Windows read errors).
3. **Item 4 took the docs route** (see the table): the notify was a no-op, removing it changes no behaviour.
4. **Item 3 reads "`stop()` interrupts a registered pass before it joins" as the wanted behaviour**, not as a description of the old code (the old code did not interrupt; its comment said a pass in flight finishes first). Interrupting is safe: an interrupted pass keeps nothing, and `close` runs its own FULL right after the join.
5. **No new quiet proof.** `Pause::new` and `checkpoint_truncate_counted`'s pause are unchanged; `stop()` runs only in `close`/drop and the bench's untimed baseline setup; the item-2 change only differs from before when no commit follows a pass (the answer probe commits continuously, the lock bench starts the backup right after the fill commit, with no pass during the fill). Upload adds at most `PAUSE_WAIT` before its FULL, only when a pass is in flight.
6. Test seams added (cfg(test) only): `Shared::register_pass` (the existing `Checkpointer::register_pass`, on `Shared` so a test can hold it while the collection is borrowed mutably), `Shared::after_pass(FnMut)`.
7. Data safety: undo, backups and transactions untouched; `checkpoint_full` changes nothing but the pause around the same pragma; no new `unwrap`/`expect`/panic path in production code.

### Requests to master
- Cross-path edit made under the grant: `crates/core/src/sync_client/session.rs` `full_upload`, 4 lines (the pragma and its busy check replaced by `checkpoint_full()`); please tell the sync lane.
- Dependencies, CCRs: none.
- Follow-up idea: any future FULL/RESTART/TRUNCATE checkpoint on the collection connection must go through a pausing storage method (noted in my notes); a grep-able rule in G-something could enforce it.

### Risks noticed
- The upload test uses a process-wide static for its busy handler (rusqlite takes a `fn`, not a closure); only that test uses it.
- `Shared::after_pass` runs under no lock on the pass's thread; only tests set it.

### Gate lines (round c)
Quick gate, touched files only (9 paths), after commit 4396dec4:
- G0 PASS — rust rename (629s)
- G1 FAIL — new #[ignore] tests (4 > baseline 3) — needs a master-approved reason (37s). The 4th ignore is the quiet timing probe from round 2, master-approved (LOG 2026-11-30T20:06Z); round c adds no #[ignore]. Not worked around.
- G8 PASS — brand clean · Rust licences ok (3s)
- GATES quick: PASS G0 G8 · SKIP — · FAIL G1 (669s)
- `just check-fast` (9 changed files): fmt, clippy -p jade-core and nextest -p jade-core all passed, exit 0; nextest 1092 passed, 4 skipped (the 4 ignored benches). One filtered run: 33 passed (which filter was lost in the paste). `jade_rename.py --check`: clean. (Rewritten in PERF-CHECKPOINT-d from a garbled paste of the check-fast output; the numbers are the original ones.)

## R2 (round 2): the backup's lock time was one flush; P1 built, proof PASS (5 of 5 criteria)

### R2 proof (quiet slot, 2026-12-01 02:56-03:10Z, core-storage, fresh agent)
STATUS: **PASS on all five criteria.** 8 of 8 lock runs at 21-22 ms (budget 1000 ms), 0 interrupts, 0 `deadline_hit`, 0 `checkpointBusy`, every pair within 1.3 x T0 + 50 ms. No production code or test changed in this dispatch; the tree is P1 (c57add09) plus `main` 29034383 merged.

Setup: branch from `agent/core-storage/PERF-CHECKPOINT-r2q` @ 6a7d6d0c with `main` 29034383 merged (the worktree could not switch to that branch, it is checked out in the dead agent's worktree, and `git reset --hard` was refused, so I merged the r2q head into my worktree branch `worktree-agent-a0e301b3672d9f016`, which was at `main`: same tree as "r2q plus main"). Release test binary built first (`--no-run`, 3 m 32 s, before the runs). Every run: `TMPDIR=/home/wobbblefoot/.cache/athena-perf-checkpoint ATHENA_HEAVY_CASES=full cargo test -p athena-core --release --lib <test> -- --ignored --nocapture`; lock runs add `ATHENA_BENCH_UNAIDED=1`, and even runs `ATHENA_BENCH_UNAIDED_FIRST=1` (master-approved alternation, column "ord": A = aided arm first, U = unaided first). A wrapper waited before each run until 1-minute load < 1.0 and `/proc/pressure/io` `some avg10` < 5 (polled every 10 s; run 1 waited 460 s, the desktop browser kept the load at 1.0-1.2) and recorded both. One run at a time, none repeated, none disturbed (no run's start or in-run trace reading was over the bar except the 1-minute load the runs themselves raise, which reached 1.07-1.38 only at the end of the unaided arm), no run failed. Raw logs in the scratchpad (not committed).

`perf_bench_backup_lock_time`, 200k cards:

| Run | ord | load1 / PSI at start | fill_commit_ms (aided) | frames after aided fill | lock ms | unaided T0 ms | allowed (1.3 T0 + 50) | interrupts_sent | deadline_hit | pause ms | TRUNCATE ms | checkpointBusy |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | A,U | 0.97 / 0.00 | 280 | 14129/14129/14129 | 21 | 226 | 344 | 0 | false | 0.0 | 6.4 | no |
| 2 | U,A | 0.94 / 0.00 | 284 | 14129/14129/14129 | 22 | 228 | 346 | 0 | false | 0.0 | 7.1 | no |
| 3 | A,U | 0.99 / 0.00 | 290 | 14129/14129/14129 | 22 | 245 | 368 | 0 | false | 0.0 | 7.3 | no |
| 4 | U,A | 0.98 / 0.00 | 272 | 14129/14129/14129 | 22 | 245 | 368 | 0 | false | 0.0 | 6.8 | no |
| 5 | A,U | 0.98 / 0.54 | 282 | 14129/14129/14129 | 22 | 240 | 362 | 0 | false | 0.0 | 7.6 | no |
| 6 | U,A | 0.89 / 0.63 | 274 | 14129/14129/14129 | 21 | 238 | 359 | 0 | false | 0.0 | 6.7 | no |
| 7 | A,U | 0.90 / 0.44 | 245 | 14129/14129/14129 | 22 | 237 | 358 | 0 | false | 0.0 | 6.6 | no |
| 8 | U,A | 0.91 / 0.00 | 273 | 14129/14129/14129 | 22 | 248 | 372 | 0 | false | 0.0 | 7.3 | no |

In every aided run `pass_was_running=false`, `passes=[]`, `interrupts_total=0`: the checkpointer started no pass during the fill (the backlog rule held it off), so the fill's own COMMIT ran the backstop flush (frames 14129/14129/14129 after the fill) and the backup's TRUNCATE had nothing left. The unaided arm's `fill_commit_ms` was 41-43 ms (no autocheckpoint there), so the flush P1 moved back into the big write's COMMIT costs about 205-250 ms of that COMMIT (aided 245-290 ms against 41-43 ms), the trade the P1 section names. Each test run took 27 s and printed `test result: ok`.

Pass criteria (plan section 5):
1. **PASS**: 8 of 8 under 1000 ms (21-22 ms; R1 was 7 of 8 with 22-1049 ms).
2. **PASS**: `interrupts_sent == 0` and `deadline_hit == false` in all 8.
3. **PASS**: `checkpointBusy` 0 of 8 (every `start_backup` returned a job; no Conflict in any log).
4. **PASS**: lock <= 1.3 x T0 + 50 ms in 8 of 8 pairs (need 7 of 8); the largest ratio is 22 against 344-372 allowed, in both arm orders.
5. **PASS**: no run failed; none was rerun or replaced.

`perf_bench_answer_latency_wal_and_backup_lock` (500 answers per arm; "before" = the old settings, "after" = the shipped checkpointer), 5 runs:

| Run | load1 / PSI at start | after: max / p99 / mean ms | after: over 10 ms | after: passes in answer window | after: backup lock ms | before: max / over 10 ms |
|---|---|---|---|---|---|---|
| 1 | 0.96 / 0.01 | 1.67 / 0.35 / 0.231 | 0 | 0 | 177 | 87.28 / 6 |
| 2 | 0.96 / 1.78 | 1.76 / 0.57 / 0.275 | 0 | 0 | 168 | 85.30 / 4 |
| 3 | 0.94 / 0.75 | 1.84 / 0.39 / 0.248 | 0 | 0 | 174 | 76.93 / 6 |
| 4 | 0.94 / 0.79 | 1.81 / 0.41 / 0.247 | 0 | 0 | 178 | 83.49 / 6 |
| 5 | 0.94 / 3.64 | 1.34 / 0.45 / 0.235 | 0 | 0 | 174 | 84.01 / 6 |

Answer check (plan section 6): no pass in any answer window (0 in all 10 windows); the maximum shipped-settings answer is under 10 ms in 5 of 5 (1.34-1.84 ms). The R1 17.65 ms outlier did not recur at load below 1.0. The probe's own backup lock after its 35 MiB big write with no settle is 168-178 ms (all `interrupts=0`, `deadline_hit=false`, `checkpoint_busy=false`), against 864 ms in the R1 probe. The three loaded runs (load about 2.5) from section 6 were not run: the brief for this slot asks for 5 runs, at quiet load.

Ignore count: `perf_bench_answer_latency_wal_and_backup_lock` is the fourth `#[ignore]` on this tree (main has 3: the study-summary and apkg timing runs and `perf_bench_backup_lock_time`); approved by the master as a checkpoint-level timing probe (LOG 2026-11-30T20:06Z), metrics `ignored.rust` 3 -> 4.

Gate lines (quick, touched files only, after the merge of `main`):
```
G0 PASS — rust (135s)
G1 FAIL — new #[ignore] tests (4 > baseline 3) — needs a master-approved reason (52s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (1s)
GATES quick: PASS G0 G8 · SKIP — · FAIL G1 (188s)
```
The G1 failure is only the ignore count above (approved, 3 -> 4). `just check-fast` and a separate `data_safety` run were not repeated in this dispatch (no Rust changed since P1's own gate run; the slot went to the proof); G0 (rust) passed at this tree.

Owner answers applied: A-SHIP-FAST (quick gate before merge, full suites after merge on main), A-SUBAGENT-MODEL (no effect on this proof-only dispatch). Skills loaded: m10-performance, m07-concurrency.


STATUS (2026-11-30): **P1 is built (approved by the master after the measurement); the proof slot has not run yet.** (Superseded 2026-12-01: the proof ran and passed, see "R2 proof" above.) A single flush of the whole WAL was the cost, not the interrupt, so fix (a) was dropped (master answer 2) and the size trigger now needs a committed backlog. Branch `agent/core-storage/PERF-CHECKPOINT-r2`: step 1 a78b42a4 (instrumentation), measurement e51a2c1d, P1 below. Owner answers applied: A-NAME-JADE (no user-visible text touched), A-ANKI-REF (Anki's `checkpoint` is a single `pragma wal_checkpoint(truncate)`, `tools/parity/anki-ref/rslib/src/storage/sqlite.rs:559-575`, no pause or retry, so there is no parity risk). Skills loaded: m07-concurrency, m10-performance.

### What P1 changed (`storage/checkpointer.rs`, nothing else in production)
- `Policy::min_backlog_frames` (default `MIN_BACKLOG_FRAMES = 1_000`): the size rule (WAL file over 4 MiB) now also needs that many committed frames waiting. 1000 frames of 4120 bytes is about the 4 MiB a reset keeps; in the traces the pointless pass saw 46 and a real outrunning writer is in the thousands. The idle rule is unchanged.
- `wal_backlog(db)`: `mxFrame - nBackfill` read from the first 100 bytes of `<db>-shm` with `std::fs` (no SQLite lock). It returns `None`, and the trigger then applies the size rule alone (round 1's rule), when the file is missing or unreadable, shorter than 100 bytes, the header's `isInit` byte is 0, or `nBackfill > mxFrame` (a torn read). It reads only bytes below 100, so it stays clear of the `aLock` bytes at 120..128 that SQLite byte-range-locks on Windows.
- `Trigger::decide_with_backlog` is the new method; `Trigger::decide` is kept (now `cfg(test)`, it is `decide_with_backlog(.., None, ..)`) and the 22 round-1 tests are byte-identical (`git diff a81dc1a7` shows 0 deleted lines in the test file).
- Fix (a) is gone: no `pause_for_backup`, no `FINISH_WAIT`, no gate or finish-wait seams. Production uses round 1's `Checkpointer::pause()` again. The instrumentation (trace, `wal_frames`, pass log, interrupt count, poll counter) stays `cfg(test)`.
- Windows: **untested**. The `-shm` read is a plain `File::open` plus `read_exact`; any error lands in the `None` fallback. The fallback tests build their own `-shm` files and run on every platform; the two tests that read a live wal-index (`the_backlog_follows_the_real_wal_index`, `wal_frames_reads_the_shm_header`) and the two huge-transaction tests return early if this platform cannot read it.
- Known limit (also in the module doc): a legitimate pass (a real backlog above the floor) running at the moment of a huge COMMIT still makes that COMMIT skip its backstop autocheckpoint, and the flush lands under the backup's lock again. BACKUP-FLUSH-OUTSIDE-LOCK is the queued follow-up.
- The trade: the flush a big write used to leave for the backup now happens inside the big write's own COMMIT (as before PERF-CHECKPOINT). Its measured size comes from the proof runs (`fill_commit_ms` on the trace line), see "R2 proof" when it exists.

### P1 tests (`storage/checkpoint_data_safety.rs`, all in the `data_safety` group)
Written after the production change, not before (a slip against "tests first"); I proved them against the old rule by turning the backlog condition off for one run: `a_large_wal_file_with_a_small_committed_backlog_does_not_fire`, `the_idle_rule_ignores_the_backlog` and the huge-transaction test all went red, then back to green. All without sleeping (synthetic `Instant`s, files, a `Condvar` poll counter).
- (a) `a_large_wal_file_with_a_small_committed_backlog_does_not_fire` (0, 46 and 999 frames).
- (b) `a_large_wal_file_with_a_large_committed_backlog_fires_at_once` (1000 and 50 000 frames; a small file never fires).
- (c) `the_idle_rule_ignores_the_backlog` (and `decide` equals `decide_with_backlog(None)`).
- (d) `an_unreadable_wal_index_means_an_unknown_backlog_and_the_size_rule_alone` (missing, 99 bytes, empty, `isInit` 0, torn, a directory, then the exact 100-byte and full-header good cases) and `the_backlog_follows_the_real_wal_index`.
- (e) `no_pass_is_in_flight_at_the_commit_of_one_huge_transaction_and_the_commit_flushes_itself`: a real thread polling every millisecond, one transaction through a 50-page cache until the WAL file passes 4 MiB with nothing committed, two whole polls (counted with a `Condvar`), then: no pass started, none in the pass log, and after the COMMIT `nBackfill == mxFrame` (with the thread paused across the COMMIT, so a legitimate pass starting in that instant cannot flake it). Control `the_round_one_rule_starts_a_pass_in_the_middle_of_a_huge_transaction`: the same transaction with `min_backlog_frames = 0` does start a pass mid-transaction.
- Steps 1's `wal_frames_reads_the_shm_header` stays. The four step-1 tests that described fix (a) (wait-and-never-interrupt, held real pass, outlasts the bound, resume-and-deadlock through `pause_for_backup`) were removed with fix (a); the round-1 tests cover the interrupt fallback and the resume paths.
- 30 tests in the group, run six times in a row: 6 of 6 green. `just check-fast`: 1051 passed, 3 skipped. Quick gate lines are under "Gate lines (R2)" below.

### Trace table (quiet slot, release, ext4 `TMPDIR=/home/wobbblefoot/.cache/athena-perf-checkpoint`, `ATHENA_HEAVY_CASES=full ATHENA_BENCH_UNAIDED=1`, run through `cargo test`, 200k cards, one run each, none repeated)
Every run started with 1-minute load below 1.0 (the wait loop: below 1.0; run 1 was started again after a missing TMPDIR directory made it fail in 0 s, no number came from that). Frames are `mxFrame/nBackfill/nBackfillAttempted` read from `<db>-shm`. "ord" = which arm ran first (A = the backup under test, U = the unaided arm).

| Run | ord | load1 / PSI io some avg10 at start | frames after the fill's COMMIT | lock ms | plan ms | pause ms | interrupts | pass (ms, ok, complete) | frames after the pause | TRUNCATE ms (attempts) | copy ms | unaided T0 ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | A,U | 0.90 / 0.11 | 14129/0/46 | 441 | 0.1 | 24.9 | 5 | 133, err, no | 14129/0/46 | 401.4 (1) | 15.0 | 6 (*) |
| 2 | U,A | 0.99 / 0.56 | 14129/0/46 | 692 | 0.1 | 86.6 | 17 | 160, err, no | 14129/0/46 | 590.4 (1) | 15.1 | 6 (*) |
| 3 | A,U | 0.92 / 0.12 | 14129/0/46 | 688 | 0.1 | 120.6 | 24 | 208, err, no | 14129/0/46 | 552.5 (1) | 14.9 | 7 (*) |
| 4 | U,A | 0.96 / 0.17 | 14129/0/46 | 408 | 0.1 | 23.0 | 5 | 79, err, no | 14129/0/46 | 370.8 (1) | 14.9 | 6 (*) |
| 5 | A,U | 0.93 / 0.00 | 14129/14129/14129 | 23 | 0.1 | 0.0 | 0 | 126, ok, complete | 14129/14129/14129 | 6.9 (1) | 16.0 | 426 |
| 6 | U,A | 0.93 / 2.91 | 14129/0/46 | 685 | 0.1 | 33.6 | 7 | 164, err, no | 14129/0/46 | 634.6 (1) | 16.7 | 1187 |

(*) Runs 1-4 used the first version of the unaided arm: the fill still had the 10 000-page backstop autocheckpoint, so the fill's own COMMIT flushed the WAL (frames 14129/14129/14129 after the fill) and the TRUNCATE alone had nothing left. Those four T0 values are not a flush; they only show that without the thread the fill's COMMIT does the flush. After run 4 I set `PRAGMA wal_autocheckpoint = 0` in that arm (bench only), rebuilt, and ran 5 and 6, where T0 is one whole flush of the same 14129 frames (55.5 MiB). `deadline_hit` was false in all six; no `checkpointBusy` in any run. Raw output of every run was kept in the scratchpad while the runs lasted; the load and PSI values before and after each run are on each run's trace line.

### The section-2 table, answered from the numbers
| Observation (plan table) | Measured | Verdict |
|---|---|---|
| `frames_left` after the fill's COMMIT is near 0 in fast runs and large in slow runs | 0 left in the one fast run (5); 14129 left in all five slow runs (1-4, 6) | **Yes. T1 confirmed:** the backstop autocheckpoint in the fill's COMMIT is skipped when the thread's pass holds the checkpoint lock at that moment. `nBackfillAttempted = 46` with `nBackfill = 0` after the fill shows a pass in flight; the pass only covers the 46 frames committed when it started. |
| interrupts >= 1, pass Err, attempted > backfill at TRUNCATE start, TRUNCATE about 750+ ms | interrupts 5-24, pass Err, 46 > 0, but TRUNCATE 371-635 ms | **Redo theory not confirmed.** What the interrupt throws away is at most those 46 of 14129 frames (0.3%). T4 is rejected as the cause. |
| pause_wait large, no interrupt, TRUNCATE tiny | pause 23-121 ms, TRUNCATE not tiny | No. |
| pass_was_running false and TRUNCATE 750+ with no interrupt | run 5 had no pass running and TRUNCATE 6.9 ms | No. |
| deadline_hit true | false in all | No. |
| T0 (unaided flush) about the same as the aided lock | T0 426 and 1187 ms; aided slow locks 408-692 ms | **Yes: the lock in the slow runs is one disk flush of the 55.5 MiB WAL.** T0 is as noisy as the disk (426 vs 1187 on the same machine, minutes apart). |
| PSI high in slow runs, low in fast | PSI some avg10 0.00-2.91 in all, load 0.9-1.0 in all; the one fast run had the lowest PSI (0.00), the slowest T0 (1187) had 1.37 at start | No clear relation at this load. Disk noise is in T0, not in a separate cause. |

### Why fix (a) cannot help
The pause (23-121 ms) is the time until the interrupted pass returns: the pass is in its work before the copy loop (the wal-index counters say 46 frames attempted), and the interrupt is only looked at inside the page-copy loop (`sqlite3.c` line 69262), so the pause waits for that work either way. The pass that runs has 46 frames to do. If the backup waited for it to finish by itself (fix (a)), the wait would be about the same 23-121 ms, and then the TRUNCATE would still flush the 14083 frames the fill's COMMIT did not. The lock stays at one flush (400-600 ms here). That the pass takes 79-208 ms for 46 frames is most likely the WAL fsync that opens every checkpoint (`sqlite3.c` about line 69218) over tens of MiB of not yet synced WAL: this is an inference, not measured.

### Corrected round-1 claim
The R1 report says an interrupted checkpoint "keeps the progress made". It does not. `walCheckpoint` (`libsqlite3-sys-0.40.0/sqlite3/sqlite3.c`, SQLite 3.54.1) copies pages in db-page order and checks `isInterrupted` at line 69262; the db truncate, the db fsync and `nBackfill = mxSafeFrame` are all under `if( rc==SQLITE_OK )` (lines 69283-69296), so an interrupted pass leaves `nBackfill` unchanged and the next checkpoint copies those pages again. Here this cost nothing measurable, because the pass was interrupted before it had done more than 46 frames. Data safety is unchanged either way (the WAL stays authoritative). The doc sections `wal.html` ("Checkpointing") and `PRAGMA synchronous` that the plan cites are from memory, not read in this run.

### Why the round-1 "TRUNCATE flushes the backlog itself" was incomplete
It is true, but the backlog exists only because the thread's pass was running when the fill's COMMIT tried its backstop autocheckpoint (T1). In the 5 slow runs the 14083 frames the pass did not cover were never flushed by anyone before the backup. The thread would flush them at its next poll (size trigger, within 0.5 s, about 400 ms of work off the lock), but a backup that starts inside that window pays for it under the lock.

### Gate lines (R2, quick, touched files only, after the P1 commit)
```
G0 PASS — rust (474s)
G1 FAIL — new #[ignore] tests (3 > baseline 2) — needs a master-approved reason (27s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (5s)
GATES quick: PASS G0 G8 · SKIP — · FAIL G1 (506s)
```
The G1 line is the known one on this base (R1 added no `#[ignore]` either; the baseline is 3 on the next batch). R2 added no `#[ignore]` test.

### Options that were on the table (P1 chosen by the master)
P2 (the size rule needs the WAL quiet for about 250 ms) and P3 (no change) were the alternatives; fix (a) was dropped because the lock does not change when the backup waits for a pass that has 46 frames to do.

## R1 (round 1)

STATUS: **R1 proof run: 7 of 8, not 8 of 8.** The pause removed `checkpointBusy` (0 of 8 runs; it was 5 of 8 before), but one run failed the bench's own 1000 ms lock budget (1049 ms), and the lock time is bimodal (22-24 ms in 3 runs, 750-1049 ms in 5). The re-probe is not "unchanged": 1 answer over 10 ms, max 17.65 ms (see "R1 proof" below). Round 0 result for answers stands in the 500-answer runs of round 0 (max 5-6 ms), but the one re-probe at load ~2.4 did not reproduce it.

## Review round 1 (master, PERF-CHECKPOINT-R1.md): the backup pauses the checkpointer
Finding 1 (blocking): a backup right after a huge commit lost to our own multi-second PASSIVE pass (`checkpointBusy`, 5 of 8 runs on ext4). Fix, as asked, no new public API:
- `SqliteStorage::checkpoint_truncate` (so every caller: `start_backup`, tests) takes a `Pause` guard right after its transaction check. `Pause::new` bumps a pause count, then, while a pass is registered, calls the pass connection's rusqlite `InterruptHandle::interrupt()` and waits on a `Condvar` (`pass_done`) in 5 ms slices, up to `PAUSE_WAIT` = 2 s. The interrupt is re-sent each slice because one sent just before the statement starts is lost (SQLite clears it at statement start); a checkpoint honours it between frames, keeps the progress made (wrong, see R2: "Corrected round-1 claim"), and releases the checkpoint lock. Drop resumes (count back down, thread notified: that notify was a no-op, removed in round c), so success, `transactionOpen`, `checkpointBusy` and any `?` all resume. Pauses nest.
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
