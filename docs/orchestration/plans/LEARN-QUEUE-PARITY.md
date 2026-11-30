# LEARN-QUEUE-PARITY: approved plan (scheduler a677a944f73fcd840, 2026-11-30)

The full plan is in LOG.md (PLAN entry).
- **`CardQueues`** gains `learning_cutoff` (set at build). `answered` becomes `(CardId, answer TimestampSecs)`.
- **Per answer, in Anki's order:** pop; requeue with the STALE cutoff (`learning_cutoff + learn_ahead`); then `learning_cutoff = answer time`.
- **Requeue:** Anki's nudge (`next.due >= entry.due && next.due + 1 < cutoff`, main empty), and the `binary_search_by` insert by `(reps==0, due)` (`learning.rs:107-149`).
- **Counts and presentation** use `learning_cutoff`, with the all-zero refresh to now (`mod.rs:189-195`, `learning.rs:33-67`).
- **Unchanged:** undo still clears the queues; no guard against the clock going back (as Anki); the derived count differs from Anki only in its `saturating_sub` FIXME case (recorded).
- **Tests** (red first, cite Anki file:line): the nudge boundaries C-2/C-1/C/C+1, the stale cutoff, counts with no answer and at the next answer, the all-zero refresh, the insert position, presentation now vs ahead. The oracle is adapted to the same cutoff rules.

## Answers (PLAN-OK)
1. **Owner, 2026-11-30, verbatim:** "Match Anki fully (Recommended)". Presentation parity is in. The two tests that pinned the non-Anki behaviour (`learn_ahead_edge_is_inclusive_to_the_second`, `counts_update_incrementally...`) are rewritten to Anki's, listed before/after in the report. Nothing is removed or skipped.
2. (1b) the stale cutoff and (1c) the insert order are fixed in this step.
3. **G2 fixture IN this step.** The real Anki 26.09.4 IS importable here (`python3 -I -c "import anki"` works system-wide; interop-parity confirmed it today).
   - Grant: `tools/parity/generate.py` (the `learning_session` kind only), `tools/parity/README.md` and `crates/testkit/tests/parity/queues.rs` (the replay).
   - interop-parity is editing `gen_csv_guid.py` right now: a different file.
   - If the wall-clock scenario can't be made deterministic, ship the Rust tests and say why.
4. ANKI_ANALYSIS §9.5/§9.6 updated. OPEN_QUESTIONS wording goes in the report for the master.
5. Effort high (fix, RULE).
