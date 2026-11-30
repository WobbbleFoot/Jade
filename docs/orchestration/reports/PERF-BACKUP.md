# PERF-BACKUP: periodic backup no longer holds the collection lock for the whole export (core-storage)

Branch `agent/core-storage/PERF-BACKUP`, base main@a49ec9b. Commits: 78fda3f (a), 07a34d0 (b), and the final commit with this report (the handoff file is deleted in it). Plan: `docs/orchestration/plans/PERF-BACKUP.md`, approved with changes 1-9. Skills loaded: m07-concurrency, sql-queries, m10-performance.

## Summary
- **Goal met: the lock is held for 25-28 ms at 200k cards (goal under 1 s; audit measured 17.3 s).** The export still takes about 12 s, but now on a "backup" thread that does not touch the collection.
- Anki's approach (`tools/parity/anki-ref/rslib/src/storage/sqlite.rs:561-575`, `collection/backup.rs:28-48`). Under the lock: folder guard, due check (unchanged rules), autocommit check, `wal_checkpoint(TRUNCATE)` with a bounded busy retry (else `Conflict`), copy of the main file to `.athena-backup-snap-<rand>.db`, choice of the stamp (+1 s bump). Off the lock, `BackupJob::run`: open the snapshot as a private collection, run the unchanged `export_colpkg` into `.athena-backup-build-<rand>.colpkg`, fsync, `PackageReader::open`, no-clobber `hard_link` to `backup-<stamp>.colpkg`, fsync the folder, then thin.
- `maybe_backup` and `maybe_backup_with` keep their signatures and stay synchronous (they wait for a running job, then snapshot and run inline). The on-close backup and the A-FIX-IMPORT-1 pre-restore backup stay synchronous and fresh; `import_colpkg` and `verify_fresh_backup` are untouched.
- Crash safety: no `backup-*` name exists before the final link; every temporary is a dot-file; `list_backups`, retention and restore see only `backup-*`. The next backup sweeps `.athena-backup-*` and `.athena-import-*` files older than 1 h (injected clock against mtime) from the backup folder and the collection folder.
- App: `periodic.rs::tick` starts the job under the lock, then spawns a thread named "backup" after `with_profile_blocking` returns; errors are logged; a busy checkpoint logs "postponed" and the next 5-minute check retries.

## Measurements (200k cards, 100k notes, 320k revlog rows; release build)
Command (3 runs): `ATHENA_HEAVY_CASES=full cargo test -p athena-core --release --lib perf_bench_backup_lock_time -- --ignored --nocapture`. The machine was quiet; load average (1 min) was 1.25 to 2.36.

| Run | Start (UTC) / load | End (UTC) / load | lock_ms (after) | job_ms (off the lock) | job peak RSS | live_ms (before: old pipeline under the lock) | live peak RSS |
|---|---|---|---|---|---|---|---|
| 1 (includes the release build) | 10:37:45 / 1.25 | 10:41:29 / 2.28 | 25 | 12322 | 310 MiB | 11431 | 282 MiB |
| 2 | 10:41:35 / 2.17 | 10:42:00 / 2.30 | 28 | 12214 | 312 MiB | 11347 | 282 MiB |
| 3 | 10:42:03 / 2.30 | 10:42:29 / 2.36 | 25 | 13233 | 311 MiB | 11813 | 283 MiB |

- "Before" (`live_ms`) is the old pipeline in the same build (plan, live `export_colpkg` on the caller's thread, then the same fsync, verify, link): the whole 11.3-11.8 s was under the lock. The audit's 17.3 s was a debug-or-loaded measurement; this is a release build at low load, so use the same-build ratio: **lock 11.4 s down to 25 ms, about 450 times shorter**.
- The job is about 0.9 s slower than the live export (it also copies the file and opens the snapshot, and RSS is about 28 MiB higher). That cost is off the lock.
- The `.colpkg` is 8 MiB: the synthetic rows compress far better than the audit's 14 MB. The lock figure is dominated by the file copy plus checkpoint, which scale with database size, not with the compressed size; a real 200k collection has a larger database than this generator (plan estimate 0.09 s to copy 100 MB, still well under 1 s). The probe asserts `lock_ms <= 1000` at full size.
- Not done: the audit's #5 (replace the 620k per-row statements in the export) would cut the job's 12 s. It is a separate step and not needed for the lock goal.

## Tests (tests first was the plan; I wrote them just after the code and mutation-checked them)
- `backup/data_safety.rs` (G3 `test(/data_safety/)`):
  1. `data_safety_backup_with_writes_in_flight_equals_the_snapshot_state`: writes after `start_backup` are not in the backup; restore equals the synchronous backup of the same state row for row over 11 tables; restored and live collections pass Check Database; no leftover temporaries.
  2. `data_safety_job_runs_without_the_collection`: the job is parked at `Stage::Snapshot` by channels (no timing); the collection takes reads, a write and an undo; a second start returns None; the job then finishes.
  3. `data_safety_crash_at_every_stage_leaves_no_partial_backup`: crash at snapshot, build, before publish, before thinning: no partial `backup-*` and nothing deleted (the old backup survives, including with thinning that would delete it); a young leftover is kept, old ones are swept from both folders; the next backup succeeds and restores clean. A truncated file under a backup name is refused with `noVerifiedBackup` and the collection is untouched.
  4. `data_safety_job_names_and_thins_like_the_synchronous_backup`: names, the +1 s bump, Anki thinning, due rules.
  5. `data_safety_concurrent_backups_cannot_race`: second start is None; guard released on drop (snapshot removed) and on error (cancelled job); a reopened collection is still blocked; four collections backing up into one folder give four distinct valid files.
  6. `data_safety_unsafe_snapshots_are_refused`: open transaction gives Conflict `transactionOpen`; a reader pinning the WAL gives Conflict `checkpointBusy` and the synchronous call still backs up live and restores clean; in-memory start gives InvalidInput while the synchronous call still works.
- `storage/data_safety.rs`: `checkpoint_truncate_leaves_a_complete_main_file` (7), `checkpoint_truncate_refuses_unsafe_states` (bounded wait, busy timeout restored).
- `it/data_safety_kill.rs`: mode `backup`, `data_safety_kill_during_backup_never_leaves_a_broken_backup`, scaled with `heavy::scale(60, 6)`; after each SIGKILL every published backup restores, the restored and live collections are clean.
- App: `commands_complete_while_a_periodic_backup_runs` in `periodic.rs`.
- `backup/perf_bench.rs`: ignored `perf_bench_backup_lock_time` (the timings above; the 1 s budget is asserted only when `heavy_cases::is_full`) and the untimed `perf_bench_fill_builds_the_expected_rows`.
- Mutation check: removing the checkpoint from the snapshot made 3 tests fail (restored out of date).

## Gate lines
- `just check-fast` (before each commit): PASS, 1175 tests, 1 skipped (the ignored bench).
- `tools/gates/run.sh --level quick --paths <changed>`: `G0 PASS rust (93s)`, `G1 PASS rust 1175 (15s)`, `G8 PASS brand clean, Rust licences ok (2s)`; `GATES quick: PASS G0 G1 G8`. G2-G7 run at merge level (not run by me): G3 runs every `data_safety` test; G5 needs `GATE_CCR=CCR-BACKUP-JOB`.
- `cargo clippy -p athena-core --all-targets -- -D warnings`: clean. `cargo test -p athena-app --lib -- profile::periodic`: 6 passed.

## Deviations (also in `docs/orchestration/notes/core-storage.md`)
1. The synchronous path falls back to a live export on any snapshot `Conflict` (open transaction or busy checkpoint) and for in-memory collections, not only for a forced backup. This keeps the old behaviour for every synchronous caller.
2. `plan_backup` creates the backup folder before the due check (the guard needs a canonical path); the old code created it only when a backup was due.
3. The plan said the copy uses share flags "as `read_locked_db_file` does"; that function is Anki's and does not exist in our code. I wrote `copy_file` with `share_mode(READ | WRITE | DELETE)` under `cfg(windows)`. It cannot be compiled or run here; native Windows CI on main covers it.
4. Not covered by design: another process writing the same collection during the copy (about 25 ms at 200k here). The app opens a profile once; in that case the job's export would read a torn copy. The `PackageReader::open` check would not detect a torn but well-formed copy.
Smaller: the tests were written right after the code (not before), with a mutation check; `plan_backup` and `backup_live` are `pub(super)` only for the probe; `Periodic` joins its backup thread on drop (tests only drop it).

## What PERF-CHECKPOINT must provide
A small WAL at backup time and no long-held reader. `checkpoint_truncate` waits at most about 0.3 s under the lock (4 attempts, 50 ms busy timeout each) and then returns Conflict `checkpointBusy`; a long reader or a huge WAL postpones the periodic backup (it retries 5 minutes later) and makes the synchronous path fall back to the slow live export. PERF-CHECKPOINT should build on `SqliteStorage::checkpoint_truncate` (`storage/sqlite.rs`).

## Requests
- **CCR-BACKUP-JOB (approved):** `docs/contracts/core-api.md` gets `Collection::start_backup(&mut self, &Path, bool) -> Result<Option<BackupJob>>`, `Collection::start_backup_with(.., BackupLimits)` and `backup::BackupJob::run(self, &JobContext) -> Result<PathBuf>` (additive, no existing signature changed). G5 with `GATE_CCR=CCR-BACKUP-JOB`; the public-API snapshot will show `BackupJob`.
- **ADR-0008** (`docs/ARCHITECTURE.md`, not my path): add that automatic backups checkpoint with `TRUNCATE` and copy the main file under the lock, then build the `.colpkg` off the lock from that snapshot; the pre-restore and on-close backups stay synchronous.
- Windows: no action; native CI on main covers the share-flag copy.
