# Report PARITY-FSRS2 — FSRS history, reschedule, optimizer scope and simulator vs Anki 26.09.4
**Agent:** scheduler · **Branch:** agent/scheduler/PARITY-FSRS2 · **Head:** see branch tip · **Base:** agent/scheduler/P04.04@0ac5171
**Status:** DONE (one open item: the simulator is only statistically comparable, see Decision 5)

Owner answers applied: A-Q22 (negative-elapsed clamp untouched; nothing in this step compared against it, so no departure to record), A-Q14 (load balancer default is P04.05, not touched here).

## Summary
- New generator `tools/parity/generate_fsrs_history.py` (uses the installed `anki` 26.9.4 and `generate.py`'s helpers; docs in `tools/parity/README_FSRS_HISTORY.md`) writes four fixtures, copied to `crates/core/src/scheduler/fsrs/testdata/`:
  - `fsrs_memory.json`: Anki's `compute_memory_state` for 34 crafted revlogs (reset, cutoff, cram, manual/rescheduled rows, SM-2 start, no history, new-type cards).
  - `fsrs_reschedule.json`: card fields, memory state and kind-5 rows after `update_deck_configs(fsrs_reschedule=True)` for 22 card situations × 3 settings.
  - `fsrs_training.json`: `compute_fsrs_params(...).fsrs_items` for each of 29 histories × 4 cutoffs, plus whole-collection counts.
  - `fsrs_workload.json`: `simulate_fsrs_workload` for 6 request settings.
- New replay `scheduler/fsrs/history_parity_tests.rs` (5 tests). Result before fixes: 3 of 5 failed; after: all pass.
- **Verified identical, no change needed:** reset / cutoff / cram / manual / rescheduled / SM-2-start rules of `reviews_for_fsrs` (all but one of the memory scenarios matched on the first run), overdue due not clamped, buried cards rescheduled, kind-5 row contents (ease 0, ivl, lastIvl, difficulty factor ±1, time 0), max-interval cap, training-item counts for all 29 histories × 4 cutoffs, search-scope cutoff handling, simulator defaults (rating table, step transitions, costs equal the crate defaults).
- **Mismatches found and fixed (RULE):**
  1. Reschedule counted days from `lrt` / `due − ivl`; Anki uses the last graded revlog row (button 1–4, not manual / rescheduled / cram; a filtered row with factor ≠ 0 counts). Fixed.
  2. Reschedule touched suspended cards; Anki skips them (buried ones are included). Fixed.
  3. Reschedule touched review cards with a stored state but no revlog item; Anki leaves them. Fixed.
  4. Storing states fell back to SM-2 for a review card with no revlog; Anki leaves it stateless (it derives a state only while scheduling). `compute_memory_state` now has no fallback; the fallback moved to `memory_state_with_sm2_fallback`, used by scheduling (`states/context.rs`, `memory_state_for_card`). Fixed.
  5. Recompute gave a new-type card with history a state; Anki's update path gives none. Fixed in `recompute_memory_states_inner`.
  6. SM-2 start after a reset used the first review of the whole revlog; Anki uses the first review of the usable history (`reset_then_graded_without_learning`: S 5.43 → 13.03). Fixed (`ReviewsForFsrs.start`).
  7. Simulator: `new_cards_ignore_review_limit` was the crate default (true); Anki reads the collection setting (default false). Fixed.
  8. Simulator review priority: the crate default (lowest difficulty first) misses Anki by 15 % in memorised cards when the review limit binds (dr 99: 166 vs 199). Anki's order is lowest retrievability first (198.1 vs 199.1). Fixed (`with_review_priority`).
- Gates (merge level, run twice because the machine was heavily loaded; logs in `reports/assets/PARITY-FSRS2/`):
  - `G0 PASS — rust`
  - `G1` Rust: nextest 670/670 pass (`g1-nextest.log`; `scheduler::` subset 175/175, `scheduler-tests.log`). G1 JS: run 1 had one vitest timeout (`AppFrame navigation`, 5 s under load), run 2 vitest passed; playwright `gallery.a11y` had 4 failures (axe light: button, icon-button, toggle, checkbox). Both are UI and outside my paths: reported, not touched.
  - `G2 SKIP (parity replay lands in P05.06b)`, `G3 PASS — 28 data_safety tests`, `G4 PASS — deny pnpm-audit gitleaks 10 security tests`
  - `G5 PASS — bindings api unchanged opchanges 5`, `G8 PASS — brand clean · licences ok`

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| history_parity_tests::memory_states_match_anki | all 34 revlog scenarios give Anki's S/D (±1e-3) or none | §8.3 |
| history_parity_tests::reschedule_matches_anki | which cards, interval, due (no clamp), memory, kind-5 rows, filtered odue, max-ivl, no-change | §8.3 |
| history_parity_tests::training_item_counts_match_anki | training-set size per history and cutoff, whole collection | §8.3 |
| history_parity_tests::search_scope_cutoff_override_is_applied | request cutoff applies to a search scope | §8.3 |
| history_parity_tests::workload_matches_anki | limits, steps, flag, params vs Anki's numbers (memorised ±6 %, counts/cost ±15 %) | §8.3 |
| reschedule::tests::reschedule_skips_suspended_and_historyless_cards | suspended/no-revlog skipped, buried kept, revlog beats lrt | §8.3 |
| memory_state::tests::recompute_memory_states_for_preset (changed) | no SM-2 fallback when storing | §8.3 |

Existing tests changed (corrections to Anki's behaviour, not weakenings): `recompute_memory_states_for_preset` (review card without revlog now stays stateless, a card with history gets a state); the reschedule test helper now also writes a graded revlog row, and its revlog assertions expect that row plus the kind-5 row.

## Decisions & assumptions
1. Anki's `compute_memory_state` API returns a state for a new-type card with history, but its update path (what enabling FSRS / `fsrs_reschedule` runs) does not. We follow the update path in `recompute_memory_states` and the API behaviour in `compute_memory_state`.
2. Fixtures use TZ=UTC and rollover 4; the replay uses `FixedClock` offset 0. Cutoff dates are rebuilt from the replay's clock.
3. The Rust `reschedule_cards_on_change` still reads stored states (the caller runs `recompute_memory_states` first, which is what Anki does inside one pass). The test replays exactly that sequence.
4. The training test calls `fsrs_training_set` (item counts); it does not train (about 2 s per call in Anki, and training results aren't comparable bit for bit). Optimizer output parity (the parameters themselves) is NOT verified.
5. **Simulator is Monte Carlo and Anki's seed isn't exposed.** The crate's default seed (= our 42) doesn't reproduce Anki's numbers exactly for any deck size I tried, so the test is statistical. A 15 % error is still caught (it caught the priority bug). I assume Anki's default review order maps to lowest retrievability first; other `review_order` values aren't mapped (Athena's simulator has no order input yet).
6. No intentional departures from Anki in this step. A-Q22's clamp was not exercised.

## Requests to master
- **P05.06b / parity**: the new fixtures live in `scheduler/fsrs/testdata/` (as P04.02's do). When `crates/testkit/fixtures/parity/` exists, move them there and add `generate_fsrs_history.py` to `just parity` (≈2 min for memory + reschedule + workload; `training` alone ≈4 min).
- **Follow-up (P04.05)**: Anki's simulator also applies the preset's easy-days percentages (post-scheduling), `suspend_after_lapse_count` and review order. Athena's simulator ignores all three. My fixtures use flat easy days.
- **Follow-up**: `evaluate_fsrs_params_inner` uses the preset without a cutoff override (Anki's evaluate takes `ignore_revlogs_before_ms`); not changed, no fixture covers it.
- `tools/parity/generate.py`, `README.md` etc. are not in my branch's tree (they are on main); the new generator imports `generate.py` from its own directory, so it works once merged.
- No dependency changes, no CCRs.

## Risks noticed
- Anki's workload is only compared within tolerance; a subtle simulator bug under ~6 % wouldn't show.
- Fixture regeneration needs Python `anki==26.9.4` (system package here); the generator checks the version.
