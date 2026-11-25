# Phase 03 — Scheduler: time, states, SM-2

**Outcome:** a pure, deterministic state machine that computes the four answer outcomes for any card exactly as Anki does with FSRS off, and applies an answer to the database with revlog, leeches and burying.

---

### P03.01 — Study-day timing
**Read:** ANALYSIS §4.
**Do:** `SchedTimingToday { now, days_elapsed, next_day_at }` from `crt`, creation/current UTC offsets (minutes west), rollover hour (config, default 4, clamp 0–23). Helpers: `secs_until_rollover`, `is_unix_timestamp(due)` heuristic for learning dues, `day_for(timestamp)`.
**Tests:** before/after rollover, rollover 0 and 23, negative/positive UTC offsets, DST change days, collection created after rollover, `days_elapsed` never negative.
**Commit:** `feat(scheduler): study-day timing (P03.01)`

### P03.02 — Scheduling state types
**Read:** ANALYSIS §5.
**Do:** `CardState = Normal(New|Learning|Review|Relearning) | Filtered(Preview|Rescheduling)`; `LearnState`, `ReviewState`, `RelearnState`, `NewState { position }`; `SchedulingStates { current, again, hard, good, easy }`; `IntervalKind::{InSecs, InDays}` with `maybe_as_days(secs_until_rollover)`; `StateContext` built from preset + card + timing (steps, multipliers, graduating intervals, max interval, lapse settings, leech threshold, fuzz factor, optional FSRS next states). `Card::current_state(timing)`.
**Tests:** state derivation for each queue/type combination (incl. interday learning, filtered cards).
**Commit:** `feat(scheduler): state types and context (P03.02)`

### P03.03 — Learning steps
**Read:** ANALYSIS §6.2 (RULE).
**Do:** `LearningSteps` (minutes): `again_delay_secs_learn`, `hard_delay_secs` (first-step special case: average of steps 0 and 1; single step → `min(1.5×, +1 day)`; >1 day rounded to whole days), `good_delay_secs`, `remaining_for_good`, `remaining_for_failed`, index from `remaining % 1000`.
**Tests:** golden table: steps `[1,10]`, `[1]`, `[10, 1440]`, `[3 days]`, empty; hard on first vs later step.
**Commit:** `feat(scheduler): learning steps (P03.03)`

### P03.04 — Deterministic fuzz
**Read:** ANALYSIS §7 (RULE); ADR-0005.
**Do:** `fuzz_delta`, `fuzz_bounds`, `constrained_fuzz_bounds`, `with_review_fuzz(factor, ivl, min, max)`, `minimum_review_fuzz_interval(ivl, prev, max)`; seed = `card_id.wrapping_add(reps)`; factor = `StdRng::seed_from_u64(seed).random_range(0.0f32..1.0)` (rand `=0.9.4`, ADR-0011); `FuzzMode::Off` returns the rounded, clamped interval. Learning-step fuzz: `secs + rng[0, min(25 % of secs, 300 s))`.
**Tests:** Anki's check values (2.5 → 2/3/4 at factors 0/0.5/0.99; 7 → 5/7/9; 17 → 14/17/20; < 2.5 unfuzzed; max respected); same seed → same result.
**Commit:** `feat(scheduler): deterministic fuzz (P03.04)`

### P03.05 — Review and lapse arithmetic (SM-2)
**Read:** ANALYSIS §6.1, §6.3–6.5 (RULE).
**Do:** `ReviewState::next_states(ctx)`: chained hard/good/easy with minimums, interval modifier, fuzz, max clamp; early-review formulas when `elapsed < scheduled`; `answer_again`: lapses+1, leech check `leech_threshold_met`, lapse interval with `lapse_multiplier`/`minimum_lapse_interval`, ease floor 1.3, → Relearning if relearn steps exist else Review.
**Tests:** port Anki's cases with fuzz factor 0 — `ease 1.3, ivl 1, elapsed 1` → `(2,3,4)`; same with interval modifier 10 and max interval 5 → `(5,5,5)` at fuzz factor 0.99 or fuzz off (`(4,5,5)` at factor 0, as in Anki); hard multiplier 0.1, `ivl 2, ease 1.3` → `(1,3,4)` (a low hard multiplier must not pull Good down); leech threshold table (8 → 8, 12, 16…; 3 → 3, 5, 7…; 0 off); `proptest`: `1 ≤ hard ≤ good ≤ easy ≤ max` (strict when max allows).
**Commit:** `feat(scheduler): SM-2 review and lapse math (P03.05)`

### P03.06 — Learning, relearning and new-card transitions
**Read:** ANALYSIS §6.2, §6.4, §5.
**Do:** `LearnState::next_states`, `RelearnState::next_states` (Good on the last step → stored lapse interval; Easy → stored interval + 1 day; ease unchanged — see ANALYSIS §6.2), `NewState::next_states` (= learning from step 0), graduation to `graduating_interval_good` / `_easy` with initial ease; interday steps via `maybe_as_days`; filtered `Preview` states (again/hard/good preview delays; 0 = return home) and `Rescheduling` (wraps normal state, early-review aware).
**Tests:** full walk New → Learning → Review → Relearning → Review with fixed clock and fuzz off, asserting every intermediate state.
**Commit:** `feat(scheduler): learning/relearning transitions (P03.06)`

### P03.07 — Answering a card
**Read:** ANALYSIS §6.6, §3.4, §10.
**Do:** `answer_card(CardAnswer { card_id, current_state, new_state, rating, answered_at, millis_taken, custom_data })`: verify `current_state` still matches (else `Conflict`); write card fields per §6.6 (intraday fuzzed due vs DayLearn day number, `original_position` when leaving New, ease ×1000); revlog row (ease 1–4, kind, `ivl`/`lastIvl` sign convention, factor, time capped by `cap_answer_time_to_secs`); deck "studied today" counters; leech → tag `leech` + suspend if configured; bury siblings per preset; all one undoable op ("Answer Card").
**Tests:** revlog fields per transition; leech suspend; sibling burying flags; undo restores card, revlog, counters.
**Commit:** `feat(scheduler): answer card (P03.07)`

### P03.08 — Manual scheduling operations
**Read:** ANALYSIS §10, §17 (bulk ops), §3.4 (revlog kinds).
**Do:** `bury_cards`, `bury_notes` (−3), `unbury_deck`, auto-unbury at rollover (`lastUnburied`, also when it's > 7 days in the future); `suspend/unsuspend` via `restore_queue_from_type` (learning: unix-timestamp due → queue 1, else 3); `set_due_date("0" | "1-7" | "5!")` (revlog Manual, `!` also sets interval); `forget/reset(restore_position, reset_counts)`; `reposition_new(start, step, randomize, shift_existing)`; flags; all undoable with OpChanges.
**Tests:** each op's card fields and revlog rows; unsuspend restores the right queue.
**Commit:** `feat(scheduler): manual scheduling ops (P03.08)`
