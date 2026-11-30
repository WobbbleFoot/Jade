# PERF-BACKUP — plan (core-storage, a2eafdd83a3e3d3dc, 2026-11-30) — PLAN-OK with changes

## Problem
`maybe_backup` holds the one collection mutex for 17.3 s at 200k cards (audit §2.1). The cause is `periodic.rs:57-85` calling it inside `with_profile_blocking`.

## Approach (Anki's: `rslib/src/storage/sqlite.rs:561-575` and `collection/backup.rs:28-48`)
**Under the lock** (`start_backup`):
1. The due check, with the same rules as today.
2. Take the per-folder guard.
3. Require autocommit.
4. Run `wal_checkpoint(TRUNCATE)` with a bounded busy retry; if it stays busy, return Conflict.
5. Copy the main file to `.athena-backup-snap-<rand>.db` beside the collection (Windows share flags, as `read_locked_db_file` does).
6. Choose the stamp, with the +1 s collision bump.
7. Return a `Send + 'static` `BackupJob`.

**Off the lock** (`BackupJob::run(&JobContext)`):
1. Open the snapshot as a private Collection.
2. Run the unchanged `export_colpkg` into `.athena-backup-build-<rand>`.
3. fsync it, then verify it with PackageReader.
4. Publish with a no-clobber `hard_link` to `backup-<stamp>.colpkg`, then fsync the directory.
5. Only then thin backups with the existing `backups_to_delete`.

**The synchronous `maybe_backup` keeps its signature and behaviour.**
- It is "start + run inline".
- It waits for an in-flight job.
- It falls back to a live export for in-memory collections, or when a forced checkpoint is busy.
- The on-close backup and the A-FIX-IMPORT-1 pre-restore backup stay synchronous and fresh.

**Crash safety.**
- No `backup-*.colpkg` name exists until the final link; all temp files are dot-files.
- `list_backups`, retention and restore see only `backup-*` names.
- `start_backup` sweeps stale `.athena-backup-*` and `.athena-import-*` files older than 1 h.

**Rejected:**
- VACUUM INTO: it rewrites every page under the lock.
- A pinned read transaction: it holds the WAL for about 17 s and fights PERF-CHECKPOINT.
- The online-backup API: it needs a rusqlite feature, which is a manifest change.

## Tests first (`backup/data_safety.rs`; G3 `test(/data_safety/)`)
1. A backup taken while writes continue equals the snapshot-time dump and is restorable, with integrity and Check Database clean.
2. Runs off the lock: a deterministic barrier parks the job, and the main thread's writes and answers complete. No timing thresholds; the ≤ 1 s budget is asserted only at full size (`heavy::is_full`).
3. A crash at each stage (snapshot, build, before publish, before thinning) leaves no partial backup and deletes nothing; the next backup sweeps the leftovers and succeeds; a truncated named file is refused by `verify_fresh_backup`.
4. Naming and retention are unchanged; sync and async results are restore-equal.
5. Concurrent backups can't race (a second start returns None; N forced syncs give N valid files; the guard is released on error or drop; a reopen doesn't bypass it).
6. Unsafe snapshots are refused: an open transaction is refused, and a busy checkpoint gives Conflict or a forced fallback.
7. `storage/data_safety.rs`: after `checkpoint_truncate` the main file is complete.
8. An ignored `perf_bench` measures lock ms, wall ms and RSS at 200k cards.

## Master's answers and changes (PLAN-OK)
1. **Size:** one step, **two commits**: (a) helper + job + guards + tests 1, 2, 4–7; (b) test 3 + the stale sweep + the bench. Both commits merge together, so the sweep ships with the job.
2. **CCR-BACKUP-JOB is approved.** It adds `Collection::start_backup`, `start_backup_with` and `backup::BackupJob::run`, with no existing signature changed. Pass `GATE_CCR=CCR-BACKUP-JOB` to G5. The master updates `docs/contracts/core-api.md` at merge.
3. **Grant:** `app/src-tauri/src/profile/periodic.rs` for this step only.
   - `tick`, lines 57-95, plus the doc comment at lines 10-11, exactly as planned: start under the lock, then spawn a thread named "backup" after `with_profile_blocking` returns, and log errors.
   - Also add, in that file's tests, the app-level test "a command completes while a periodic backup runs".
   - `state.rs close_profile`, `export_backup_now` and `import.rs` stay synchronous.
   - Platform is on SIZE-CRATETYPE (`app/src-tauri/Cargo.toml` only), so there is no overlap. The core and periodic.rs changes merge together.
4. **Guard:** keep it small: a process-wide `Mutex<HashSet<PathBuf>>` + `Condvar`, ~30 lines, RAII. If it grows past that, stop and say why. It belongs in core so that sync callers need no app change and test 5 can cover it there.
5. **Optional grant accepted:** `crates/core/tests/it/data_safety_kill.rs` gets a `backup` mode that SIGKILLs a child at varied delays; afterwards every `backup-*.colpkg` restores fully and the live collection is clean. It catches fsync/link atomicity that in-process fault injection can't. Scale its iterations with the heavy-cases helper (reduced by default, full at checkpoint and nightly), as the other kill tests do.
6. **PERF-CHECKPOINT goes after this,** building on `checkpoint_truncate`. Note in the report what it must provide: a small WAL at backup time, and no long-held reader.
7. **Windows share-flag copy:** native CI on main covers it. Say so in the report.
8. **Measurement:** "QUIET SLOT NEEDED: ~10 min" (200k probe build + 3 timed runs each, before and after).
9. **Machine:** the build waits until the WARMUP-SCREENS proof slot ends (07:45Z).
