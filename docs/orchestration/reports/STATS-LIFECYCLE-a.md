# STATS-LIFECYCLE-a report (core-storage)

Skills loaded: tdd, domain-modeling
Owner answers applied: A-P16.01 (no telemetry or accounts touched), A-Q6 (no external data read; nothing to guard)

## Summary
- Revlog rows are now deleted with their card inside `SqliteStorage::remove_card_with_grave` (`crates/core/src/storage/card.rs`). Every card-removal path funnels through it: `remove_decks` (deck and subdecks, Delete mode), `remove_cards`, `remove_notes`, Empty Cards, template removal, change-notetype drops, Check Database repairs. Deletions use `delete_row`, so they are recorded in the same op and one undo restores deck, cards, graves and revlog exactly. MoveTo mode keeps history.
- Deck statistics (Insights tree, deck insights) derive from revlog, so they follow; a new deck shows zeros and `None`.
- New tests: `crates/core/src/cards/lifecycle_tests.rs` (6). Updated `revlog/tests.rs` assertion that expected revlog to survive card deletion (the owner requirement reverses it; the old claim was Anki parity, not a regression).
- Docs: `docs/ANKI_ANALYSIS.md` §3.4 documents the departure and the FSRS consequence.
- Process note: the implementation was written while the first test run compiled, so I did not observe a separate red run.

## CCR (sync, needs the sync owner; not changed here)
`sync_apply_graves` (`crates/core/src/sync_client/engine.rs`, used by client and server) deletes only cards, notes and decks on a grave. Revlog has no graves and chunks are insert-or-ignore. Effect: after a device deletes cards, the server and other devices keep the revlog, so the `sanity` revlog counts differ and `full_sync_required(sanity_failed)` triggers. Worse, a device that still holds the revlog re-sends it, so it reappears as orphans.
Proposed: in `sync_apply_graves`, delete revlog rows for every card named by `graves.cards` and for the cards of `graves.notes` (before deleting the cards), in the same transaction. No new protocol fields or graves needed; the card grave is the tombstone. Add a sync-server test for it. Also, `docs/SYNC_PROTOCOL.md` should say "revlog of a graved card is deleted". Until then a sync after a deletion may fall back to full sync.

## Checks
- `cargo nextest run --workspace --no-fail-fast`: 1154 tests run, 1154 passed (includes the packages/apkg parity tests and the 6 new lifecycle tests).
- Quick gate (`tools/gates/run.sh --level quick`), every G-line:
  - G0 PASS — rust (418s)
  - G1 PASS — rust 1154 (96s)
  - G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (8s)
  - GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (522s)
- Environment note: `/home` hit 100% full mid-run (linker "No space left on device"); I deleted only my own worktree's `target/debug/incremental`. Tests also need `TMPDIR` to be an existing absolute dir.
