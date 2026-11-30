# PERF-LEARN-QUEUE (scheduler) — DONE

Branch `agent/scheduler/PERF-LEARN-QUEUE`, base a49ec9b. Granted paths used: `queue/{session.rs,session_tests.rs,mod.rs}`, `benches/session_answer.rs`.

## Change
- `CardQueues.answered: Vec<CardId>` (queue/mod.rs). `answer_card_inner` pushes the id after `update_card` when queues exist (answering.rs).
- `sync_answered_entries` (queue/session.rs) handles only the pending ids (deduped), in answer order, one card read each, as Anki (`queue/mod.rs:164-177` pop_entry anywhere in intraday or main head; `:216`; `learning.rs:72`, `:107`, `:51`). Requeue is per answer, so the nudge sees the queue as the previous answer left it. Kept the 1-card main-head safety check.
- `read_queue_card` wraps the card read; a test-only thread-local counts reads.
- Bench: new group `session_learning` in `benches/session_answer.rs` (200k cards, 4k due learning; times the fetch after answering a learning card).
- Lazy `take(limit)`: DROPPED. The order vec holds ids only (no SQL); it cannot be measured next to the per-card reads and I did not want an unmeasured change.

## Red / green
- Red on the old scan (same tests): `fetch_after_an_answer_reads_a_constant_number_of_cards` -> "sync read 500 cards for one answer"; `several_answers_between_fetches_follow_anki_answer_order` -> left `[.. 1710084660, .. 1710084661]` vs Anki order `+301/+302`; `a_rolled_back_answer_leaves_the_queues_alone` -> "pending ids are consumed" (needed the new field).
- Green after the change: all 63 `scheduler::queue` tests pass.
- `oracle_one_answer_per_fetch_matches_the_full_scan`: 400-step random script (14 new, 6 review, 12 learning cards, all ratings, clock jumps) compared with the old algorithm (kept in session_tests.rs) after every answer: main, intraday_learning and counts identical. It passes against both versions by design (oracle), it is not a red test.
- Other new tests: rejected answer changes nothing; learn-ahead edge +-1 s; graduating card leaves the queue.
- Existing `session_tests` unchanged and green.

## Gates
- `just check-fast`: OK (1001 tests passed).
- `just parity`: 12/12 passed.
- Quick gate: `G0 PASS — rust (325s)`, `G1 PASS — rust 1001 (15s)`, `G8 PASS — brand clean · Rust licences ok (3s)`; `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`.

## Findings vs Anki (for OPEN_QUESTIONS; not fixed)
1. Nudge bound: Anki `next.due + 1 < cutoff` (`learning.rs:107`); Athena `next.due <= cutoff`. At `next.due + 1 == cutoff` or `== cutoff` Athena nudges, Anki does not.
2. Anki's `counts.learning` moves with `current_learning_cutoff`, updated at answers or when all counts are zero; Athena recomputes counts from the clock on every fetch (can show a card as due earlier than Anki's number).
3. Anki `pop_entry` errors if the answered card is not at the top; Athena ignores ids that are not queued.

## Quiet slot
QUIET SLOT NEEDED: session_learning bench before/after, ~5 minutes.
Procedure: after: `cargo bench -p athena-core --bench session_answer -- session_learning`. Before: `git checkout a49ec9b -- crates/core/src/scheduler/answering.rs crates/core/src/scheduler/queue/mod.rs crates/core/src/scheduler/queue/session.rs`, keep the new bench file and the test module out (benches do not need them), run the same command, then `git checkout HEAD -- <the three files>`.

## Bench result (quiet slot)
Start 2026-11-30 10:20:04Z, load 2.31 6.47 8.52. End 10:24:25Z, load 2.82 4.40 7.17. Command: `cargo bench -p athena-core --bench session_answer -- "learning card"` (the filter `session_learning` matches nothing: criterion filters on the bench id, not the function name).
| | time per fetch after one answer (4k due learning, 200k cards) |
|---|---|
| before (a49ec9b src) | 23.56 ms [23.04, 24.19] |
| after | 356 us [344, 371] |

Reading: about 66x faster on the stress set. The "after" is a single run on a machine whose load average was still falling (2.3 one-minute), and the before run was single too; the gap is far larger than that noise. The before figure is higher than the audit's 15 ms because the bench keeps all 4k cards due now. A realistic collection (~1 % learning) gains little; this removes the O(due learning) cost. The remaining 356 us is the card read, states and button intervals for the returned card.
