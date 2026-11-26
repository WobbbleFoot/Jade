# Handoff WIRE-R-QS (queues-search)

Branch `agent/queues-search/WIRE-R-QS`, created from `agent/scheduler/P04.04` (0ac5171), with P05.02, P06.03 and P06.05 merged in. The only conflicts were in `notes/queues-search.md`, which only ever gets lines appended, so I kept both sides.

## Done
- The three local forgetting-curve copies are replaced:
  - `stats/graphs.rs` `card_retrievability` now calls `data_retrievability`.
  - In `browser/table.rs`, `PageContext::retrievability` now calls `data_retrievability`.
  - `queue/gather.rs` `GatheredCard::retrievability` uses `data_retrievability` when FSRS is on, and otherwise SM-2 via `retrievability_at`, with the interval as stability and `LEGACY_DECAY`.
- `prop:r` in `search/sqlwriter.rs` uses `extract_fsrs_retrievability(c.data, CASE odue/due, c.ivl, CAST(?d AS INTEGER), CAST(?nda AS INTEGER), CAST(?now AS INTEGER)) {op} CAST(?r AS REAL)`. All values are bound parameters. The CASTs are needed because the arguments bind as TEXT.
- The test `search::sqlwriter_tests::retrievability_property` covers greater-than and less-than comparisons, the filtered original due, a card without a memory state, and an invalid value. Until WIRE-R-CS lands, the fixture registers the function itself.
- `search:: browser:: stats:: scheduler::queue scheduler::fsrs`: 117 of 117 tests pass.

## NEXT
- Run the full quick gates and write `target/wire-gates.log`.
- Write the report `docs/orchestration/reports/WIRE-R-QS.md`.
- Delete this handoff and commit.

## Verified state
- Tests as listed above. Gates have **not been run yet**.
