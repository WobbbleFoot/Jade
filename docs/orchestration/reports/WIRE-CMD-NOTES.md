# WIRE-CMD-NOTES report

Branch: `agent/templates/WIRE-CMD-NOTES`. Files touched: `app/src-tauri/src/commands/{notes,notetypes,media,render}.rs` only.

## Summary
- All 30 stubs wired (notes 12, notetypes 9, media 6, render 3) as thin adapters over athena-core.
  No CCR needed: every core function already existed. No stub left.
- Reads use `with_col`; every mutation uses `mutate` (one core `transact` op, op_changes broadcast).
  Jobs (`media_check`, `notes_generate_latex`) use `with_col_job`, passing the job context through.
- Injected `State<AppState>`, `tauri::Window`, `State<JobRegistry>` params added; these are invisible
  to the TS bindings (documented in `profile/ops.rs`), so IPC signatures are unchanged.
- Render commands return core `RenderedCard` untouched; the adapter never reads card HTML (ADR-0006).
- No unwrap/expect in non-test code.

## Tests
- Per group, against a temp profile (`TempDir` + `AppState::open_on_launch`): notes add/get/card_ids/
  update/fields_check/remove + undo; closed collection -> NotFound; notetypes stock/add/get/
  card_removals/clone/remove + undo; media add/restore/empty trash; render card, note preview,
  notetype live preview.
- Limitation: tauri's `test` feature is not enabled (manifest is off-limits), so a `Window` for
  `mutate` cannot be built. Tests run the same core calls through `with_col`; the `mutate` /
  `with_col_job` wrappers are covered by `profile/ops.rs` and `profile/jobs.rs` tests.
- Not covered by an integration test: find_duplicates, image-occlusion commands, latex, media_check/
  trash_unused/tag_missing (core has its own tests for these; adapters are one-line).
- `cargo test --lib commands::` : 8 passed. Gate result: see below.

## Owner answers applied
A-Q12 (CSS url() stays a media reference: adapters call core media check unchanged, no filtering),
A-Q6 (ids here come from the app's own UI, not external readers; nothing to add in adapters),
A-P16.01 (no telemetry, accounts or upsells introduced).

## Skills loaded
m06-error-handling, tdd
