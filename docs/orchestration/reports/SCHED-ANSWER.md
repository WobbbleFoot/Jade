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

## Follow-ups (other bugs, not fixed)
1. With Bury review siblings on, Anki also counts the card's own entry (due today) as a sibling day (states/load_balancer.rs `has_sibling`); Jade's `view` leaves it out. Real Anki: 7 of 25 seeds gave another day at 2 to 9 day intervals.
2. After an answer Anki only adds the card to the balancer, and only if it is now in the review queue (answering/mod.rs:365-376). Jade removes it from its old day and also adds relearning cards. Fix 1 and 2 together: with 1 alone, a card would avoid its own lapse day.
3. Short-term relearning without steps: Anki keeps `elapsedDays`, and Good sets `remainingSteps` to 0 (states/relearning.rs:116-186); Jade writes 0 and keeps 1. Seen in Anki's output; left out of the fixture, with a comment in the generator.
4. By reading only: intervals between 90 and 91 days are balanced in Anki (`interval as usize > 90`) and not in Jade (`interval > 90.0`).
5. Finding 20, part 2 (learning card without history, interval 0) is fixed by the same line as 9 and 66. Part 1 is still open.

Skills loaded: red-green-proof. Owner answers applied: A-Q14, A-ANSWER-NOT-QUEUED, A-ANKI-REF.
