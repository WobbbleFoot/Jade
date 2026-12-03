# Report STORAGE-FD-LOCKS — read the open collection only through SQLite
**Agent:** core-storage · **Branch:** agent/core-storage/STORAGE-FD-LOCKS · **Head:** see the final commit (code at 01864235) · **Base:** main@47827f75
**Status:** DONE

## Summary
- `SqliteStorage::copy_to(dst)` (storage/sqlite.rs) copies the open collection, WAL pages included, with SQLite's online backup API (rusqlite `Backup::new(&db, &mut dst).step(-1)`, one read transaction). `dst` must already exist (opened without CREATE or URI parsing) and gets `synchronous=OFF`. An open transaction gives `Conflict` `transactionOpen`; Busy or Locked gives `Conflict` `checkpointBusy`, so `backup_now` falls back to the live export as before.
- Backup `take_snapshot` (backup/job.rs) keeps `checkpoint_truncate`, creates the scratch file with `create_new`, then calls `copy_to`. `copy_file` and its Windows share-mode block are deleted.
- `full_upload` (sync_client/session.rs) copies into a `TempFile` `.upload.db` in the collection's folder, reads that file and drops it. The FULL checkpoint and the "collection busy; try again" error are gone (master-approved). `SqliteStorage::checkpoint_full` had no other caller, so it is deleted.
- `storage/lock_observer.rs` (test-only, Linux): `posix_locks_held_here(file)` generalises PERF-CHECKPOINT-d r1's fdinfo counter to any file. The existing `-shm` tests now call it. It never reads `/proc/locks`.
- ANKI_ANALYSIS §21 (Backups) records the deviation from Anki.
- "Done when" (plan):
  - ✔ R1 `backup::data_safety::data_safety_a_backup_keeps_sqlites_lock_on_the_collection_file`: red on 47827f75 (`taking the snapshot dropped SQLite's locks ... left: 0 right: 1`), green with the fix, red again with job.rs/sqlite.rs/session.rs/checkpointer.rs reverted to the base (`left: 0 right: 1`).
  - ✔ R2 `storage::checkpoint_data_safety::a_full_upload_keeps_sqlites_lock_on_the_collection_file` (UploadRecorder fake transport): red on the base (`the full upload dropped SQLite's locks ... left: 0 right: 1`), green with the fix, red again on revert.
  - ✔ G1 `storage::checkpoint_data_safety::a_full_upload_carries_commits_that_are_still_only_in_the_wal`: green on the base, because the FULL checkpoint covers it. It goes red on the mutant "checkpoint removed + `std::fs::read(&path)` restored" (`the upload left out a commit that was only in the WAL`) and is green with the fix. It also checks that no `.athena-*` temporary is left behind.
  - ✔ start_backup measured before and after on backup/perf_bench.rs (below).
- Quick gates: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (6s)`. G0 `PASS — rust rename (reused: clippy)`, G1 `PASS — rust (reused)` (it reused check-fast's run on the same tree: 1527 run, 1527 passed, 4 skipped, jade-sync-server's full-upload tests included), G8 `PASS — brand clean · Rust licences ok`.
- `just check-fast`: `check-fast: OK (10 changed files)` (fmt, clippy, nextest over jade-app/cli/core/sync-server/testkit).

### start_backup at 200k cards (perf_bench_backup_lock_time, release, `JADE_HEAVY_CASES=full`, `TMPDIR` on ext4 under $HOME)
| | lock_ms (start_backup) | truncate_ms | copy_ms | load1 |
|---|---|---|---|---|
| before (47827f75 code), 3 runs | 24, 24, 25 | 6.9, 8.1, 6.8 | 16.8, 15.8, 17.7 | 2.1, 1.1, 1.1 |
| after (fix), 3 runs | 63, 62, 70 | 7.2, 7.2, 9.5 | 55.8, 55.2, 60.0 | 1.6, 1.4, 1.3 |

The lock takes about 40 ms longer, all of it in the copy. The backup API copies page by page through the pager, while `std::io::copy` used an in-kernel copy. The time is still far under the 1000 ms budget, and job_ms (12.7-13.6 s) and peak RSS (312 MiB) did not change. I tried no tuning (the plan named only `synchronous=OFF`). Logs: scratchpad `bench-before-{1,2}.log`, `bench-after-{1,2,3}.log`. The first "before" run's log was overwritten by the script's run 1; its numbers above come from the copy printed during this session.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `data_safety_a_backup_keeps_sqlites_lock_on_the_collection_file` (backup/data_safety.rs) | taking a snapshot leaves every POSIX lock SQLite holds on the collection file; the backup restores with the deck and passes Check Database; no temporaries are left | howtocorrupt §2.2; ANKI_ANALYSIS §21 |
| `a_full_upload_keeps_sqlites_lock_on_the_collection_file` (storage/checkpoint_data_safety.rs) | a full upload leaves those locks | same |
| `a_full_upload_carries_commits_that_are_still_only_in_the_wal` (same file) | the uploaded file contains commits that never reached the main file, and the upload temp file is removed | ADR-0008 |
| changed: `a_full_upload_during_a_pass_neither_fails_busy_nor_interrupts_it` (was `..._pauses_it_instead_of_failing_busy`) | an upload while a pass holds the checkpoint lock and a writer holds the write lock still succeeds and carries the whole collection; it now also asserts the upload does **not** interrupt the pass (was: did) | PERF-CHECKPOINT-c |

## Decisions & assumptions
Owner answers applied: A-SHIP-FAST (quick gate only before merge: check-fast plus quick gate, no Playwright/full suites), and the other "all" rows (A-OWNER-0205: nothing step-specific). No row is indexed to this step.
Skills loaded: m07-concurrency, red-green-proof, m13-domain-error, ponytail, verification-before-completion.
1. **The PERF-CHECKPOINT-c upload test changed (surprise, not in the plan).** It asserted `interrupts_sent() > 0`, which is the mechanism the approved plan removes (no FULL checkpoint, so no pause). I kept every outcome check (upload succeeds, nothing is left paused, the upload holds the deck written before it) and turned the mechanism assertion into `interrupts_sent() == 0`. That is a stronger guarantee: the upload no longer disturbs our pass. Its release condition also had to change. The test writer used to be released only once a pause interrupted the pass or the upload returned. The upload writes its sync stamps after the server answers, and that write waited 5 s for the test's writer, failing with `database is locked`. The watcher now releases once the transport has received the body, so the collection is still read while both locks are held. On the base code the test fails at `the upload interrupted the pass left: 1 right: 0`.
2. **The lock count takes the max over descriptors, not the sum.** POSIX locks belong to the process, so every descriptor on the inode lists the same locks, and SQLite keeps one descriptor per connection on the main file (`-shm` has one, so the shm tests are unchanged).
3. **The observer module is declared `#[cfg(test)]` and gates itself with `#![cfg(target_os = "linux")]`.** With `cfg(all(test, linux))` on the declaration, clippy's allow-unwrap-in-tests does not recognise it as test code.
4. **The deviation note went into ANKI_ANALYSIS §21, not §20 as the plan said.** §21 is "Undo, integrity checks and backups"; §20 is the formats. The note covers the backup and the full upload, and cites `collection/backup.rs:41-42`, `sync/collection/upload.rs:46-47` and `sqlite3.c` 60849 (`pager_unlock`).
5. **The upload's error changed.** A busy copy is now `Conflict` (`checkpointBusy`) where the busy FULL checkpoint was `Db` "collection busy; try again". The only cause left is SQLite being unable to take a read lock. The uploaded bytes are an equivalent database, not a byte copy of the file. The page-1 header keeps the WAL version bytes, like the old copy.
6. **The snapshot `create_new` failure path is unchanged.** As before, if `create_new` fails because the random 64-bit name exists, the Scratch drop removes that path. This behaviour predates this step and I did not touch it.

## Requests to master
- Dependencies: none (rusqlite feature "backup" was already added by the master in 47827f75).
- CCRs: none (all changed items are `pub(crate)`).
- Cross-path edits: none beyond the grant.
- Follow-ups: MIGRATE-COPY-LOCKS (profile/migrate.rs copies, once it gets a caller), as the plan notes. Optional: if the +40 ms under the lock matters, try `journal_mode=OFF` on the destination or a larger step, measured on perf_bench.
- Notes on `record`: my worktree's `notes/core-storage.md` started from the `record` checkout's newer copy (main's copy lacked the PERF-CHECKPOINT-d r1 line); please take this version.

## Risks noticed
- `storage/data_safety.rs` tests (lines ~264, ~1061) still copy the main file with `std::fs` while a collection is open. They are test-only and out of scope, but they drop SQLite's locks inside that test process.
- The Windows share-mode copy is gone. SQLite's own handle now does the reading, so there is no second handle to conflict. Native CI on main will cover it.
