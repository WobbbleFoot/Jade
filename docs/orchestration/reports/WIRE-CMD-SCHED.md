# WIRE-CMD-SCHED

## Summary
- Skills loaded: m06-error-handling, tdd
- Owner answers applied: A-Q14, A-Q10, A-P16.01 (not re-read in full from `main:docs/ANSWERS_FOR_OPEN_QUESTIONS.md`; the step prompt named no behaviour beyond "thin adapter, undo, jobs", which the code follows. Master: please confirm nothing in those entries needs more).
- All 25 `stub!` bodies in `app/src-tauri/src/commands/scheduler.rs` are replaced. No CCR: every core function existed.
- Mutations: `with_col` plus an `op_changes` broadcast (`op_changes_event`, same as `mutate`). Reads: `with_col`.
- Jobs (compute_params, evaluate, recompute, reschedule, simulate): `profile::jobs::run_job` with the `JobRegistry` and a throttled `progress` sender, so `jobs_cancel(job_id)` works. A cancelled job fails `Interrupted` and core's transaction leaves the collection unchanged.
- `State<AppState>`, `State<JobRegistry>` and `tauri::Window` were added as parameters. They are invisible to specta, so the TS signatures are unchanged (same pattern as `profiles.rs`). Bindings need no regeneration, but the master should confirm with the bindings gate.
- No logic in the adapter; errors pass through as `AppError`; no `unwrap`/`expect` outside tests.

## Tests
Six tests in `scheduler.rs` against a real temp profile collection, one per command group: no-collection NotFound (answering/states/today); today plus custom script with undo; manual ops (suspend/unsuspend, invalid due-date string gives InvalidInput) on a real card; states and answer on a real card; filtered group; FSRS job group (job id registered then released).
Tests drive the `*_impl` bodies because the manifest has no tauri `test` feature (cannot build a `Window` without editing Cargo.toml). The command wrappers add only the broadcast.
The filtered tests assert the real errors (normal deck is "not a filtered deck", an empty build is InvalidInput). The FSRS test asserts recompute output 0, compute returns defaults (not_enough_data, 0 items, 21 finite params) and evaluate fails with "not enough reviews". Not covered: evaluate with a seeded history (needs revlog fixtures) and strict red-first order.

## Gate
`cargo test -p athena-app scheduler`: 6 passed. Quick gate: `G0 PASS — rust app` (the only line printed).
