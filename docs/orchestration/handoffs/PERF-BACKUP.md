# Handoff PERF-BACKUP — periodic backup off the collection lock    (handoff 2, 2026-11-30)
**Agent:** core-storage · **Branch:** agent/core-storage/PERF-BACKUP · **Base:** main@a49ec9b
**Dispatch:** approved plan `docs/orchestration/plans/PERF-BACKUP.md`; CCR-BACKUP-JOB approved; grants `crates/core/src/backup/`, `app/src-tauri/src/profile/periodic.rs`, `crates/core/tests/it/data_safety_kill.rs`. Two commits (a), (b). Stop at PARTIAL with `QUIET SLOT NEEDED: ...`; no timing before the master says "quiet slot: go".

## Done (committed)
- (a) 78fda3f: checkpoint_truncate, backup/job.rs, periodic.rs, tests 1,2,4,5,6,7 + app test.
- (b): stale sweep, test 3 (crash at every stage + truncated file), `backup/perf_bench.rs` (ignored bench + untimed fill test), kill mode `backup`, notes.

## In progress (exact next action)
- Quick gate: `tools/gates/run.sh --level quick --paths <changed>` (G5 with `GATE_CCR=CCR-BACKUP-JOB`), then report `docs/orchestration/reports/PERF-BACKUP.md` and stop with `QUIET SLOT NEEDED`.
- After "quiet slot: go": 200k run of `perf_bench_backup_lock_time` (3 runs: `ATHENA_HEAVY_CASES=full cargo test -p athena-core --release --lib perf_bench_backup_lock_time -- --ignored --nocapture`), and the "before" figure = its `live_ms` (old pipeline, same build). Put numbers in the report, delete this file in the final commit.

## Decisions
- Sync `maybe_backup` falls back to a live export on ANY snapshot Conflict (not only forced) to keep the old behaviour.
- `plan_backup` creates the backup folder before the due check (the guard needs a canonical path).
- Never ran the bench (timing) before the quiet slot; `perf_bench_fill_builds_the_expected_rows` checks the generator only.
