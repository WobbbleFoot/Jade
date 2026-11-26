# PARITY-Q — replay queue_order and deck_counts

## Summary
- Status: DONE. **queue_order is REPLAYED 16/16 and deck_counts REPLAYED 3/3**, both through the public API.
- Branch: agent/interop-parity/PARITY-Q, branched from the P05.06b head with `agent/queues-search/P05.04` merged in.
  - The merge had one conflict, in the root `Cargo.toml`: main's sync-server dependencies vs P05.04's `criterion` dev dependency. I kept both. Nothing else changed in the manifests.
- New `crates/testkit/tests/parity/queues.rs`, and the two `support::pending` calls are replaced.
  - The setup follows queues-search's unit tests (`parity_collection` / `session_order`, `counts_tests::Fixture`), with the integer→enum mapping from its P05.04 report.
  - Every value is taken from the fixture input: decks, card states, preset options and the selected deck.
- One adjustment: the fixture's `order[].queue` is Anki's `QueuedCards.Queue` (NEW 0 / LEARNING 1 / REVIEW 2), **not** `cards.queue`. An interday-learning card (`cards.queue` 3) reports 1. I map it from `QueuedCard.kind`. The card order itself matched from the first run.

## Gates (I read both logs in full)
- Quick (target/pq-gates.log): G0 PASS, G1 PASS (791 tests), G8 PASS.
- `G2 PASS — parity: 5 kinds replayed, 5 pending (5s)` (target/pq-gates-g2.log)
  - Replayed: next_states, answer_sequences, manual_ops, queue_order, deck_counts.
  - Pending: renders, cardgen and search (P02.06), filtered_custom_study (P12.01) and packages (P08.03).
  - load_balancer is on the PARITY-LB branch, not on this one.

## Files
- crates/testkit/tests/parity/queues.rs (new)
- crates/testkit/tests/parity/main.rs
