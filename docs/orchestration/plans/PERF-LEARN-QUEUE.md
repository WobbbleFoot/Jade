# PERF-LEARN-QUEUE — plan (scheduler, ac2073cc8b8c25220, 2026-11-30) — PLAN-OK with changes

## Finding
- `sync_answered_entries` (`queue/session.rs:183-229`) runs on every fetch.
- It calls `get_card` for every intraday learning entry whose `due` is at or before the cutoff, so a fetch costs O(due learning cards) SQL reads.
- Audit §2, stress set (~4k due learning cards): 15.1 ms and 2,093 statements per fetch, about 14 ms of it this scan.
- Realistic set (~1 % learning): negligible.

## Anki
- `rslib/src/scheduler/queue/mod.rs:216` `update_queues_after_answering_card` calls three things: `pop_entry` (`mod.rs:164-177`), `maybe_requeue_learning_card` (`learning.rs:72`) → `requeue_learning_entry` (`learning.rs:107`), and `update_learning_cutoff_and_count` (`learning.rs:51`).
- It never re-reads other learning cards.
- External ops clear the queues. Athena does the same in `undo/mod.rs:285-313`.

## Design
1. Add `CardQueues.answered: Vec<CardId>`.
2. `answer_card_inner` pushes the card's id after `update_card`, if the queues exist.
3. `sync_answered_entries` handles only the pending ids, in answer order, one card read each. It runs the existing `fate()` and `requeue_learning_entry` on each, and keeps the 1-card head-of-main safety check.
4. Optional and parity-neutral: a lazy `take(limit)` in `get_queued_cards_inner`.

## Tests first
- An oracle against the old algorithm.
- Anki-semantics cases:
  - nudge;
  - learn-ahead ±1 s;
  - interday vs intraday;
  - requeue order;
  - counts.
- A cost test: O(1) card reads per fetch at 500 due learning cards.
- A rolled-back answer.
- Existing `session_tests` and G2 replay must pass unchanged.

## Bench
- `session_learning` (criterion): 200k cards with ~4k due learning, before and after, needs a QUIET SLOT of ~5 min.

## Master's answers and changes (PLAN-OK)
1. **Grant:** `crates/core/src/scheduler/queue/{session.rs,session_tests.rs,mod.rs}` and one new file in `crates/core/benches/`, all in queues-search's lane, for this step only. queues-search is on PERF-BROWSE-PAGING-a (`search/`, `browser/`) and does not touch `queue/`.
2. **Oracle rule:**
   - For sequences with **one answer per fetch** (what the UI does), old and new must be **identical**: queue order, `intraday_learning` and counts after every answer. Any difference is a bug, not a parity move.
   - Only the multi-answer-between-fetches case may differ, and only toward Anki's answer order. Pin that with a test that quotes `mod.rs` and `learning.rs`.
3. **The lazy `take(limit)` is approved** if the bench shows it is parity-neutral and measurable. Otherwise drop it and say so.
4. **Existing nudge or count differences from Anki that you notice** go into `docs/OPEN_QUESTIONS.md` as findings (not fixed here), plus your notes file.
5. **Machine:** the build waits until the WARMUP-SCREENS proof slot ends (07:45Z).
