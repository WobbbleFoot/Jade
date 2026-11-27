# WIRE-CMD-IO + PARITY-EXPORT

## Summary
- All 9 `stub!` bodies in `commands/import.rs` (4) and `commands/export.rs` (5) are real thin adapters over core via `with_col`, `with_col_job`, `mutate_job` (progress + cancel by `job_id`). `import_inspect_package` was already real.
- `import_colpkg`: validate package, forced safety backup, `close()`, core `import_colpkg` (builds beside the old file, swaps in at the end), `open()` again, also on failure. Uses only the existing public `AppState` API, so no CCR was needed.
- PARITY-EXPORT: new Rust test `scratch_deck_exports` builds a deck from scratch (new nested deck, stock Basic, custom 2-template note type, Cloze with 2 cards, tags, a media file, 5 graded reviews), asserts literal expectations, exports latest + legacy to `$ATHENA_EXPORT_DIR` with `scratch-expected.json`. `check_export.py` imports both with real `anki` 26.09.4 and compares notes, note types/templates, cards (deck/type/queue/due/ivl/factor/reps/lapses/flags), revlog and media bytes. Both formats: OK. A mutated expectation fails (checked).
- G2 wiring: `tools/gates/g02-parity.sh` runs both export tests, then the checker, when `anki` is importable; otherwise prints a SKIPPED line with the reason and says so in the G2 summary. Mismatch or a missing OK line fails the gate.

## Owner answers applied: A-Q6, A-Q20, A-P08.02, A-P08.04
- A-Q6/A-Q20/A-P08.02: core readers already apply them (no change here). A-P08.04: scratch deck round-trips through real Anki; add-on `other` data is core's job (P08.04).

## Changed files
- app/src-tauri/src/commands/{import,export}.rs (signatures unchanged; only injected managed-state params `Window`, `State<AppState>`, `State<JobRegistry>`, invisible to bindings like `jobs_cancel`)
- crates/core/src/import_export/export/{mod.rs (one `mod` line),scratch_tests.rs}
- tools/parity/check_export.py, tools/gates/g02-parity.sh, docs/orchestration/notes/interop-parity.md

## Findings
- Real Anki 26.09.4 rewrites revlog ids on import (unique, ascending, import-time); checker compares content and order only. Our packages keep source ids.
- Incident: an early `cd` put one test file and a one-line `mod` edit into the main checkout. Both were moved/reverted by plain file ops; main's `export/mod.rs` was verified identical to the original, nothing else of mine was touched there (I could not run git in main to confirm; master please check `git status` in main).
- G2 only runs at merge/checkpoint level; the quick gate does not exercise it.

## Follow-ups
- No tests for the command bodies themselves (they need a Tauri window; the helpers are tested in P09.02/03). `import_colpkg` restore flow could get a state-level test if the master wants one (needs a `.colpkg` fixture of the profile).
