# Report QUEUE-ANSWER-NOT-AT-TOP — record answers at answer time, refuse answers below the top
**Agent:** scheduler · **Branch:** agent/scheduler/QUEUE-ANSWER-NOT-AT-TOP · **Head:** see the last commit (code 35fdd624) · **Base:** 797970c1 (QUEUE-MISSING-CARD r1) + main@61f9ca87, then main@eeaa0097 merged (d9b908c9)
**Status:** DONE

## Summary
- `answer_card` (crates/core/src/scheduler/answering.rs) now runs `check_answer_at_top` before it writes anything, then the op, then `record_committed_answer` once `transact` returned Ok. The answer is recorded as `AnsweredCard { id, at, finished_preview }` (session.rs). Being recorded means the answer was committed, so the sync no longer guesses answers from reps or mtime. That fixes F1: a finished preview answered in the same second as the card's last write was missed and offered again.
- `check_answer_at_top` (session.rs) is Anki's `pop_entry` rule (rslib `scheduler/queue/mod.rs:164-177`, called from `answering/mod.rs:379-380`). It applies the pending answers first. Then a card anywhere in the intraday learning queue, or at the head of the main queue, may be answered. A card further down the main queue gives InvalidInput "not at top of queue" before any write. With no queues, or a card with no entry at all, the answer is accepted (Q1 leniency, master decision).
- `sync_answered_entries` pops per Anki: intraday anywhere, main head first (`main.front()` before any scan), then a defensive scan that can't be reached. `fate`/`Fate` are replaced by `requeued_entry` (Anki `maybe_requeue_learning_card`, learning.rs:72-90), which is skipped for a finished preview (mod.rs:224-228). The `seen` set is gone: a second answer to the same card pops its requeued entry again, as in Anki.
- Rev 1: `sync_answered_entries` returns `Result<Option<CardId>>` (the missing answered card). The counts call and the top check (`sync_or_rebuild`) rebuild the queues and store the id in `CardQueues.missing_answered`. The next fetch returns `missing_card(id)` once and clears it. The fetch's own sync still returns the error with the queues cleared. Only that cause triggers a rebuild; any other error propagates.
- Nits: stale comments rewritten (session.rs module doc, the sync doc, and the oracle comment that was at session_tests.rs:619). `ensure_queues`'s build branch is extracted into `rebuild_queues(deck)` for reuse.
- "Done when":
  - ✔ Same-second finished preview: not offered again, no extra revlog row.
  - ✔ An answer below the top gives InvalidInput, with nothing written.
  - ✔ A failed answer records nothing.
  - ✔ A prefetched next card is still accepted.
  - ✔ A missing answered card is reported once whatever the call order.
  - ✔ The oracle follows Anki's pop rule.
  - ✔ Nits done.
  - Each red test was red on the base and red again with its part of the fix reverted (evidence below). The guard test is green on the base by design.
- Checks:
  - session tests: 46/46 passed.
  - `just parity`: 15/15 passed (`next_states` = testkit scheduler.rs:206).
  - `just check-fast` after the main@eeaa0097 merge: OK, nextest 1470/1470 passed.
  - Quick gate: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (25s)`.
  - One transient G1 "#[ignore] 4 > 3" failure on the first run, not reproducible; see Checks.

## Tests added / changed (`crates/core/src/scheduler/queue/session_tests.rs`)
| Test | What it proves | RULE / doc § |
|---|---|---|
| `a_finished_preview_in_the_same_second_leaves_the_session` (new) | Same-second finished preview: the card is not offered again, counts are 0/0/2, and the revlog has only the preview's row. | §9.5; anki mod.rs:216-229, 224-228 |
| `answering_a_card_below_the_top_is_refused` (new; replaces test 7 `answering_a_card_below_the_top_pops_it_from_the_main_queue`) | Answering the 2nd shown card gives InvalidInput "not at top of queue". The card row is unchanged, the revlog has 0 rows, and the next fetch shows the same 3 ids in order with the same counts. | §9.5; anki mod.rs:164-177 |
| `a_failed_answer_records_nothing` (new) | An answer that fails after its card write (leech tag, note deleted raw → NotFound) rolls back: the card is unchanged, `answered` is empty, the same card comes next, and the queues are unchanged. | anki mod.rs:216-229 (inside the op) |
| `a_prefetched_next_card_answered_after_its_predecessor_is_accepted` (new, guard) | Fetch 2, answer #1, then answer #2 with no fetch between: accepted (the check applies the pending answer first). | reviewer prefetch flow |
| `a_missing_answered_card_is_reported_even_when_counts_run_first` (new, Rev 1) | Answer, delete the card raw, counts give (2,0,0), the fetch gives NotFound "card {id} not found" once, and the next fetch works without the card. | A-QUEUE-MISSING-CARD |
| `a_recorded_answer_to_an_unqueued_card_moves_nothing` (rewritten from `a_rolled_back_answer_leaves_the_queues_alone`) | A recorded answer for an id with no entry moves nothing (main, intraday, counts, cutoff) and is consumed. The rolled-back half of the old test is now covered end to end by `a_failed_answer_records_nothing` (see Decision 3). | Q1 leniency |
| `a_missing_answered_card_does_not_fail_the_counts` (updated) | Counts still (2,0,0); the fetch after them now reports NotFound once (Rev 1), then works. | A-QUEUE-MISSING-CARD |
| oracle `old_sync_answered_entries` (rewritten) | Scan-based detection of its own (reps or mtime moved), then Anki's pop (intraday anywhere, main head only) and requeue (queue 1/4, due today). Takes nothing from `fate`. `oracle_one_answer_per_fetch_matches_the_full_scan` still asserts main, intraday and counts are equal after every one of 400 steps. | anki mod.rs:164-177, learning.rs:72-90 |

### Red-green evidence
Base = commit 87d77f07 (tests only, on the old code), with the whole fix reverted via `git apply -R`:
- `a_finished_preview_in_the_same_second…` FAIL at :1415: `left: [CardId(1710084600004), CardId(…007), CardId(…009)]`, `right: [CardId(…007), CardId(…009)]` (the previewed card was offered again).
- `answering_a_card_below_the_top_is_refused` FAIL at :1441, `unwrap_err()` on Ok (the answer was accepted).
- `a_failed_answer_records_nothing` FAIL at :1498 ("a rolled-back answer is not recorded": `answered` held the id).
- `a_missing_answered_card_is_reported_even_when_counts_run_first` FAIL at :1542, `unwrap_err()` on Ok.
- `a_prefetched_next_card…` PASS (guard; the base has no refusal).

Revert-red, one part of the fix at a time on 35fdd624, then restored with `git checkout`:
- R1, finished-preview flag forced false: `a_finished_preview_in_the_same_second…` FAIL (same left/right as above), and the existing `a_finished_preview_answer_leaves_the_session…` FAIL too.
- R2, no `check_answer_at_top` call: `answering_a_card_below_the_top_is_refused` FAIL at :1429 (`unwrap_err` on Ok).
- R3, record moved back inside the op (before the leech tag): `a_failed_answer_records_nothing` FAIL at :1489 (`answered` not empty). With that internal assertion commented out, the observable one fails at :1499: `left: CardId(1710084600003)`, `right: CardId(1710084600005)`. The rolled-back review card was dropped from the session.
- R4, check without the sync first: `a_prefetched_next_card…` FAIL at :109 (Fx::answer unwrap on "not at top of queue"). The other 45 session tests passed.
- R5, fetch ignores `missing_answered`: `a_missing_answered_card_is_reported_even_when_counts_run_first` FAIL at :1539 and `a_missing_answered_card_does_not_fail_the_counts` FAIL at :1264 (both `unwrap_err` on Ok).

## Checks
- Session tests with the fix: 46/46 passed.
- `just parity`: 15/15 passed, including `next_states` (crates/testkit/tests/parity/scheduler.rs:206, which builds the queues and then answers by id), `answer_sequences`, `learning_session`, `queue_order` and `load_balancer`.
- `just check-fast` before the main@eeaa0097 merge: OK (jade-core nextest, clippy, fmt; vitest related 400/400; tsc).
- `just check-fast` after the merge: the first run failed because /home was full ("No space left on device", mold "Disk full?", 784 MB free machine-wide). I deleted only my own incremental cache (`~/.cache/jade-target/scheduler/debug/incremental`, 2 GB) and re-ran: `check-fast: OK (8 changed files)`; fmt OK; clippy -p jade-app -p jade-cli -p jade-core -p jade-sync-server -p jade-testkit reused (passed on this exact tree); nextest on the same packages: `1470 tests run: 1470 passed (5 slow), 3 skipped` (jade-testkit's parity binary included).
- Quick gate (`tools/gates/run.sh --level quick --paths <the 6 changed paths>`), final run with `GATES_NO_REUSE=1`:
  - `G0 PASS — rust rename (4s)`
  - `G1 PASS — rust 1470 (20s)`
  - `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (1s)`
  - `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (25s)`
- Gate history:
  - The first quick-gate run (right after the disk-full episode, with G0 and G1 in parallel) gave `G1 FAIL — new #[ignore] tests (4 > baseline 3)`. This branch adds no `#[ignore]`. The gate's own grep (`grep -rE '#\[ignore' crates app/src-tauri --include='*.rs'`) counts 3 before and after: study_summary_perf_tests.rs:99, backup/perf_bench.rs:116, apkg/tests.rs:478.
  - A watcher polling that grep during two later G1 runs never saw 4. The cause is unexplained: a transient `.rs` file under crates/ during the run is likely, not from this diff.
  - The re-runs were `G1 PASS — rust (reused) (0s)`, then `GATES_NO_REUSE=1` `G1 PASS — rust 1470 (22s)`, then the full run above.

## Decisions & assumptions
Owner answers applied: A-QUEUE-MISSING-CARD (option B: a missing answered card is still reported, and the queues recover by rebuilding; Rev 1 keeps it reported once whatever the call order, in `missing_answered`), A-ANKI-REF (all Anki citations come from tools/parity/anki-ref), A-P16.01 / A-Q6 / A-NAME-JADE (nothing applicable to this change).
Skills loaded: red-green-proof, m05-type-driven, codebase-design, ponytail, verification-before-completion.
1. The answer time is now taken after the commit (`now_secs()` in `record_committed_answer`), not as `timing.now` inside the op. Anki's `update_learning_cutoff_and_count` also calls `TimestampSecs::now()` after the card write. With the FixedClock the value is identical.
2. The struct `AnsweredCard` lives in session.rs. The queue module is private to `scheduler::queue`, so answering.rs records through `Collection::record_committed_answer(id, finished_preview)` instead of naming the type. mod.rs only holds the field types (as granted).
3. `a_rolled_back_answer_leaves_the_queues_alone` injected recorded answers for cards that were never answered, and expected them to be ignored because the card had not moved. That was the inferred-flag behaviour this step removes by design (a recorded answer = a committed answer). I rewrote it into the unqueued-id case that still holds, and the rolled-back case is now proven end to end by `a_failed_answer_records_nothing`, which drives a real rollback. No assertion was weakened: the new tests assert more (card row, `answered`, the next card, and main/intraday/counts).
4. The defensive pop "anywhere in main" stays in the sync, after the head check. It can't be reached, because the check refuses such answers and nothing changes the queues between the check and the record. A committed answer should never leave a stale entry that would fail the next fetch with Internal.
5. The top check runs before the state-conflict check in `answer_card_inner`, while Anki checks the state first and pops after the write, then rolls back. When both are wrong, the error kind differs (InvalidInput instead of Conflict). Nothing is written either way.
6. `MainQueueEntry::reps` is no longer read by session.rs outside tests (the oracle reads it). No dead-code warning fires (clippy -D warnings is clean). Anki's `MainQueueEntry` has no reps; removing it is queues-search's call (builder.rs), see Requests.
7. Nested-transact note: documented on `answer_card` and `record_committed_answer`. Inside an enclosing op, the queues would record an answer the outer op could still roll back. No caller nests it (Tauri command, benches, tests). `check_answer_at_top`'s rebuild path unburies through `transact_no_undo`, so it is documented as "call it outside any op".

## For the master: ANKI_ANALYSIS §9.5 replacement (last two sentences of the "Missing or changed queued card" paragraph)
Replace "Jade's counts call never fails on it, like Anki's: it rebuilds on that not-found. Jade applies answers lazily … (Anki refuses it, `mod.rs:164-177`)." with:

> Jade's counts call never fails on a missing answered card, like Anki's: it rebuilds the queues and keeps the card id, and the next fetch reports it (not-found) once, whatever the call order. The answer's top check does the same.
>
> **Answer-time queue update (QUEUE-ANSWER-NOT-AT-TOP).** Anki updates the queues inside the answer (`update_queues_after_answering_card`, `mod.rs:216-229`, only for `from_queue` answers, `answering/mod.rs:379-389`). Jade records the answer only after its op commits, with an explicit finished-preview flag, and applies it on the next queue read: pop, requeue unless it was a finished preview (`mod.rs:224-228`), then move the cutoff. A recorded answer is a committed one, so nothing is inferred from reps or mtime, and a rolled-back answer is never recorded. **Not at top:** before writing anything, an answer to a card further down the main queue than its head fails with InvalidInput "not at top of queue" (`pop_entry`, `mod.rs:164-177`). Intraday learning cards may be answered wherever they are, and the pending answers are applied first, so a prefetched next card is at the top once its predecessor is answered. **Deviation:** a card with no entry in the existing queues is accepted without changing them (Anki refuses it through `pop_entry`), see OPEN_QUESTIONS (QUEUE-ANSWER-NOT-AT-TOP Q1).

## Requests to master
- **ANKI_ANALYSIS §9.5:** apply the text above.
- **notes/queues-search.md, line 45:** replace "The sync errors on a missing answered card (its `take()` already leaves the queues cleared)." with:
  > The fetch reports a missing answered card (NotFound, "card {id} not found"): its own sync returns the id with the queues left cleared (`take()`); when the counts call or the answer's top check meets it first, they rebuild the queues and store the id in `CardQueues.missing_answered`, which the next fetch reports once (QUEUE-ANSWER-NOT-AT-TOP rev 1). Answers are recorded after commit as `AnsweredCard { id, at, finished_preview }` (session.rs), and `answer_card` refuses a main-queue card below the head ("not at top of queue").
- **Follow-up (queues-search, optional):** remove `MainQueueEntry::reps` and its stale doc ("a different value means the card was answered since", builder.rs:192). The production code no longer reads it, and Anki's entry has no such field. The test oracle reads it for its own change detection; an mtime-only check would miss same-second counted answers there, so the oracle would need another way to detect them.
- **Merge order:** as the plan says, this needs ui-study's CUSTOM-SCRIPT-RECONCILE (reconcile shows the head or restarts on "not at top of queue") in the same batch or an earlier one. Without it, a mid-session rebuild that puts a non-learning card ahead of the card on screen gives an error screen.
- No dependencies, no CCRs. The public signatures are unchanged (`answer_card`, `get_queued_cards`, `queue_counts`). New `pub(crate)` items only.

## Risks noticed
- Answers made through any path other than the reviewer while the queues exist: a card further down the main queue is now refused (Anki parity). The e2e specs answer against the IPC mock (`app/src/ipc/mock/base.ts`, `scenarios/study.ts`), not the Rust core, so no e2e spec is affected and I ran none. The mock does not refuse non-head answers. Mirroring that is for ui-study, if wanted.
- The study queues are cleared by any op that sets `study_queues`. If an op ever answers inside another op, the record-after-commit rule would need the outer commit (documented).
