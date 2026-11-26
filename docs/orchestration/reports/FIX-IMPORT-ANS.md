# FIX-IMPORT-ANS — owner answers on import (+ CCR-17)

## Summary
- Status: DONE. The gate results are at the end of this report.
- Branch: agent/interop-parity/FIX-IMPORT-ANS = the P08.05 head (which includes P08.03 and P08.04) with P08.06 merged in.
  - The merge needed one fix: P08.06 had its own copy of `note_id_by_guid`, which duplicated P08.03's, so I removed it.
- **A-Q6 (range guard):**
  - Every id, mtime and usn read from a package must lie within ±(2⁵³−1).
  - The check runs in two places in `foreign/validate.rs`:
    - `prescan`: raw SQL over notes, cards, revlog, note types, decks and presets, before anything is narrowed to the model's types;
    - `check_ranges`: on the read model, covering schema-11 JSON objects, template mtimes/usns, target deck ids, the col row, config, tags and graves.
  - CSV notetype/deck numeric ids are checked as well.
  - The error is `ImportFailed` with `details: {reason: "idOutOfRange", object: "<kind> <id>", field, value}`. This is the CCR-17 shape; `field` and `value` are extra diagnostics. The message names the object and the field.
- **A-Q20:** imported deck names drop empty `::` parts. `A::::B` becomes `A::B` in both apkg (including names stored with an empty native component) and CSV, and every cleanup is counted.
- **A-P08.02 + CCR-17:** `ImportLog` gains three fields:
  - `fixed_values: u32` counts negative counters clamped to 0, Easy Days lists of the wrong length reset, deck names cleaned up, and note field counts fixed.
  - `dropped_other: u32` (see P08.07).
  - `backup_path: Option<String>`.
- **Behaviour fix while here:** a note with more fields than its note type now has the extras appended to the last field, like Anki's `fix_field_count`. Before this, they were truncated, which lost data.
- **CCR-17:** `export_note_csv(out, options, job: &JobContext)` reports progress and can be cancelled. The Tauri command (still a stub) takes `job_id: Option<u32>`.
- Contracts: `docs/contracts/public-api.txt` regenerated; `core-api.md` and `ipc.md` updated. **Master:** please run `just bindings` at merge.
- Tests:
  - `apkg/answers_tests.rs`: the real-Anki fixture is patched with SQL to test out-of-range values on note, card, deck and revlog, the boundary value 2⁵³−1 passing, the deck name `Lang::::Japanese Vocab`, and the fix counts (3 clamps + 1 Easy Days + 1 field count, while a clean package reports 0).
  - Text tests: CSV ids out of range, a CSV deck `A::::B`, and export progress/cancel.

## Decisions & assumptions
- Owner answers applied: A-Q6, A-Q20, A-P08.02 (and A-P08.04, see P08.07.md).
- `backup_path` is always `None` from core. The import API has no backup folder; the app layer calls `maybe_backup(.., true)` before importing and fills it in (WIRE-P08.05).
- A usn between i32::MAX and 2⁵³−1 is in range for A-Q6 but doesn't fit our `Usn(i32)`. Such a row still fails, but as `corrupt` (only seen in deliberately crafted files).
- The per-kind breakdown of fixes is internal (`ImportFixKind`). Only the total crosses IPC, as CCR-17 specifies.

## Gates (I read every log in full)
- Quick gates (target/fia-gates.log): the first run failed G0 on clippy `manual_is_multiple_of` in other_store.rs, which I fixed. G1 failed only on `athena-app tests::bindings_are_up_to_date`, which is expected after CCR-17 changed the public types.
- After the fix: `cargo fmt --check` passes; `cargo clippy --workspace --all-targets -D warnings` passes (target/fia-clippy.log); `cargo nextest run --workspace --no-fail-fast` ran 720 tests, 719 passed and 1 failed. The one failure is `bindings_are_up_to_date` (target/fia-nextest.log). It passes after `just bindings` (master).
- G8 passed on the first run.
