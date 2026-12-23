# SCHED-ANSWER report

## Summary
- Branch `agent/scheduler/SCHED-ANSWER` on `lane/base-core` (759db5ec). All 15 findings proven, none dropped; they are 7 bugs.
- Judge: real Anki 26.09.4 (main checkout's `.claude/tmp/anki-26.09.4/python`), through `tools/parity/generate.py`. Anki paths below are under `tools/parity/anki-ref/rslib/src/scheduler/`.
- Red, then green, with the same tests in one slot: core scheduler tests 296 of 308 passed, then 308 of 308; parity replay 4 of 31 tests failed, then 31 of 31. `cargo clippy -p jade-core -p jade-testkit --all-targets -- -D warnings` and `cargo fmt --check` clean. The public API snapshot is unchanged; no IPC change.

| Findings | Bug, now as Anki | Anki lines | Red before the fix |
|---|---|---|---|
| 7, 18, 22, 65 | An interday learning answer uses the review limit | answering/mod.rs:428-434 | `interday_learning_answer_uses_the_review_limit`: studied (0, 0), Anki (0, 1); `limit/dayLearn_answered`: 2 reviews left, Anki 1 |
| 8, 24 | An answer never buries siblings gathered before its own queue | bury_and_suspend.rs:132-165 | `siblings_are_buried_per_preset`, `earlier_gathered_siblings_are_not_buried`; `answer_effects` 10 of 19 (both rows together) |
| 9, 66 | Set Due Date goes by the FSRS setting; a new card keeps interval 0 | reviews.rs:38-68, fsrs/memory_state.rs:417 | `manual_ops` 16 of 40: a new card's first Good gave 31 days, Anki 2; 3 unit tests |
| 19 | w17 or w18 = 0 turns short-term scheduling off for 21 parameters | answering/mod.rs:522-534 | `next_states` 8 of 66; `parameter_sets` |
| 12, 17, 67 | Leaving relearning, FSRS's interval is rounded, then fuzzed | states/relearning.rs:59, 108, 159, 190-193 | `fsrs_relearning/*` 9 of 10; unit test: 5.4 days gave 7, Anki 6 |
| 10, 68 | Sibling days count only when the preset buries review siblings | answering/mod.rs:249-256 | `busy_sibling_on_day25/bury_off_*` 2 of 2; `due_range_counting_matches_anki_quirks` |
| 11, 68 | Cards in rescheduling filtered decks are balanced with their home preset, Easy Days included | answering/mod.rs:243-262 | `busy_filtered_resched/*` 4 of 4; `load_balancer_is_opt_in` |

## Tests and fixtures corrected (they pinned the wrong result)
- `siblings_are_buried_per_preset`: a new card's answer expected the review and interday siblings buried (bury_and_suspend.rs:148-152).
- `load_balancer_is_opt_in`: expected no balancer in a filtered deck (answering/mod.rs:243-262).
- `due_range_counting_matches_anki_quirks`: expected sibling days with burying off; now empty, and day 10 with burying on (answering/mod.rs:249-256).
- `set_due_date_on_new_card_logs_manual_entry`, `set_due_date_keeps_interval_unless_bang`, `set_due_date_range_learning_and_filtered`: they check SM-2 values but ran with FSRS on; they now turn it off, values unchanged (reviews.rs:38-66).
- `next_states_match_anki`, `load_balancer_matches_anki` (core): scenario counts 55 to 66 and 13 to 31. In the red run these two failed on the count, not on behaviour.
- Fixtures: `answer_effects.json` is new (19). `manual_ops` +20 and `next_states` +11, old scenarios byte-identical. `load_balancer` +18 and regenerated: old scenarios choose the same days, only the recorded weekday and the new inputs differ. Two generator runs were identical.
- The generator started its fuzz-on child with `-I`, which would have loaded this machine's Anki 26.11. It now keeps the parent's flags and checks the version.

## Speed (reasoned, not measured)
- Default presets do less: the per-card sibling scan is skipped unless Bury review siblings is on. Burying writes the same or fewer cards.
- Filtered decks now build the session balancer once per queue build, as normal decks already do. Set Due Date reads one more setting per call.

## Docs
ANKI_ANALYSIS §7, §8.3, §9.2, §10 and §17 (new Set Due Date paragraph); `tools/parity/README.md`; notes/scheduler.md.

## Not run
Full Rust suite, app checks (nothing in `app/` changed), gates, Playwright. The commits were tested together, not one by one.

## Revision 1 (review of 782b3321)
Branch `agent/scheduler/SCHED-ANSWER-FIX`, on top of 782b3321: the builder's worktree still held the step branch and the worktree guard refused to detach it. The step branch can be fast-forwarded to it.

| Review point | Answer | Anki lines | Red on 782b3321 |
|---|---|---|---|
| Balancing and Easy Days when no card of the preset is due | Right, fixed: plain fuzz, and an answer never adds the entry | states/load_balancer.rs:228, 267-273 | `load_balancer_session` (new kind) 4 of 6: 23 of 30 intervals differ (48 days, Anki 51, for example) for a filtered deck holding the whole preset, with and without Easy Days, and for a normal deck whose cards are all overdue. With one other card due both match before and after. `a_preset_without_a_due_card_stays_on_plain_fuzz_after_answers` |
| Old follow-up 1: the card's own entry is a sibling day | Right, fixed | :88-90 | `busy_own_entry/*` 2 of 2 (Good 4, Anki 5); `due_range_counting_matches_anki_quirks` |
| Old follow-up 2: relearning cards counted | Right, fixed: only cards in the review queue are added, nothing is removed | answering/mod.rs:365-376 | `lapses_are_not_counted`; `a_lapse_is_not_added_to_the_balancer`; `session_balancer_is_kept_...` |
| Old follow-up 4: 90 to 91 days | Right, fixed | states/load_balancer.rs:220 | `good_90.5_days/*` 2 of 2 (Good 86, Anki 85); `falls_back_without_seed_or_far_out` |
| Old follow-up 3: relearning without steps | Right, fixed. By reading, it also changes `cards.left` after Good when "short-term with steps" is on; the fixture has no such case | states/relearning.rs:58-71, 107-119, 158-173 | `next_states` 2 of 70 (`fsrs_no_steps/relearning`, `relearning_late`) |
| Set Due Date with a stored last review time | No difference: now 4 fixture scenarios, green before and after | reviews.rs:44-47 | none |

- Red, then green, with the same tests: core scheduler tests 347 of 354, then 354 of 354; parity replay 29 of 32, then 32 of 32. Clippy for both crates and `cargo fmt --check` clean.
- Tests corrected: `load_balancer_is_opt_in` needs a due card on the preset first (:228); `due_range_counting_matches_anki_quirks` expects the own day 0 too (:88-90); `session_balancer_is_kept_in_the_queue_slot_and_updated_after_answers` expects the card to stay on day 0 (answering/mod.rs:365-376). Counts: core `next_states` 66 to 70, `load_balancer` 31 to 35.
- Fixtures: made twice with real Anki 26.09.4, identical, and no old scenario changed. `lb_run` now crafts its target last: under load the elapsed second in `fsrs_relearning/*` moved between runs.
- Speed (reasoned, not measured): an answer no longer searches every day of every preset for the card, and a lapse skips the update. The rest does the same work.

## Follow-ups (other bugs, by reading only, not fixed)
1. Undo, and an answer that buries siblings or suspends the card, rebuild Jade's queues and so the balancer; Anki keeps it (queue/mod.rs:210-214, queue/undo.rs:42-54). A preset without an entry can then get one early. Needs a place outside `CardQueues` to keep the balancer (`collection/`, `scheduler/queue/`). Noted in ANKI_ANALYSIS section 7.
2. With FSRS off, a relearning card that still has a memory state loses it when it leaves relearning on Hard or Good; Anki keeps it (`self.review.into()`, states/relearning.rs:129, 183).
3. Finding 20, part 2 (learning card without history, interval 0) is fixed by the same line as 9 and 66. Part 1 is still open.

Skills loaded: red-green-proof. Owner answers applied: A-Q14, A-ANSWER-NOT-QUEUED, A-ANKI-REF.
