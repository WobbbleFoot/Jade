# Report PARITY-FSRS3 — optimizer, evaluate cutoff and simulator mapping vs Anki 26.09.4
**Agent:** scheduler · **Branch:** agent/scheduler/PARITY-FSRS3 · **Base:** agent/scheduler/PARITY-FSRS2 + agent/scheduler/P04.05
**Status:** DONE (easy days: Anki has no effect, documented; simulator still statistical)

Owner answers applied: A-Q22 (negative-elapsed clamp untouched, nothing here compared against it), A-Q14 (load balancer default ON is already in P04.05, which is merged into this base; not touched), A-P16.01 (non-commercial; no telemetry or new deps; nothing sent outside).

## Summary
- **Base merge:** `P04.05` into `PARITY-FSRS2` conflicted only on file location (P04.05 moved the parity fixtures from `fsrs/testdata/` to `crates/testkit/fixtures/parity/`) and on the notes file. Resolved by moving the four PARITY-FSRS2 fixtures to the new place, fixing the `include_str!` paths and keeping both notes sections. Small, no code conflicts.
- New generator `tools/parity/generate_fsrs_parity3.py` (real `anki` 26.9.4, UTC); fixtures `fsrs_optimizer.json` (5 histories sets incl. one of 150 cards, trained params + legacy evaluate) and `fsrs_simulate.json` (easy days, suspend-after-lapse, 11 review orders). `generate.py` is already in this branch (from P04.05), so nothing was copied from main.
- **Mismatches found and fixed (RULE, ANALYSIS §8.3):**
  1. Evaluate ignored the cutoff override. New `evaluate_fsrs_params_with_cutoff` (additive; `evaluate_fsrs_params` keeps its signature and delegates). Log loss/RMSE equal Anki's to 1e-4.
  2. Training/evaluation set order: Anki feeds items sorted by the revlog time of their last review (the crate weights by recency). We grouped per card, so even evaluate on the whole collection differed by 2 % (per-card values were already exact). Fixed in `fsrs_training_set` (`ReviewsForFsrs.item_times`).
  3. Epochs: Anki trains 8 epochs (crate default 5). With 8 all trained parameters equal Anki's to 1e-3 relative on every history; with 5 they were ~1 % off (and w9 hit its 0 clamp in Anki only).
  4. Simulator: `suspend_after_lapse_count` (leech threshold when leech action = suspend) and review orders were unmapped. Mapping measured against Anki (see ANALYSIS §8.3): Day/DayThenDeck/DeckThenDay/RetrievabilityAscending = lowest retrievability first; Intervals and Ease orders map to the field; EaseDescending, RelativeOverdueness, Random, Added, ReverseAdded = crate default (difficulty ascending). Previously every order used retrievability, which missed Anki by 8-10 % memorised at the binding review limit.
  5. **Easy days:** verified Anki 26.09.4 simulate gives identical daily counts for flat vs extreme percentages (request field or preset), so it has no effect there. Athena already ignores it; kept, documented, covered by the fixture scenarios.
- **Verified identical, no change:** per-card log loss for 50 histories (exact to 1e-8), training item counts with cutoff, `not enough data` (Anki returns an empty list; we return defaults + `not_enough_data`, the test accepts exactly that).
- Gates (merge level, full log `reports/assets/PARITY-FSRS3/gates.log`): G0 PASS; G1 FAIL only on `athena-app tests::bindings_are_up_to_date` (`bindings.ts` stale; not caused by this step, no commands or bindings touched; master runs `just bindings`); everything else in nextest passed; G3 PASS, G4 PASS, G6 SKIP. The first run's G2 failed because the six `fsrs_*.json` fixtures sat in `crates/testkit/fixtures/parity/`, where G2 demands a testkit replay summary per file; I moved all six (including PARITY-FSRS2's four) back to `crates/core/src/scheduler/fsrs/testdata/` and re-ran: G2 PASS (4 replayed, 7 pending). G5 failed on the same stale bindings.

## Tests added
| Test | Proves | § |
|---|---|---|
| history_parity_tests::optimizer_params_match_anki | trained params = Anki's (1e-3 rel) for 5 history sets, item counts, cutoff, relearning steps, empty = not enough data | 8.3 |
| history_parity_tests::evaluate_honours_cutoff_like_anki | cutoff override reaches evaluate; log loss/RMSE 1e-4; error when no data | 8.3 |
| history_parity_tests::simulator_request_mapping_matches_anki | review order, suspend-after-lapse, easy days vs Anki (memorised 6 %, reviews/cost 15 %) | 8.3 |

No existing test weakened. Scheduler subset 233/233 passes; clippy `-D warnings` clean.

## Decisions & assumptions
1. Review order and suspend threshold come from the preset (leech suspend) because `SimulateWorkloadRequest` is a contract struct and I did not change it. In Anki the UI passes them; mapping leech action to the request is my reading of the UI, matched by the fixtures only through the request value.
2. Simulator remains Monte Carlo (Anki's seed not exposed): tolerances 6 % memorised, 15 % reviews/cost, as in PARITY-FSRS2.
3. Optimizer fixture is 0.9 MB (histories are stored as data so Rust replays the same revlog).

## Requests to master
- CCR (optional): expose `ignore_before` for `evaluate_fsrs_params` in the Tauri command/bindings (core now has `evaluate_fsrs_params_with_cutoff`). I did not touch commands or bindings.
- `just parity` could include `generate_fsrs_parity3.py` (about 2 to 6 min; the machine was heavily loaded).

## Risks
- 8 epochs matches on four sizes (193 to 650 items sets, 150-card set); if Anki scales epochs by dataset size, a much larger set could differ; re-run the generator with a bigger set to check.
- The `cutoff_250` set has 193 items yet Anki returns an empty parameter list (not enough usable data for training); we return defaults with `not_enough_data` and the same item count. Matched, but the exact threshold inside the crate was not probed.
