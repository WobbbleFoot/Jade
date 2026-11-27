# Report SYNC-GRAVES (CCR-31)
**Agent:** sync · **Branch:** agent/sync/SYNC-GRAVES (cut from agent/core-storage/STATS-LIFECYCLE-a, merged agent/sync/P15.02) · **Status:** DONE

Owner answers applied: A-P13.02, A-Q6, A-P16.01
Skills loaded: m07-concurrency, tdd

## Summary
- `sync_apply_graves` (shared by client and server) now deletes the revlog of every card in `graves.cards` and of every card of each note in `graves.notes`, in the same transaction. No protocol fields changed.
- `sync_apply_chunk` skips a revlog row whose card has a card grave in the receiving side's graves table.
- The server also records a card grave for each card of a note grave, so a later revlog upload for those cards is refused (before, only the note grave was stored).
- Tests: 3 engine tests (cards+notes, orphan-through-sync, direct chunk row), 2 server tests (deck deleted on A then B syncs; reverse direction). They assert B has no revlog for the cards, sanity counts equal on A, B and the server, every sync is Incremental with `SanityResponse::Ok` (no full sync), and a kept card's revlog stays.
- `docs/SYNC_PROTOCOL.md` §4.1 step 2 now says graves also remove revlog.

## Deviation: "no longer exists" case (point 2)
Not implemented as "skip if the card row is missing". Revlog and card pages of a chunk stream are paged independently, so a new card's revlog can legitimately arrive in an earlier chunk than the card; skipping would silently lose reviews. The grave is the reliable tombstone, and with it a deleted card's rows cannot come back. Say if you want a stricter end-of-session orphan sweep instead.

## Tests (red then green)
Engine tests were seen failing before the fix (2 FAIL), then passing. The server tests were written after the fix and not re-run red.

## Gate output
```
G0 PASS — rust (223s)
G1 PASS — rust 1176 (79s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (3s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (305s)
```
`cargo nextest run --workspace --no-fail-fast`: 1176 tests run: 1176 passed.

## Files
crates/core/src/sync_client/engine.rs, engine_tests.rs; crates/sync-server/tests/sync.rs; docs/SYNC_PROTOCOL.md; docs/orchestration/notes/sync.md.
