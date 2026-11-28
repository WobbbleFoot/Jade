# NEXTPOS-PARITY report

## Summary
.apkg import no longer raises `nextPos` (matches Anki). Check Database's filtered-card (`odid != 0`) due validation now follows Anki's SQL instead of skipping those rows. Gate output and parity results are in the final message.

Source read: `ankitects/anki` tag 26.09.4, raw files fetched over HTTPS (`rslib/src/dbcheck.rs`, `rslib/src/storage/card/{mod.rs,fix_due_new.sql,fix_due_other.sql,fix_odue.sql,fix_ivl.sql}`, `rslib/src/config/mod.rs`). The installed PyPI `anki` wheel carries no SQL source, only the compiled bridge.

## Anki behaviours and what they were matched to
1. Import never touches `nextPos`: nothing under `rslib/src/import_export/package/apkg/import/` writes `NextNewCardPosition`. Only `dbcheck.rs`:
   `fn update_next_new_position(&mut self) -> Result<()> { let pos = self.storage.max_new_card_position().unwrap_or(0); self.set_next_card_position(pos) }` (run at the end of `check_database`, before `maybe_fix_invalid_ids`), where `max_new_card_position` is `select max(due)+1 from cards where type=0`.
   Athena: `raise_next_position` and its call are deleted.
2. Due validation does not skip filtered cards. `fix_card_properties` (`storage/card/mod.rs`) runs these over every row:
   - `fix_due_new.sql`: `type = 0 AND queue != 4 AND due >= 1000000` -> `1000000 + due % 1000000`.
   - `fix_due_other.sql`: `queue = 2 AND due > 100000` -> today; otherwise `min(max(round(due), -2147483648), 2147483647)`.
   - `fix_odue.sql`: `odue > 0 AND (type = 1 OR queue = 2) AND NOT ?3(v1) AND NOT odid` -> 0; otherwise round and clamp. So `odue` of a filtered card (`odid != 0`) is only rounded/clamped, never zeroed.
   Negative placeholder dues of filtered cards match none of these and stay. The DATA-KILL-IMPORT skip was right for those rows but wrong for the rows above (never repaired).
   Athena: `fix_filtered_due` in `crates/core/src/dbcheck/check.rs` applies exactly these rules to `odid != 0` rows; a changed row counts under `dbcheck.invalidDue`.

## Tests (red before, green after)
- `dbcheck::tests::filtered_*` (7): negative placeholder new due untouched; negative review due untouched; review `due=200000` -> today (red: 0 vs 1); new `due=2500000` -> 1500000 (red); odue 5.5 -> 6 and 3e9 -> i32::MAX (red: Check Database errored on REAL values); queue 4 not wrapped; positive review `odue` kept.
- `data_safety_completed_import_leaves_only_the_next_position_repair`: red against the old import (`left: []`, `right: [("dbcheck.nextPositionFixed", 1)]`), green now.
- `data_safety_kill_during_import_is_all_or_nothing`: requires exactly `[nextPositionFixed x1]` when the import committed and no repairs when rolled back. The old rounds were all killed before commit, so a 2000 ms round that lets the import finish was added; it is red against the old import and green now. Only that one key is accepted (A-NEXTPOS-IMPORT).

## Review round 1: statements run in sequence
`fix_filtered_due` first merged Anki's two due statements into one branch after rounding/clamping. Anki runs `fix_due_new.sql` on the stored value (no round/clamp; SQLite `%` truncates a REAL), then `fix_due_other.sql` on the result. Now sequential. New tests, red before (`left` = old result, `right` = Anki's), green after:
- a. type 0, queue 0, due 5000000000123 -> 1000123 (old: 1483647).
- b. type 0, queue 0, due 2500000.7 (REAL) -> 1500000 (old: 1500001).
- c. type 0, queue 2, due 2500000 -> today (old: 1500000). Reachable through `check_database`: no earlier Athena repair normalises type 0 / queue 2.
Home-deck (`odid = 0`) branch, same inputs: c matches Anki (review branch sends due > 100000 to today). a and b differ: a REAL due is treated as invalid and any new-card due outside 0..=1000000 is reset to `nextPos`, instead of Anki's `1000000 + due % 1000000`. That is Athena's broader rule, not a few-line merge slip, so it is left for DBCHECK-PARITY.

## Deviations and follow-ups (outside the step)
- Anki sets `nextPos = max(due)+1` unconditionally (it can lower it, and ignores `odue`). Athena's `check_next_position` only raises it and counts `odue` of filtered cards. Kept.
- For home-deck cards Athena still zeroes any `odue != 0` and resets out-of-range dues to `nextPos`/today, broader than Anki's SQL (a real Anki new card with a stale positive `odue` is "repaired" by Athena). Worth a follow-up step.
- `docs/OPEN_QUESTIONS.md` DATA-KILL-IMPORT entry should be marked "answered -> A-NEXTPOS-IMPORT" (master-owned file).

## Docs
`docs/ANKI_ANALYSIS.md` `nextPos` config row rewritten with the Anki file and function names.
