# Report QUEUE-MISSING-CARD — a queued card missing or changed in storage
**Agent:** queues-search · **Branch:** agent/queues-search/QUEUE-MISSING-CARD · **Head:** 1512f89c (code; this report is the next commit) · **Base:** main@3be3e771
**Status:** DONE

## Summary
- Both queue entry types (`MainQueueEntry`, `LearningQueueEntry`, `crates/core/src/scheduler/queue/builder.rs`) now carry `mtime: TimestampSecs`, taken from `GatheredCard::mtime`. A requeued learning entry takes the answered card's mtime (`Fate::Requeue`).
- The fetch (`get_queued_cards_inner`, `session.rs`) now matches Anki `rslib/src/scheduler/queue/mod.rs:106-120`. A queued card missing from storage gives `AppError::not_found("card {id} not found")`, the same text as `scheduler/states/mod.rs:149`. A card whose mtime differs from its entry gives `AppError::internal("card modified without updating queue: id:{id} card:{mtime} entry:{mtime}")`. One bad entry fails the whole fetch, as in Anki. The old silent `continue` is gone.
- The answer sync (`sync_answered_entries`) gives the same NotFound for an answered card that is missing (`fate` now takes `&Card`). It used to drop the card silently.
- The main-queue safety-net loop (old session.rs 265-278) is removed, because Anki has no such scan.
- Option B (A-QUEUE-MISSING-CARD): both fetch errors call `clear_study_queues()` before they return. The sync error returns after `card_queues.take()`, so the queues are already cleared. The next fetch rebuilds the queues.
- "Done when" (approved plan):
  - ✔ Tests 1-5 plus test 6 in its B form. Each one went red first (evidence below).
  - ✔ Revert-red check:
    - Putting back the old fetch (`continue`, no mtime check) turns tests 1, 2, 3, 6 and 7 red.
    - Putting back the old sync drop turns tests 4 and 6 red.
    - Keeping the errors but removing only the two `clear_study_queues()` calls (Anki's behaviour, option A) turns test 6 and the not-at-top test red. So option B is pinned.
  - ✔ No existing test failed, and none was changed apart from a mechanical oracle adaptation (see Decisions 3).
  - ✔ The answer-not-at-top case is documented by a test.
- Checks:
  - `just check-fast`: OK. fmt, clippy -p jade-core, nextest -p jade-core 1063/1063, 3 skipped.
  - Full `nextest -p jade-core -p jade-testkit` (parity included): 1078/1078 passed, 3 skipped.
- Quick gates (`tools/gates/run.sh --level quick --paths <4 changed paths>`):
  - `G0 PASS — rust rename (192s)`
  - `G1 PASS — rust 1063 (15s)`
  - `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (1s)`
  - `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (208s)`

## Tests added (`crates/core/src/scheduler/queue/session_tests.rs`, section "QUEUE-MISSING-CARD")
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| 1 `a_queued_card_missing_from_storage_is_not_found` | A main-queue card deleted behind the queues' back makes the fetch return NotFound with the text `card {id} not found`. Red first: Ok, because the safety net dropped the card silently. | §9.5; anki mod.rs:109-111 |
| 2 `a_missing_intraday_learning_card_fails_the_whole_fetch` | A missing "ahead" learning card fails the whole intraday fetch, even though the card before it is fine. Red first: Ok. | anki mod.rs:106-120 (one `Result`) |
| 3 `a_card_changed_without_updating_the_queue_is_an_internal_error` | A card whose mtime changed makes the fetch return Internal with the exact `id:/card:/entry:` text. Red first: Ok. | anki mod.rs:112-118 |
| 4 `an_answered_card_missing_from_storage_is_not_found` | The sync gives NotFound for an answered card that is now missing. Red first: Ok, because of `fate(None)` → Drop. | anki mod.rs:216-229 |
| 5 `a_requeued_learning_card_carries_its_new_mtime` | After an answer, the requeued entry has the card's new mtime, so later fetches don't fail. Red first: a temporary `mtime: TimestampSecs::default()` in `Fate::Requeue` made it fail. Fixed to `card.mtime`. | anki learning.rs:72-90 |
| 6 `the_error_clears_the_queues_and_the_next_fetch_rebuilds` | For a changed card, a missing card in the fetch and a missing answered card in the sync: each error leaves `card_queues == None`, and the next fetch works with exact counts (3/0/0, 2/0/0 and 1/0/0 new) and the right card set. | A-QUEUE-MISSING-CARD (B) |
| 7 `answering_a_card_below_the_top_fails_the_next_fetch_once` | Documents today's behaviour (no change made). Answering the second shown card leaves a stale main entry. The next fetch gives Internal, and the fetch after that rebuilds (2 new, the answered card gone). Anki instead rejects the answer (`pop_entry`, mod.rs:164-177, InvalidInput "not at top of queue"). | follow-up QUEUE-ANSWER-NOT-AT-TOP |

Test helpers: `delete_card_raw` and `touch_card_raw` write raw SQL, so no op clears the queues. Without a bug, this is the only way to reach these states.

## Decisions & assumptions
Owner answers applied:
- A-QUEUE-MISSING-CARD (option B): session.rs fetch loop (`clear_study_queues()` before both errors) and sync (`return` after `take()`).
- A-ANKI-REF: every behaviour is quoted from `tools/parity/anki-ref` (paths and lines above).
- A-NAME-JADE: no names touched.
- A-P16.01 and A-Q6: not relevant to this step.

Skills loaded: m13-domain-error, tdd, codebase-design, ponytail, verification-before-completion, m06-error-handling, coding-guidelines, m10-performance, domain-modeling.

1. **Error kind for a changed card: Internal** (accepted by the master). Anki raises it with `require!`, which gives `AnkiError::InvalidInput`. Jade's kinds don't map one to one. In Jade, `InvalidInput` means the caller sent bad input, but this state is a bug in Jade (a card was changed without telling the queues), so `Internal` is the honest kind. The message is Anki's without its `bug: ` prefix, as the approved plan says.
2. **Error text for a missing card** is `card {id} not found` from a small `missing_card(id)` helper. It is the same text as `get_scheduling_states` (states/mod.rs:149), so the UI sees one message for one condition.
3. **Test oracle adaptation (not a re-pin).** `old_sync_answered_entries` in session_tests.rs is the pre-PERF-LEARN-QUEUE oracle. It called `fate(card.as_ref(), …)`. Now that `fate` takes `&Card`, it calls `card.as_ref().map_or(Fate::Drop, |card| self.fate(card, …))`, which is exactly its old behaviour. No assertion changed.
4. **A missing answered card errors in `queue_counts` too.** `queue_counts_inner` runs the same sync, so the NotFound can come from a counts call as well. Anki's counts never fail, because Anki pops the entry at answer time with the card in hand. This differs from Anki only in which call reports the error, and the state can only be reached through a bug.
5. **Removing the safety net** makes one change visible. A card changed outside an answer and outside an op that sets `study_queues` used to be dropped silently when it reached the head. Now it fails one fetch and then the queues rebuild (option B). Anki fails every fetch until something clears the queues.

**For the master to copy:**
- ANKI_ANALYSIS §9.5 (one sentence): **Missing or changed queued card (QUEUE-MISSING-CARD).** `get_queued_cards` re-reads every fetched entry: a card missing from storage fails the whole fetch with not-found, and a card whose mtime differs from its queue entry fails it with "card modified without updating queue" (rslib `scheduler/queue/mod.rs:106-120`; Anki's kind is InvalidInput, Jade's Internal), and Jade returns the same errors but then clears the cached study queues so the next fetch rebuilds them (A-QUEUE-MISSING-CARD, a deliberate deviation: Anki keeps the stale queues, so its error repeats until an op, a deck change or the day rollover clears them).
- OPEN_QUESTIONS (one line): `QUEUE-MISSING-CARD (queues-search, 2026-12-02): deviation from ANALYSIS §9.5 per A-QUEUE-MISSING-CARD option B — a missing (NotFound) or changed (Internal; Anki InvalidInput) queued card fails the fetch as in Anki, then Jade clears the study queues so the next fetch rebuilds, where Anki's error repeats; Jade's lazy answer sync gives the same NotFound for a missing answered card (also from queue_counts, where Anki's counts never fail).`

## Requests to master
- Dependencies: none. CCRs: none (all types touched are `pub(crate)`; no contract change). Cross-path edits: none.
- Follow-up already logged: **QUEUE-ANSWER-NOT-AT-TOP** (scheduler lane). Today, answering a card below the top of the main queue succeeds and makes the next fetch fail once (test 7). Anki rejects the answer. Test 7 should be re-pinned to that behaviour when the follow-up lands.
- Suggestion: the study screen should show a retry action when `get_queued_cards` fails. With option B, one retry recovers. I did not check what the UI does today.

## Round 1 (master review 2026-12-02, plan QUEUE-MISSING-CARD-R1, items 1-4)
**Branch:** agent/queues-search/QUEUE-MISSING-CARD-r1 from 67a5fd0f, with origin/main 38c72670 merged in (5cde45a9; the merge touched only `docs/orchestration/metrics.json` under docs/orchestration, so the report and notes were not reverted). **Fix commit:** f9e74cf8. **Status:** DONE.

Read first: anki-ref `rslib/src/scheduler/queue/mod.rs:106-120` (fetch checks), `164-177` (`pop_entry`), `216-229` (answer-time pop and requeue), `learning.rs:72-90` (`maybe_requeue_learning_card`), `answering/mod.rs:378-390` (`is_finished_preview`).

| # | Finding | What changed (`crates/core/src/scheduler/queue/session.rs`) | Test (session_tests.rs) | Red on 67a5fd0f |
|---|---|---|---|---|
| 1 | A preview answer keeps `reps`, so `fate()` kept the entry and the next fetch failed Internal | `fate()` takes the entry's mtime too. An entry in `answered` counts as answered when reps **or** mtime moved; a rolled-back answer changes neither, so it is still kept. An uncounted (preview) answer is requeued only from queue 4 (PreviewRepeat). A finished preview goes home, possibly into queue 1, and Anki doesn't requeue it (`mod.rs:224-228`). | `a_preview_again_answer_requeues_the_card_and_the_next_fetch_works`, `a_finished_preview_answer_leaves_the_session_and_the_next_fetch_works` | Both: `Err(Internal "card modified without updating queue: id:1710084600004 card:1710084605 entry:1710084600")` at the fetch |
| 2 | An answered main entry below the head stayed in place, so the next fetch failed | The sync finds an answered main entry with `position()` anywhere in the main queue and removes it there. A comment says this stands until QUEUE-ANSWER-NOT-AT-TOP. | Test 7, renamed `answering_a_card_below_the_top_pops_it_from_the_main_queue` | `Err(Internal ... id:1710084600005 card:1710084605 entry:1710084600)` |
| 3 | `queue_counts` returned the sync's NotFound, but Anki's counts never fail | `queue_counts_inner`: on a NotFound from the sync (which already left the queues cleared), it rebuilds with `ensure_queues` and syncs again. Other error kinds still propagate. The fetch keeps the typed errors (option B). | `a_missing_answered_card_does_not_fail_the_counts` | `Err(NotFound "card 1710084600003 not found")` from `queue_counts()` |
| 4 | Nits | The `sync_answered_entries` doc comment now says "one card per answer, never the other queued cards". The oracle's main-head scan is kept and marked answered-path only: with one answer per fetch, it is the oracle's only way to pop an answered main entry, so removing it would break the oracle rather than trim it. The module doc says counts rebuild. | n/a | n/a |
| lead | AnkiDroid PR #20114: note edit, then Undo | No change needed | `a_note_edit_then_undo_keeps_the_session_working`: fetch, edit the head card's note, fetch, undo, fetch. All succeed, the head and counts are unchanged, and 4 cards are returned. | **Passed on 67a5fd0f** (a regression guard, not a bug reveal). The edit and the undo are ops, and undo clears the queues (`undo/mod.rs`), so Jade doesn't reproduce Anki's error here. |

**Adjusted existing tests (no weaker assertion):**
- Test 6, `the_error_clears_the_queues_and_the_next_fetch_rebuilds`: its third part asserted NotFound from `queue_counts()`. Item 3 makes that call rebuild, so the part now asserts the same NotFound from `get_queued_cards()`, the fetch path that keeps the error. The same `card_queues.is_none()` and rebuilt-counts assertions follow.
- Test 7: it pinned today's Internal error plus a rebuild. It now pins the pop: the next fetch is `Ok`, with counts exactly 2/0/0 and cards exactly `[first, third]` in order, so the assertion is stricter than the old "2 cards, the answered one absent".

**Revert-red, run with the fixes in place:**
- I reverted each fix in turn and ran `cargo nextest run -p jade-core -E 'test(/queue::/)'` (86 tests):
  - Item 1 reverted (mtime ignored): both preview tests red, Internal error as above.
  - Item 2 reverted (head only, `.filter(|&p| p == 0)`): test 7 red.
  - Item 3 reverted (always return the error): the counts test red, NotFound.
  - Result: `86 tests run: 82 passed, 4 failed`. Each test fails only on its own item: the preview tests fetch before any counts call, and test 7's answer is counted.
- The naive item-1 variant (requeue an uncounted answer from queue 1 too) turns `a_finished_preview_...` red at the `ids == new` assertion (`85 passed, 1 failed`). This pins the finished-preview rule.
- I restored the fixes: `86 tests run: 86 passed`.

**Checks:**
- `just check-fast` at f9e74cf8: fmt OK, clippy -p jade-core clean, nextest `1071 tests run: 1071 passed, 3 skipped`, `check-fast: OK`.
- Quick gates (`tools/gates/run.sh --level quick --paths "<session.rs session_tests.rs, this report, notes>"`, at 234bfc20, which differs from the final head only in this report):
  - `G0 PASS — rust rename (411s)`
  - `G1 PASS — rust 1071 (225s)`
  - `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (31s)`
  - `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (667s)`

**Decisions (round 1):**
1. **Answered detection = reps OR mtime.** It isn't mtime alone, because a counted answer in the same second as the card's last write keeps the mtime, and fixed-clock tests do exactly that. Known limit (marked `shortcut:` in the code): a *preview* answer in the same second as the card's last write (for example, within one second of building the filtered deck) still looks unanswered. The fetch's mtime check then passes, and the card is offered once more with its new state. There is no error. The upgrade is to pop the entry in the answer path, as Anki does (scheduler lane).
2. **Finished preview isn't requeued.** This goes beyond the plan's "requeue Learn/PreviewRepeat" wording, to match Anki `mod.rs:224-228` / `answering/mod.rs:380-389`. Without it, a learning card whose preview finished would come back into the filtered session from its home deck.
3. **Counts rebuild only on NotFound.** It is the only error the sync makes itself. DB and timing errors still propagate.
4. **Main-queue pop anywhere** is O(main) in memory per answer. It needs no extra card read, and `fetch_after_an_answer_reads_a_constant_number_of_cards` still passes.

**For the master at merge (exact lines):**
- ANKI_ANALYSIS §9.5, a new paragraph after "After an answer, in this order ...": **Missing or changed queued card (QUEUE-MISSING-CARD).** `get_queued_cards` re-reads every fetched entry. A card missing from storage fails the whole fetch with not-found. A card whose mtime differs from its queue entry fails it with "card modified without updating queue" (rslib `scheduler/queue/mod.rs:106-120`). Anki's kind is InvalidInput via `require!` (`error/invalid_input.rs:92-99`), Jade's Internal. Jade returns the same errors, then clears the cached study queues so the next fetch rebuilds them (A-QUEUE-MISSING-CARD, a deliberate deviation: Anki keeps the stale queues, so its error repeats until an op, a deck change or the day rollover clears them). Jade's counts call never fails on it, like Anki's: it rebuilds. Jade detects an answered entry lazily by reps or mtime, so a preview answer (reps unchanged) is popped, and requeued from queue 4 unless finished, as `mod.rs:216-229` does.
- ANKI_ANALYSIS §9.6, last sentence becomes: "The queue is rebuilt lazily when the day rolls over, when settings change, after a sync/undo, or after a missing/changed-card error (A-QUEUE-MISSING-CARD)." (The "Parity: ..." sentence stays after it.)
- OPEN_QUESTIONS: `QUEUE-MISSING-CARD (queues-search, 2026-12-02): deviation from ANALYSIS §9.5 per A-QUEUE-MISSING-CARD option B — a missing (NotFound) or changed (Internal; Anki InvalidInput) queued card fails the fetch as in Anki, then Jade clears the study queues so the next fetch rebuilds, where Anki's error repeats; answered entries are detected by mtime, not reps, so preview answers are popped/requeued as in Anki mod.rs:216-229; the counts call rebuilds instead of failing. Until QUEUE-ANSWER-NOT-AT-TOP, an answer below the top of the main queue is accepted and its entry popped wherever it is (Anki rejects it). Known limit: a preview answer within the same second as the card's last write is not detected (mtime is in seconds).`

**Follow-ups:**
- QUEUE-ANSWER-NOT-AT-TOP (scheduler lane, open): reject the answer as Anki does. Test 7 then re-pins to InvalidInput. Ideally the answer path pops the entry itself, which also removes the same-second preview limit (decision 1).
- QUEUE-ERROR-I18N (ui-study, open): kind-keyed error text and Retry on the study error screen.

Owner answers applied (round 1): A-QUEUE-MISSING-CARD (fetch errors kept, counts rebuild, session.rs), A-ANKI-REF (all behaviour quoted from tools/parity/anki-ref), A-NAME-JADE (no names touched), A-P16.01 and A-Q6 (not relevant).
Skills loaded (round 1): red-green-proof, tdd, codebase-design, ponytail, verification-before-completion.

## Risks noticed
- **Card writes that skip the queues.** Any code path that changes a queued card's mtime outside an answer, without setting `OpChanges::study_queues`, now makes one fetch fail where it used to be silent. The only known case is the not-at-top answer (test 7). Sync and undo clear the queues already (session.rs module doc, undo/mod.rs:79, 263). I did not audit every op. WIRE-SQ covers the op table, and the flag op keeps mtime like Anki (scheduler/manual.rs:177). The full core and testkit suites (1078 tests) found no such path.
- The PERF-LEARN-QUEUE read counter goes down (the safety net read the head of the main queue on every fetch). `fetch_after_an_answer_reads_a_constant_number_of_cards` still passes.
