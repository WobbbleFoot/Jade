# Report PERF-CHECKPOINT-d — fix round after review round c (last round before parking)
**Agent:** core-storage · **Branch:** agent/core-storage/PERF-CHECKPOINT-d · **Head:** see the final message · **Base:** c2d3315b (PERF-CHECKPOINT-c) + origin/main 38c72670 (merge c9f1420c)
**Status:** DONE

## Summary
- **Item 1 (blocking, data safety), done.** `wal_backlog` no longer opens `<db>-shm` with `std::fs`. It asks SQLite with `PRAGMA wal_checkpoint(NOOP)` on a short-lived private connection, the same kind of connection a pass already opens. Nothing in production code opens `-shm`, `-wal` or the database through `std::fs` any more; the poll still uses `std::fs::metadata` on `-wal`, which is a `stat` and opens no descriptor.
- **Why NOOP, and not the wal hook or the collection connection.** NOOP (SQLite 3.51+, bundled 3.54.1) copies nothing and takes neither the checkpoint lock nor the writer lock. It reads the wal-index header and returns `mxFrame` and `nBackfill`, which are exactly what the old byte reader computed (`sqlite3WalCheckpoint`, sqlite3.c 71299-71356; the pragma parses `noop` at 147725). Inside one process SQLite shares one descriptor per file (`unixShmNode`, `unixInodeInfo`) and defers closes while locks are held, so opening and closing a connection keeps every lock. `sqlite3_wal_hook` would replace SQLite's autocheckpoint hook (and with it the 10 000-page backstop), only sees this connection's commits and gives `mxFrame` without `nBackfill`. The collection connection would need the collection lock, which the design rules out.
- **Cost.** Each probe opens a connection, reads the schema and closes: 194 µs on average over 500 probes (debug build, a small test collection; measured with a temporary test that was not committed). To keep that rare, the poll only probes when a rule reads the backlog (`Trigger::wants_backlog`: the WAL is past `size_bytes`, or its signature is the one marked done). In the idle steady state that is one probe per 500 ms poll.
- **Items 2-4, done.** (2) `open_file` gives the thread `Connection::path()`, the path SQLite opened with symlinks resolved. (3) A known backlog above 0 overrides "done" in `decide_with_backlog`. (4) There is one `register_pass` seam now (on `Shared`), `after_pass` is renamed `set_after_pass_hook`, both inverted interrupt failure messages are fixed (in the stop test and in the pause test), and the garbled round-c report line is rewritten.
- Round c's items 1-8 are unchanged: the RAII pause, the lock order, the stop/close order and the paused FULL checkpoints. `Pause`, `stop`, `checkpoint_truncate*` and `checkpoint_full` are not touched.
- `just check-fast`: exit 0, nextest 1099 passed, 4 skipped. `cargo nextest run -p jade-core data_safety`: **85 passed**, 0 failed. Quick gate: see "Gate lines".

### Review items
| # | Item | Done? | Change | Test (red on FROM-SHA, green on the fix, red again with only the fix reverted) |
|---|---|---|---|---|
| 1 | `wal_backlog` drops SQLite's POSIX locks on `-shm` | done | `wal_backlog` = NOOP checkpoint via `open_private` + `wal_checkpoint(conn, mode)`, both shared with the pass; probes only when `wants_backlog` | `reading_the_backlog_and_a_whole_poll_keep_sqlites_wal_index_locks` (Linux): red `left: 0, right: 1` "reading the backlog dropped SQLite's locks on the wal-index" on 28ab212d (the old code). Revert check: I put a `std::fs` open+read+close of `-shm` back in front of the new body and it went red again with the same `0 vs 1`, so the `std::fs` close is what drops the lock, not a SQLite open/close. |
| 2 | symlinked collection never gets a pass | done | `open_file`: `storage.db.path()` (falls back to the absolute path when SQLite reports none) | `a_collection_opened_through_a_symlink_is_watched_at_its_real_file` (unix): red "the checkpointer watches \".../link/collection.db\", where no WAL is written", both on the old code and on the revert. |
| 3 | coarse mtime: backlog > 0 must not be "done" | done | `decide_with_backlog`: `done == Some(sig) && !backlog.is_some_and(|n| n > 0)` | `a_waiting_backlog_is_not_done_even_with_an_unchanged_signature`: red "a commit hidden by an unchanged signature is never flushed", both on the old code and on the revert. |
| 4 | nits | done | `Checkpointer::register_pass` removed (callers use `checkpointer.shared().register_pass`); `Shared::after_pass` → `set_after_pass_hook`, `run_after_pass` → `run_after_pass_hook`; failure messages "stop did not interrupt the endless statement" / "the pause did not interrupt the endless statement"; PERF-CHECKPOINT.md round-c check-fast line rewritten | no behaviour change (compiles, the existing tests pass) |
| 5 | OPEN_QUESTIONS line (snapshot copy_file, full_upload read) | not done | outside the approved scope (items 1-4) and in a file I don't own: see Requests | — |

## How the item-1 test sees the lock (why not a second process)
On Linux every POSIX lock appears in `/proc/locks` with the owner's pid and the file's `maj:min:inode`. The test counts the lines that carry our pid and the inode of `-shm` (the inode comes from `metadata`, so the count opens nothing). It needs `held >= 1`, which is SQLite's shared dead-man-switch lock at byte 128 (`UNIX_SHM_DMS`, sqlite3.c 45257). It then checks that the count is the same after `wal_backlog` and after a whole `poll_once` that runs a pass and its settled check. This shows the lock loss itself, deterministically, without starting a child process or adding a `libc` dependency. On macOS and Windows the test is compiled out. The fix is the same on every platform.

## Tests added or changed
| Test | What it proves |
|---|---|
| `reading_the_backlog_and_a_whole_poll_keep_sqlites_wal_index_locks` (Linux) | the backlog read and a full poll keep every POSIX lock SQLite holds on `-shm` |
| `a_collection_opened_through_a_symlink_is_watched_at_its_real_file` (unix) | the thread watches the file whose `-wal` SQLite writes |
| `a_waiting_backlog_is_not_done_even_with_an_unchanged_signature` | done + backlog 0 or unknown → left alone; done + backlog > 0 → flushed |
| `an_unreadable_wal_index_means_an_unknown_backlog_and_the_size_rule_alone` (**rewritten**, see decision 2) | the SQLite reader gives `None` for a missing db (and creates nothing), a stray `-shm` beside a missing db, a non-database file, a non-WAL database and a directory; unknown still means the size rule alone |

## Decisions & assumptions
Owner answers applied: A-SHIP-FAST (quick gate only before merge; no benches run, the quiet re-probe is the master's after merge), A-OWNER-0205 (nothing in scope). No owner answer is indexed for PERF-CHECKPOINT specifically.
Skills loaded: m07-concurrency, red-green-proof, m13-domain-error, ponytail, verification-before-completion.
1. **NOOP probe on a fresh connection, not a long-lived probe connection.** A connection kept open for the thread's lifetime would make each probe cheaper (no schema read), but it would also change the thread's handle lifetime and the Windows "file in use" reasoning in the module doc. At about 0.2 ms per probe and at most one probe per poll, I kept the shape a pass already uses. If the master's re-probe shows the probe in a profile, switching to a long-lived connection is the follow-up.
2. **One existing test rewritten, not weakened.** `an_unreadable_wal_index_means...` fed hand-made `-shm` bytes to the old byte parser, including two well-formed cases (`Some(4_000)`, `Some(0)`). That parser is gone. With the SQLite reader those bytes are never read (no database means `None`), so those two assertions could only fail. The unreadable cases now cover what the new reader can actually meet. The well-formed case is still pinned against the real wal-index by `the_backlog_follows_the_real_wal_index` (NOOP's answer must equal `mxFrame - nBackfill` read from the header, then `Some(0)` after a pass, then `> 0` after a commit), which passes unchanged.
3. **`wal_frames` (cfg(test), benches and traces) still reads `-shm` with `std::fs`.** It needs `nBackfillAttempted`, which NOOP does not return. Within a test process no second opener exists to exploit the lock loss, and its doc now says production code must not do this. The new lock test never calls it.
4. **A NOOP probe is not registered as a pass, so a `Pause` does not wait for it.** It takes no checkpoint lock and holds a WAL read lock for microseconds while it reads the schema. A backup's TRUNCATE (50 ms busy handler) or a FULL waits that out.
5. **An error or busy from NOOP means `None` (unknown).** The thread then falls back to the size rule, which is the same fallback as before. A non-WAL database reports `-1` frames, and the probe maps that to `None` rather than `Some(0)`.
6. **Probing only when a rule reads the backlog is a behaviour-neutral restriction.** `decide_with_backlog` only reads `backlog` in the size rule (`len > size_bytes`) and in the new done check (`done == Some(sig)`), and `wants_backlog` is exactly those two cases. `settled_signature` still probes once after every pass.
7. Data safety: no change to undo, transactions, backups, `Pause` or `stop`. There is no new `unwrap`, `expect` or panic path in production code. The probe's errors are swallowed by design, because the pass is an optimisation.

## Requests to master
- **OPEN_QUESTIONS line (plan item 5, not in my approved scope or paths):** "`take_snapshot` (`backup/job.rs`, `copy_file` of the main db) and `full_upload` (`sync_client/session.rs`, `std::fs::read` of the main db) open and close the collection file with `std::fs` while SQLite has it open, so on Linux and macOS each drops the process's POSIX locks on the main db file (sqlite.org/howtocorrupt.html §2.2), once per backup or upload. They are milder than the per-poll `-shm` case, but the same class of defect. Candidate fix: copy with SQLite's backup API or `VACUUM INTO`, or keep one descriptor for the storage's lifetime." Proposed as a new step `STORAGE-FD-LOCKS` (core-storage, with interop-parity for `backup/` and sync for `session.rs`).
- Dependencies, CCRs, cross-path edits: none.
- metrics: the ignore count stays at 4 (the approved probe test); this round adds no `#[ignore]`.

## Risks noticed
- macOS and Windows have no lock test (no `/proc/locks`). The code path is the same on every platform.
- The coarse-mtime override (item 3) now probes once per idle poll. If a backlog read ever got stuck at `> 0` while a pass reports complete, the thread would run one pass per poll. That cannot happen by SQLite's definition (a complete pass means `nBackfill == mxFrame`), but a disagreement between the two reads could make it repeat until the next commit.

## Gate lines
Quick gate on the 6 touched paths (checkpointer.rs, sqlite.rs, checkpoint_data_safety.rs, the two reports, my notes), after commit 63c60d57 (the report and notes commit):
- G0 PASS — rust rename (576s)
- G1 FAIL — new #[ignore] tests (4 > baseline 3) — needs a master-approved reason (240s). The 4th ignore is round 2's quiet timing probe, already approved (brief: "metrics: #[ignore] baseline 3→4 is already approved for the probe test"). This round adds no `#[ignore]`. I did not work around it.
- G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (21s)
- GATES quick: PASS G0 G8 · SKIP — · FAIL G1 (837s)

Other checks:
- `just check-fast`: exit 0 ("check-fast: OK (9 changed files)"); nextest -p jade-core: 1099 tests run, 1099 passed (1 slow), 4 skipped.
- `cargo nextest run -p jade-core data_safety`: 85 tests run, 85 passed (3 slow), 1018 skipped.
- `cargo nextest run -p jade-core checkpoint` after the fix: 39 passed.

## Round d-r1 — the flaky lock test (2026-12-03)
**Branch:** agent/core-storage/PERF-CHECKPOINT-d-r1 · **From:** e996c5e0 + origin/main ea515c49 (merge ae2b2559) · **Status:** DONE

### Cause (proven): the `/proc/locks` scan, not a lock loss
- **Repro.** `cargo nextest run -p jade-core --lib -E 'test(=storage::checkpoint_data_safety::reading_the_backlog_and_a_whole_poll_keep_sqlites_wal_index_locks)' --stress-count N`, with 4 helper processes that each hold 200 POSIX locks and keep taking and dropping 50 more (like a machine full of SQLite tests; `/proc/locks` then has about 1 000 lines). Machine load was 14-18 throughout.
  - With lock churn: **12/200, 26/200 and 37/300 failed.** Without churn, under the same CPU load: **0/300 failed**. CPU load alone does not trigger it.
  - The panics went both ways: `left: 0, right: 1`, `left: 1, right: 2`, `left: 2, right: 1`, `held = 0` ("SQLite holds no lock on its wal-index here") and `held = 3`. A real lock loss can only lower the count. A count of 2 or 3, while SQLite holds one lock range, means the scan saw lines that were not there.
- **Instrumented** (tagged `[DEBUG-shm7]`, removed before commit). At each check, the test also counted the `lock:` lines in `/proc/self/fdinfo/<fd>` of SQLite's own `-shm` descriptor. That is one record, built under the inode's lock-list lock. In 200 runs with churn, every failing check showed `MISMATCH /proc/locks=0 fdinfo=1` (9 times) or `MISMATCH /proc/locks=2 fdinfo=1` (17 times). The fdinfo count was always 1: SQLite never lost its lock.
- **Mechanism.** `/proc/locks` lists every lock on the machine and is read a page at a time (seq_file, by position). When other processes add or remove locks between two `read()` calls, the entries shift, so a line is skipped or read twice. The integration gate runs 1 120 tests, many of them SQLite, at the same time. That is the same condition as the churn.
- **The master's hypothesis does not apply to this test.** It holds `NoCheckpointer` (so it starts no thread), runs no backup, and never calls `wal_frames`/`trace_wal_frames`. nextest runs each test in its own process. A tagged `eprintln` in `wal_frames` appeared in none of the 26 failing runs' output. The std::fs read it pointed at was real, though (see item 3).

### Changes
| # | What | Change | Test and proof |
|---|---|---|---|
| A | The lock test's count was unreliable under load | `shm_locks_held_here` now sums the `lock:` POSIX lines of `/proc/self/fdinfo/<fd>` for our descriptors on `-shm` (matched by `stat` dev+inode, so it opens nothing). The assertions are unchanged. | Same churn command. Before (FROM-SHA): 12/200, 26/200 red. After: **1000/1000 green**. Revert (old counter restored with `git checkout HEAD -- file`): **37/300 red** (`left: 1, right: 2` and `left: 0, right: 1`). With the new counter and a `std::fs::read` of `-shm` put back into `wal_backlog`: **50/50 red**, `left: 0, right: 1` "reading the backlog dropped SQLite's locks". So the test still catches the real bug. |
| B | Test builds read `-shm` with `std::fs` (`wal_frames`, reached by every backup through `trace_wal_frames`) | `wal_frames` now uses the NOOP checkpoint that `wal_backlog` uses (shared `wal_counters`). `WalFrames` drops `n_backfill_attempted`, because NOOP does not report it. The bench prints `mx/backfill` (`backup/perf_bench.rs`, 4 lines). No code in any build opens `-shm` or `-wal` with `std::fs` any more (grep). | New `the_backup_checkpoint_and_its_frame_trace_keep_sqlites_wal_index_locks` (Linux). Red on the old reader: `left: 0, right: 1` "reading the WAL counters dropped…". Red again with only `trace_wal_frames`' read put back: `left: 0, right: 1` "a backup's checkpoint dropped…". Green on the fix. Both lock tests: **500/500 green** under churn. |
| C | Review round d, finding 1: probe only after complete passes | `poll_once_with` calls `settled_signature` only when the pass was complete. `Trigger::record` ignores the signature otherwise, so behaviour is unchanged. | No new test (it saves one probe, behaviour is the same). The existing trigger and poll tests pass. |

### Decisions and assumptions
1. **Rewritten tests, not weakened.** `wal_frames_reads_the_shm_header` is renamed `wal_frames_reads_sqlites_counters`. It guarded byte offsets that no longer exist. It loses the `n_backfill_attempted` assertion along with the field, and keeps every other assertion. `the_backlog_follows_the_real_wal_index` compared NOOP with the header bytes. Both sides would now be NOOP, so it got an oracle that does not come from SQLite: before any checkpoint, `mxFrame == (wal length - 32) / (page size + 24)` and `nBackfill == 0`. It passes.
2. **`nBackfillAttempted` is gone from the bench traces.** No test or decision used it. It was a diagnostic in R2. Reading it needs the `-shm` bytes, which is exactly what this round removes.
3. **The NOOP probe in a backup's test-build trace** opens a private connection for about 0.2 ms before and after the pause, then closes it before the TRUNCATE. It holds no checkpoint lock, so the TRUNCATE is unaffected (the backup and checkpoint tests pass).
4. **Out of scope:** the main db file is still opened with `std::fs` by `take_snapshot` (`backup/job.rs`) and `full_upload` (sync). Those are not my paths. Round d proposed this as `STORAGE-FD-LOCKS` and it is still open.

### Checks
- `just check-fast`: fmt and clippy clean. Its nextest step **failed 12 tests, all on a full disk**: `/home` was at 100% (784 MB free) and the errors were "database or disk is full", "No space left on device" (os error 28) and "disk I/O error", in `jade-sync-server::it` (client, media, media_store, deploy_kit, reliability) and in `jade-core::it` (`data_safety_kill_during_backup…`, `data_safety_fuzz_import_apkg…`). None of them touch this change. After the disk freed up, re-running those test groups gave **23/23 passed**. 1483 of the 1495 tests passed in the check-fast run itself.
- Quick gate, on the 5 touched paths (`checkpointer.rs`, `checkpoint_data_safety.rs`, `backup/perf_bench.rs`, this report, my notes):
  - G0 PASS — rust rename
  - G1 FAIL — new #[ignore] tests (4 > baseline 3) — needs a master-approved reason (28s). This is the same 4th ignore as round d (round 2's quiet timing probe, already approved). This round adds no `#[ignore]`. G1's nextest itself: **1495 tests run, 1495 passed, 4 skipped**.
  - G8 PASS — brand clean · Rust licences ok (2s)
  - GATES quick: PASS G0 G8 · SKIP — · FAIL G1 (110s)
- Stress, final code, with the churn helper: the original test 1000/1000, both lock tests 500/500, `test(/data_safety/)` (lib) 10/10 stress iterations passed.

Owner answers applied: A-SHIP-FAST (quick gate only; no full suites or benches). Nothing else in the "all" rows applies to a test-only fix.
Skills loaded: diagnosing-bugs, red-green-proof, m07-concurrency, ponytail, verification-before-completion.
Requests: none (no dependency, CCR or cross-path edit; `backup/perf_bench.rs` is core-storage's own bench from PERF-BACKUP/PERF-CHECKPOINT). Follow-up: `STORAGE-FD-LOCKS`, still open from round d. Possible tooling follow-up for the master: a test anywhere that parses `/proc/locks` will flake the same way under the gate's load. No test parses it now (grep: only this doc comment mentions it).
