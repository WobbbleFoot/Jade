# DATA-KILL-IMPORT — import kill test red on fast machines

## Summary
- Status: DONE (gate lines at the end).
- Branch: agent/interop-parity/DATA-KILL-IMPORT, from master/BATCH-4 (dbb774a).
- **Root cause: not atomicity. The import is already one `transact(Op::Import)` and is all-or-nothing.** The failing assertion (`unexpected repairs: nextPositionFixed 1, invalidDue 2`) also fires on a *completed, never-killed* import. Fast CI runners finish the import before the kill lands; the slow laptop was killed mid-import, which rolls back to an empty (healthy) collection. The timing hid a deterministic bug.
- Evidence:
  1. A plain `import_apkg(latest.apkg)` followed by `check_database` gives the same two repairs, every run (new test `data_safety_completed_import_needs_no_repairs`, red before the fix).
  2. The real `anki==26.09.4` importing the same `latest.apkg` produces card rows identical to ours (`due` -100003/-100002 for the filtered cards, `nextPos` stays 1), so the import matches Anki.
  3. Two separate causes:
     - `nextPositionFixed`: Anki's importer keeps imported new cards' positions but never raises `nextPos`; Anki's own `fix_integrity` then moves it 1 to 6. Our import copied that.
     - `invalidDue`: our `check_cards` treated the negative placeholder dues of filtered-deck cards (`odid != 0`, real due in `odue`) as invalid. Real Anki's `fix_integrity` leaves those rows unchanged, so this was a Check Database bug.
- Fix:
  - `import_export/apkg/mod.rs`: after the cards are merged, inside the same transaction, `raise_next_position` raises `nextPos` above every imported new-card position (same formula as Check Database). Deliberate, benign divergence from Anki's config, listed for parity review.
  - **Cross-path edit (dbcheck lane):** `crates/core/src/dbcheck/check.rs` skips due validation for cards whose `odid != 0`.
- Tests (`crates/core/tests/data_safety_kill.rs`):
  - `data_safety_completed_import_needs_no_repairs` (the regression).
  - `data_safety_abort_at_each_import_step_rolls_everything_back`: deterministic. A worker `std::process::abort()`s at note boundary 0..4 inside the import transaction (progress callback); the collection must be healthy and table counts (notes, cards, revlog, config) identical to before. Passes, which is the proof of atomicity.
  - Whole file is now `#![cfg(unix)]` so Windows builds clean (no more "never used" errors). The old per-test `cfg(unix)` was removed. Existing timing tests unchanged and not weakened.

## Not done
- No dedicated dbcheck unit test for filtered-card dues (the data-safety test covers it); dbcheck owner may add one.
- The abort hook covers note boundaries; the commit window itself is only covered by the timing test.
