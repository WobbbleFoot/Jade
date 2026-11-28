# DBCHECK-PARITY report

## Summary
Check Database now repairs card due, odue, interval, mod and ord with one rule set for every card (home deck and filtered), in Anki's statement order, and sets `nextPos` the way Anki does. All quoted lines are from the committed reference `tools/parity/anki-ref/rslib/src/` (Anki 26.09.4). Gate output is in the final message.

## Anki behaviour and what each Athena change matches
`storage/card/mod.rs` `fix_card_properties` (line 372) runs, each on the previous result: `fix_due_new.sql`, `fix_due_other.sql`, `fix_odue.sql` (parameter `?3` = `v1_sched`, false for the current scheduler), `fix_ivl.sql`, `fix_mod.sql`, `fix_ordinal.sql`, then the `last_review_time` repair. `dbcheck.rs` `check_card_properties` calls it with today, now, usn and `scheduler_version() == V1`.

1. nextPos. `dbcheck.rs:437` `fn update_next_new_position(&mut self) { let pos = self.storage.max_new_card_position().unwrap_or(0); self.set_next_card_position(pos) }`; `storage/card/mod.rs:438` `max_new_card_position` is `select max(due)+1 from cards where type=0` read as `u32`. So: set on every run, can lower, no range filter, `odue` ignored. With no new card the value is NULL, the `u32` read fails and `unwrap_or(0)` gives 0. A negative result fails the same way, also 0. Athena `check_next_position` matches (clamped to 0..=u32::MAX; after the due repair the maximum is below 2^31). It is counted under `dbcheck.nextPositionFixed` only when the stored value changes. An empty Athena collection (stored 1) therefore now reports one `nextPositionFixed` the first time; that is Anki's value, test `next_pos_without_new_cards_is_zero`.
2. Due. `fix_due_new.sql`: `type = 0 AND queue != 4` and `due >= 1000000` become `1000000 + due % 1000000`. `fix_due_other.sql`: `queue = 2 AND due > 100000` becomes today, else `min(max(round(due), -2147483648), 2147483647)`. Real files agree with the lines quoted in NEXTPOS-PARITY. Athena's old home-deck rules (REAL due invalid, new due outside 0..=1000000 reset to `nextPos`, review due outside range reset to today, other queues reset to now) are deleted. Negative dues stay.
3. odue. `fix_odue.sql`: `odue > 0 AND (type = 1 OR queue = 2) AND NOT ?3 AND NOT odid` becomes 0, else rounded and clamped. Athena's "zero any `odue != 0` on a home-deck card" is deleted.
4. Interval. `fix_ivl.sql`: `ivl = min(max(round(ivl), 0), 2147483647)` for all types. Athena used to reset out-of-range or REAL ivl to 0, and to raise a review card's 0 to 1; both gone.
5. `fix_mod.sql` (`mod` cast to integer) and `fix_ordinal.sql` (`ord = max(0, min(30000, ord))`) added.
6. Step order. `dbcheck.rs` `check_database_inner`: `check_card_properties`, `check_orphaned_cards`, `check_missing_deck_ids`, `check_filtered_cards`, `check_notetypes` (duplicate ords, missing templates, field counts, missing cards), `check_revlog`, `check_missing_deck_names`, `update_next_new_position`, `maybe_fix_invalid_ids`. Athena now runs the property pass first in `check_cards` (before orphan removal) and `nextPos` after the card and note repairs. Athena's config/preset/deck/note type phases still run before cards.

## Tests (red before, green after)
Red on base f2537ee (run, 9 failures): `home_new_card_with_due_beyond_i32_wraps_on_the_stored_value`, `home_new_card_at_one_million_is_unchanged_and_above_it_wraps` (1000005 and 3000007 cases), `home_cards_with_negative_dues_are_left_alone`, `home_odue_is_zeroed_only_for_...` (new card with odue 7 kept), `next_pos_is_lowered_to_max_new_due_plus_one`, `next_pos_ignores_odue_and_has_no_range_filter`, `next_pos_is_computed_from_the_repaired_dues`, `next_pos_without_new_cards_is_zero`, and the differential test. `home_new_card_with_real_due_is_rounded_not_replaced` and the exact-1000000 case are regression guards (the base also gave these results by another route). `interval_follows_fix_ivl_sql`, `ord_is_clamped_...` were added after the repair and are red by inspection of the base (review ivl 0 became 1; REAL ivl was reset), not by a run on the base.
`due_and_odue_repair_matches_anki_rules_on_generated_rows`: 300 generated cards (type 0..3, queue -3..4, 18 due values incl. REAL, beyond i32, 1000000, negatives; 7 odue values; 8 ivl values; home and filtered), compared with Anki's rules written as plain Rust in the test, plus `nextPos`.

One existing test changed: `invalid_due_interval_and_original_deck_are_fixed` used `due = -5` as an "invalid due"; Anki leaves a negative new due alone, so the input is now `2500000` (expected 1500000). Not weakened: the assertion is as strict, on a due Anki does repair.

## Where Athena still differs
- Kept Athena-only, protects data, not changed: when `odid` points to a missing deck (or equals `did`) Athena restores `due` from `odue` before clearing `odid`. Anki's `check_filtered_cards` only acts when the card's current deck exists and is not filtered, and then sets `odid = 0`, `odue = 0` without restoring `due`. The two checks are different rules, so this was left; it should be decided by the owner (request line below).
- Invalid type or queue: Athena resets them (Anki has no such repair). Reset cards go to the end of the new queue.
- Cards with `ord` beyond the template count are deleted by both, but Athena also deletes cloze ords above 499; Anki never deletes cloze cards for ord.
- Anki's `last_review_time` repair from the revlog is not implemented.
- Counts: Anki counts new-card fixes and "other" fixes separately; Athena keeps its keys (`invalidDue`, `invalidInterval`, `invalidCardType` for mod/ord).

## Request for OPEN_QUESTIONS.md (master writes)
Requests: DBCHECK-PARITY: Athena's odid repair restores `due` from `odue` for a card whose original deck is missing, Anki's `check_filtered_cards` does not (and only checks the current deck). Match Anki, or keep restoring? Also Athena deletes cloze cards with ord > 499 and does not repair `last_review_time`.
