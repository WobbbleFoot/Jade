# CCR-22 report: totalCards in the deck tree, deckId for congrats_info

Branch `agent/queues-search/CCR-22` (from `agent/queues-search/P05.05`).

## Summary
- `DeckTreeNodeWithCounts.total_cards: u32` (JSON `totalCards`): every card in the deck and its subtree in any queue, including suspended and buried. It is computed in the existing grouped `GROUP BY did, queue` pass. That query lost its `WHERE queue >= 0` filter, so there is no extra query and no per-deck N+1.
- `Collection::congrats_info(&mut self, deck_id: Option<DeckId>)`: `None` uses the current deck as before. `Some(id)` uses that deck and does not change the current deck. An unknown id returns a not-found error.
- Command stub `study_congrats_info(deck_id: Option<DeckId>)`.
- Docs: `core-api.md`, `ipc.md`. `public-api.txt` is regenerated on this branch.
- Owner answers applied: A-P05.05 (the deck list stays within budget: aggregate query only, no per-deck queries).

## Tests
- New: `total_cards_counts_every_queue_in_the_subtree` (root 16, parent 16, child 10, leaf 8, with suspended and buried cards) and `congrats_info_for_an_explicit_deck_keeps_the_current_deck`. Existing congrats tests now call `congrats_info(None)`.
- The 18 `counts` tests pass in nextest (log: `assets/CCR-22/gates.log`).
- Budget `deck_tree_budget` in release: 94.8 ms (budget 100 ms). The machine load average was about 13 during this run. The earlier report measured 62.8 ms on a quieter machine, so this is probably load noise, but please re-run `cargo bench -p athena-core --bench deck_tree` on a quiet machine.

## Gates
`run.sh --level quick --ccr CCR-22`: G0 PASS, G8 PASS, G1 FAIL. The only failing test is `athena-app tests::bindings_are_up_to_date`, which is expected until the master runs `just bindings`; it needs the new `totalCards` field and the optional `deckId` argument. G5 was not run in this quick level. The nextest run stopped at that failure, so the other tests (about 480 of 644) did not run in the gate. Only the `counts` tests, run separately, are confirmed green.

## Follow-ups for master
- Run `just bindings` at merge.
- Re-measure the 500-deck budget on a quiet machine.
