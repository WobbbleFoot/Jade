# FSRS-RECOMPUTE-JOB report (core-storage)

Branch agent/core-storage/FSRS-RECOMPUTE-JOB. Owner answer A-HOOK-FSRS.

## Summary
- Core: `crates/core/src/deckconfig/fsrs_pending.rs`. `set_bool(Fsrs)` and `update_deck_config` (FSRS inputs changed) now only write marker `fsrsRecomputePending` inside their op. New `has_pending_fsrs_recompute()` and `run_pending_fsrs_recompute(&JobContext)` do the work in ONE transaction (progress `fsrs.recompute`, cancel via `Interrupted`).
- Undo choice: config change = one undo step; recompute = its own step. Undoing the recompute restores the marker, so states and marker stay consistent.
- Cancel: transaction rolls back (all or none), marker stays, rerun finishes it. Tested.
- App: `commands/config.rs::run_pending_fsrs_job` (job id `FSRS_RECOMPUTE_JOB_ID = u32::MAX - 1`, via `mutate_job`), called by `config_set_bool` and `decks_config_update`. Cancel/already-running are swallowed (the triggering op is committed). No IPC-visible signature change (added managed `State<JobRegistry>` only).
- Edited a test outside my paths: `scheduler/fsrs/memory_state/tests.rs::recompute_memory_states_for_preset` encoded the old inline-clear behaviour; updated to the new contract.
- Tests: fsrs_hook_tests (deferral, undo, cancel, progress, noop), app test with 300 notes (cancel, progress to 300/300, marker). Core lib: 62 fsrs tests green; quick gate see below.

## CCRs / follow-ups for master
1. UI: the fixed job id lets the UI cancel with `jobs_cancel(4294967294)` and listen to `progress`; the command resolves only after the job finishes.
2. A leftover marker (cancel, crash) is not re-run on open. Suggest master/profile owner call `has_pending_fsrs_recompute` + job after open (paths outside mine).
3. Marker syncs as a config key; harmless.
