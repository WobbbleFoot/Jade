# WIRE-CMD-STORE report (core-storage)

## Summary
- Replaced all 34 `stub!` bodies in `commands/{decks (15), config (6), tags (7), collection (3), maintenance (3)}.rs` with thin adapters:
  reads use `with_col(&state, ..)`, mutations use `mutate(&window, &state, ..)` (one core op, undo entry, `op_changes` broadcast), Check Database uses `mutate_job(&window, &state, &jobs, job_id, ..)` (progress events, cancellation via `JobRegistry`).
- Added `State<'_, AppState>`, `tauri::Window`, `State<'_, JobRegistry>` parameters. These are invisible to the TS bindings, so the IPC signatures are unchanged (same as the documented P09.02 pattern). No CCR needed; every core function existed.
- Tests: 8 new tests (decks incl. undo round trip and presets, config bool/json/prefs with undo, tags with undo, undo/redo status, check database progress and cancel, empty cards) against a temp profile collection. All pass (`cargo test --lib commands::`: 11 passed incl. 3 existing). Clippy `-D warnings` clean.
- Test limitation: `tauri::Window` cannot be built without the tauri `test` feature (manifest change, not mine), so tests drive the same core closures through `with_col`/`run_job` (the pattern in `profile/ops.rs`, `profile/jobs.rs`) rather than invoking the command fns. The `mutate`/`mutate_job` wrappers are covered by the platform tests.
- No `unwrap`/`expect` in non-test code.

Owner answers applied: A-Q20 (deck names go through core `add_deck`/`rename_deck`, which normalise empty parts; adapters add nothing), A-Q6 (no external data read here; ids come from core, nothing to guard), A-P16.01 (no telemetry, accounts or network in these commands).

Skills loaded: m06-error-handling, tdd
