# FSRS-RESUME-ON-OPEN report (core-storage)

Branch agent/core-storage/FSRS-RESUME-ON-OPEN. Owner answer A-HOOK-FSRS.

## Summary
- `commands/config.rs`: new `run_pending_fsrs` (runtime-free core: marker absent = nothing; else `run_job` on `FSRS_RECOMPUTE_JOB_ID`; cancel / already-running swallowed) and `resume_pending_fsrs_on_open(&AppHandle)` which spawns it in the background (progress events to all windows). `run_pending_fsrs_job` (window version) now shares the core.
- Hooks (cross-path, thin one-liners): `lib.rs` setup after `JobRegistry` is managed (launch); `commands/profiles.rs::profiles_open` after a real switch. Neither waits for the job.
- `profile/jobs.rs::emit_progress` made `pub(crate)` and generic over any emitter (Window or AppHandle).
- No double run: the job registry rejects a second start of the same id; a finished marker means the second call returns before starting a job.
- Tests (`commands::config::fsrs_job_tests`): marker set -> runs once, cleared, progress seen, second open runs nothing; interrupted run (rolled back, marker stays) -> resume finishes; running job left alone; no marker -> no job. 7 fsrs tests green. Time unchanged (Clock via AppState).

## Cross-path edits
`app/src-tauri/src/lib.rs`, `app/src-tauri/src/commands/profiles.rs`, `app/src-tauri/src/profile/jobs.rs` (platform's), each a few lines.

## Follow-ups
- `import_colpkg` restore (reopens the collection) does not call the hook; add one line there if wanted.
- Job still holds the collection lock (unchanged).

## Gates
quick: G0 PASS (434s), G1 PASS rust 1264 (1039s), G8 PASS. No G-line other than those ran at quick level.
