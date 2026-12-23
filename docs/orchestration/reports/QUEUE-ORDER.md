# QUEUE-ORDER report

## Summary
- Branch `agent/queues-search/QUEUE-ORDER` on `lane/base-core` (759db5ec). Findings 1, 13, 23, 25, 26, 27, 28, 69: all proven with a red test and fixed (13, 27 and 69 are one defect). None dropped.
- No public signature, IPC, binding, manifest or fixture change. No app file touched.
- `docs/ANKI_ANALYSIS.md` §9.2, §9.3, §9.4, §10 and §18 corrected.

## Findings (red = the new tests on the old sources, 379 passed / 8 failed)
Anki paths are under `tools/parity/anki-ref/rslib/src/`.

| # | Anki | Test, and what it said when red | Fix |
|---|---|---|---|
| 1 | `decks/tree.rs:264-267` | `deck_tree_counts_cards_buried_yesterday` (0 reviews, not 1), `congrats_info_sees_cards_buried_yesterday` | `deck_tree_with_counts` and `congrats_info` unbury first when the day has changed. Undo history is left alone (asserted) |
| 26 | `decks/tree.rs:145-154, 274-276` | `apply_all_parent_limits_caps_the_subdeck_counts` (C1 showed 3 new / 3 reviews, not 0 / 1) | the tree walk hands each deck's capped limits down when the setting is on. The test also compares every row with the gathered queue in 8 set-ups |
| 13, 27, 69 | `scheduler/queue/builder/mod.rs:241-247` | `new_cards_in_a_filtered_deck_keep_the_chosen_order` (all first cards, then all second cards) | a deck without a preset uses `NoSort` |
| 25 | `decks/stats.rs:46-69` | `custom_study_extends_the_parents_when_their_limits_apply` (0 new, not 3) | with the setting on, every parent gets the same counter change; only the chosen deck remembers the amount; undo takes it back |
| 28 | `storage/card/mod.rs:865-876` | `fsrs_ease_orders_use_difficulty` ([1,2,3,4], not [2,3,1,4]) | under FSRS the ease orders sort by difficulty, no difficulty as SQL NULL |
| 23 | `scheduler/queue/mod.rs:210-229` | `burying_siblings_keeps_new_cards_mixed_with_reviews` (new cards at 18, 20, 22, 24 of 24, not 5, 10, 15, 20) | an answer never marks the queues for a rebuild; a buried sibling still queued is taken out in place |

`a_queued_sibling_buried_by_an_answer_leaves_the_queues_in_place` was green before too: it guards the in-place removal, it doesn't prove a bug. Anki's own fetch fails in that case (siblings with different presets), so this is a small deliberate deviation, written down in ANALYSIS §10.

## Existing tests changed
- `answering/tests.rs` `siblings_are_buried_per_preset` and `leech_is_tagged_and_suspended`: asserted `study_queues` after an answer, now assert it is not set (`scheduler/queue/mod.rs:210-214`).
- `queue/builder_tests.rs` `parity_queue_order_fixture` and `queue/gather_tests.rs` `every_review_order`: set-up only, FSRS is now off; the expected orders are unchanged. They copy a fixture recorded with FSRS off (the testkit replay sets it off and passes) but ran with Jade's default, on, which hid finding 28.

## Speed
- Answering: one rebuild fewer for each answer that buries a sibling or suspends a leech. The in-place removal scans the main queue only when a sibling was buried.
- Deck list: one config read for the day check, one for the setting, and a `min` per deck. Unbury itself runs once a day and moved here from the first queue build.
- Queue build: only the two ease orders under FSRS change. SQL no longer sorts by ease; one cached-key sort follows on rows already loaded, 11 to 29 ms for 50,000 cards in a stand-alone `rustc -O` program at load 21. It runs at a build, not per answer.
- The release budget benches (`deck_tree`, `session_answer`) are NOT run; the debug-build timings prove nothing against the budgets.

## Checks
- `cargo nextest run -p jade-core --lib` on scheduler, undo, stats and preset tests: 524 tests run: 524 passed, 1418 skipped.
- `cargo nextest run -p jade-testkit --test parity`: 30 passed (run on these sources, before the four test set-up edits).
- `cargo clippy -p jade-core --all-targets -- -D warnings`: clean. `cargo fmt`: done.

## Not run
Release benches, the `jade-app` tests, the full Rust suite, Vitest, Playwright, `tools/gates/run.sh`.

## For the master
- SCHED-ANSWER (finding 24) edits the same `bury_siblings` and the same test. Keep the returned `Vec<CardId>`; the merge conflict is small.
- Undoing an answer still rebuilds the queues, so the mix starts again once per undo. Anki puts the entry back at the head (`scheduler/queue/undo.rs:33-43`). Not in this step's findings, not changed.
- Finding 1 suggested unburying on the watcher's first tick too. Not done: the first tree read now does it, and Anki has no such timer.
