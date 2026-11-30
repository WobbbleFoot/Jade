# Handoff PERF-BACKUP — periodic backup off the collection lock    (handoff 1, 2026-11-30)
**Agent:** core-storage · **Branch:** agent/core-storage/PERF-BACKUP · **Base:** main@a49ec9b
**Dispatch:** approved plan `docs/orchestration/plans/PERF-BACKUP.md`; CCR-BACKUP-JOB approved; grants `crates/core/src/backup/`, `app/src-tauri/src/profile/periodic.rs`, `crates/core/tests/it/data_safety_kill.rs`. Two commits (a), (b). Stop at PARTIAL with `QUIET SLOT NEEDED: ...` after the quick gate.

## Done (committed)
- (a) `storage/sqlite.rs::checkpoint_truncate` (bounded busy retry, Conflict `transactionOpen` / `checkpointBusy`), `backup/job.rs` (folder guard, Scratch, Plan, BackupJob, start_backup, backup_now with live fallback), `backup/mod.rs` (maybe_backup_with -> backup_now), `periodic.rs` (tick_start + "backup" thread), tests `backup/data_safety.rs` (1, 2, 4, 5, 6), `storage/data_safety.rs` (7), periodic app test.

## In progress (exact next action)
- (b): stale sweep in `job.rs::plan_backup`, `backup/data_safety.rs` crash test per stage + truncated-file refusal, `backup/perf_bench.rs` (ignored), kill mode `backup` in `crates/core/tests/it/data_safety_kill.rs` (written, uncommitted).
- NEXT: write the sweep, run `cargo test -p athena-core --lib -- backup::`, run the kill test, commit (b), quick gate, report, `QUIET SLOT NEEDED`.

## Decisions / notes
- Sync `maybe_backup` falls back to a live export on ANY snapshot Conflict (not only forced), to keep old behaviour.
- `plan_backup` creates the backup folder before the due check (guard needs a canonical path).
