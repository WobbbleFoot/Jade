# Report WIRE-R-QS — use P04.04 retrievability in queues, stats, browser and search
**Agent:** queues-search · **Branch:** agent/queues-search/WIRE-R-QS · **Base:** agent/scheduler/P04.04 (0ac5171), with agent/queues-search/P05.02, P06.03 and P06.05 merged in
**Status:** DONE

## Summary
- **Merges:** P05.02, P06.03 and P06.05 merged cleanly. The only conflict was `docs/orchestration/notes/queues-search.md`, a file that only ever gets lines appended, so I kept both sides.
- **Local forgetting-curve copies removed:**
  - `stats/graphs.rs`: `card_retrievability` now calls `scheduler::fsrs::retrievability::data_retrievability`. It feeds the retrievability histogram and `card_stats`.
  - `browser/table.rs`: the Retrievability column calls `data_retrievability`.
  - `scheduler/queue/gather.rs`: the retrievability review orders call `data_retrievability` when FSRS is on and the card has a memory state.
    - Otherwise (SM-2, or no state), the order uses `retrievability_at` with the interval as stability and `LEGACY_DECAY`, from the day of the last review. The SM-2 orders are unchanged, so the P05.02 parity tests still hold.
- **`prop:r` (`search/sqlwriter.rs`)** now writes `extract_fsrs_retrievability(c.data, CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END, c.ivl, CAST(?d AS INTEGER), CAST(?nda AS INTEGER), CAST(?now AS INTEGER)) {op} CAST(?r AS REAL)`.
  - Days elapsed, `next_day_at`, now and the value are all bound parameters.
  - The writer binds every argument as TEXT, so the CASTs are needed for numeric comparison. Without them, SQLite would compare a REAL against TEXT.
  - A card without a memory state gives NULL and never matches.
- **Test:** `search::sqlwriter_tests::retrievability_property` checks:
  - `prop:r>0.9` / `<0.9` / `<0.95` on the fixture's FSRS card (R ≈ 0.92);
  - after lowering stability, `prop:r<0.9` finds both that card and a filtered card, whose original due is used;
  - `prop:r<0.7` finds only the filtered card (R ≈ 0.68);
  - `>=0.9` finds none;
  - an invalid value is an error.

  Until WIRE-R-CS registers `extract_fsrs_retrievability` on open, the fixture registers it itself with `register_sql_functions`. After WIRE-R-CS lands, that line can be removed (registering twice is harmless).
- **Tests:** `cargo nextest run -p athena-core search:: browser:: stats:: scheduler::queue scheduler::fsrs` passes 117 of 117.
- **Gates:** `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (750s)` (G1 rust 722), run on 2b24f0c, which has all the code. The final commit only adds this report and deletes the handoff. Log: `target/wire-gates.log`.

## Notes
- The FSRS filtered-deck orders in `sqlwriter::filtered_order` (retrievability asc/desc, relative overdueness) still use the SM-2 overdueness fallback. They could now use `extract_fsrs_retrievability` too, but that was not in this dispatch. Say if you want it.
- CCRs: none. Dependencies: none.
