# Notes — scheduler

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Pure math lives in free `pub(crate)` fns / `pub(crate)` inherent methods; `Collection` methods are thin wrappers. New `pub` items fail G5 without a CCR.
- `pub(crate)` items not yet used by non-test code need `#[allow(dead_code)] // Consumed by <step>` (clippy runs with `-D warnings`). Remove the allow when the consumer lands.
- Tests cite `ANALYSIS §n` in their doc comments. Test-time stamps: `at(y, m, d, h, mi, s, mins_west)` helper in `timing.rs` tests (via `jiff::civil::date(..).duration_since(date(1970,1,1))`).
- jiff is **1.0** in this workspace: `civil::Date`/`DateTime` have no `to_zoned`; use `duration_since`, `in_tz`, `to_zoned_datetime`. Real zones: `TimeZone::get("America/New_York")`.
- Anki reference source can be fetched from raw.githubusercontent.com/ankitects/anki/main/rslib/... into the scratchpad (AGPL, allowed).

## Timing (P03.01) — what exists
- `scheduler::timing::sched_timing(crt, creation_offset: Option<i32>, now, current_offset, rollover_hour) -> Result<SchedTimingToday>` — exact port of Anki's v2_new / v2_legacy (no V1). `None`/invalid (≥24 h) creation offset → legacy path.
- `is_unix_timestamp(due: i32)` (> 1e9), `SchedTimingToday::{secs_until_rollover, day_for(stamp) -> i64, day_start(day) -> TimestampSecs}`.
- `Collection::timing_for_timestamp` uses `clock().local_offset_mins_at(now)` (Anki uses the offset at the *real* now; same for timing_today). No caching (contract is `&self`); Anki caches in `scheduler_info` and also writes `localOffset` config when it changes — we don't (see report follow-ups).

## Fuzz (P03.04) — what exists
- `scheduler::fuzz` (all pub(crate)): `fuzz_seed(card_id, reps, FuzzMode) -> Option<u64>`, `fuzz_factor(seed) -> Option<f32>`, `with_review_fuzz(factor: Option<f32>, ivl, min, max)`, `minimum_review_fuzz_interval`, `constrained_fuzz_bounds`, `fuzz_bounds`, `fuzz_delta`, `learning_ivl_with_fuzz(seed, secs)`.
- Fuzz off = `None` factor/seed (Anki style). Rescheduling an answered card: pass `reps.saturating_sub(1)` (Anki's `for_reschedule`).
- P03.05: put `fuzz_factor: Option<f32>` in the state context; the load balancer (P04.05) wraps `with_review_fuzz`. Remove the `dead_code` allows as consumers land.
- Golden factors (rand 0.9.4): seed 0 → 0.8014592, 1 → 0.8249526, 42 → 0.13340974.

## State types (P03.02) — what exists
- `states/interval_kind.rs`: `IntervalKind::{InSecs, InDays}` + `maybe_as_days(secs_until_rollover)`, `as_seconds`, `as_revlog_interval` (Anki port).
- `states/steps.rs`: full Anki `LearningSteps<'a>` port (P03.03): `again_delay_secs_learn`, `hard_delay_secs` (first-step special case, +1 day cap before day rounding), `good_delay_secs` (None = graduate), `current_delay_secs`, `remaining_for_good`, `remaining_for_failed`, `is_empty`. hard/good/remaining_for_good/is_empty carry `dead_code` allows until P03.06.
- `states/context.rs`: `StateContext<'a>` (Anki fields minus load balancer / fsrs short-term flags; `filtered: Option<FilteredContext{reschedule, preview_delays}>` replaces Anki's `in_filtered_deck` + `preview_delays` → use `ctx.in_filtered_deck()`; extra `fuzz_mode` for learning-fuzz replay). `StateContext::new(&DeckConfigInner, &DeckKind, &Card, FuzzMode)`; fuzz_factor = factor(seed(id, reps)). `FsrsNextStates` is an empty placeholder struct — P04.01 swaps in `fsrs::NextStates` (needs the fsrs dep via master).
- `Collection::card_scheduling_inputs(&Card) -> CardSchedulingInputs{deck, config, fuzz_mode}`; `.state_context(&card)`. Normal deck → its own preset; filtered → `config_for_deck(odid)` (Anki home_deck_config).
- `states/card_state.rs`: `current_state(&Card, &SchedTimingToday, &StateContext) -> CardState` (Anki `current_card_state`). Uses `timing.now`. Negative elapsed clamps to 0 (Anki wraps via `as u32`).
- Tests live in `states/card_state/tests.rs` (15 tests incl. context + collection lookup).
- Gotcha: in a normal deck a review card's due is `min(due, today)` → early display counts the full interval as elapsed; filtered decks use `odue` and see real elapsed days.

## Review arithmetic (P03.05) — what exists
- `states/review.rs`: `ReviewState::{days_late (i64), interval_kind, revlog_kind, next_states, failing_review_interval -> f32, answer_again, passing_review_intervals}`, `leech_threshold_met`, ease consts (`INITIAL_EASE_FACTOR` etc.). Private `review_card_state`/`relearn_card_state` wrap into `CardState` (no `From` impls on contract types). Tests in `states/review/tests.rs` (ctx helper = `StateContext::new(default preset, normal deck, Card::default(), Off)`).
- FSRS TODO (P04.01): fsrs intervals in passing/failing, memory states per answer (SM-2 → `None`), short-term Again branch (relearn when interval < 0.5 d, scheduled_secs = days × 86 400; needs `fsrs_allow_short_term`/`fsrs_short_term_with_steps_enabled` ctx flags).
- `with_review_fuzz` keeps Anki's f32 overshoot: it can return upper+1, e.g. 36,500 → 36,501 (master decision in P03.05 rev 1: parity wins and the cap was reverted). Property tests must allow exactly +1 at max via `fuzz::anki_overshoot_possible` / `within_f32_rounding_of`. Never cap.
- With fuzz factor `Some(0.0)` a max-clamped interval fuzzes *down* (lower bound), e.g. IM 10 / max 5 → (4,5,5); (5,5,5) needs fuzz off or 0.99.

## Transitions (P03.06) — what exists
- `states/{learning,new,relearning,filtered}.rs`: `next_states` + `interval_kind` on every state; `CardState::next_states/interval_kind` dispatch lives in `filtered.rs` (private `CardState::normal()` strips the rescheduling wrapper).
- Shared private wrappers in `states/mod.rs`: `learn_card_state`, `review_card_state`, `relearn_card_state` (children use them via `super::`).
- `Collection::get_scheduling_states` / `answer_button_intervals_secs` are live (contract). Tests: `states/tests.rs` (walk, filtered, collection with `col.add_card`).
- Relearning Again re-applies `failing_review_interval` (current-Anki recollection, NOT verified upstream; fetch was blocked in P03.06). If parity fixtures disagree, change `RelearnState::answer_again` + `relearning_steps_and_graduation`.
- f32 ease in tests: write derived eases as expressions (`2.5 - 0.2 - 0.15`), since a literal `2.15` is a different f32.

## Answering (P03.07) — what exists
- `answering.rs`: `answer_card` = `transact(Op::AnswerCard, answer_card_inner)`. Private `CardStateUpdater` (Anki port: apply_{new,learning,review,relearning,preview}_state), `RevlogPartial` (kind from the state *before*), `bury_siblings`, `add_leech_tag`, `validate_custom_data`, `remove_from_filtered_deck_{before_reschedule,restoring_queue}` (free fns; P03.08/P12.01 may lift them to `pub(crate)`).
- Private `CardState::{revlog_kind, leeched, new_position, learn_state(_mut), normal_state(_mut)}` + `NormalState::{revlog_kind, leeched}` live in answering.rs.
- Learning fuzz seed = id + reps *before* the answer (= `reps − 1` replay in `current_state`). Due uses `timing.now` (clock), not `answered_at`; revlog id = `answered_at` ms.
- Filtered: Review/New outcomes move the card home; (re)learning stays in the filtered deck with `odue = 0`. Preview: no reps, no `lrt`, revlog kind Filtered; finished → home, restore odue + queue from type.
- Deck counters go to the card's *current* deck (Anki `updater.deck`), queue New → new+1, Review → review+1; millis capped.
- `study_queues` marked only if siblings buried or card suspended (Answer Card doesn't set it from card rows).
- Tests: `answering/tests.rs` (16). Fixture: in-memory col + `add_notetype_inner` + `add_note_only`; filtered decks via `UPDATE decks SET kind`. No `Op::UpdateCard` exists — tests use `Op::SetDueDate` for setup writes.
- FSRS TODO (P04.01/02): revlog `factor` = difficulty scaled 100–1100 under FSRS; memory state is written from the next state (SM-2 → cleared, as Anki).
- Fetching upstream: shell commands mentioning the raw-content host got blocked (worktree guard / classifier). Ask master for sources if needed.

## Manual ops (P03.08) — what exists
- `manual.rs`: all contract ops live. `pub(crate) Card::restore_queue_from_type` (answering uses it); `answering::{remove_from_filtered_deck_before_reschedule, saturating_i32}` are now `pub(crate)`.
- Private helpers: `cards_for_ids` (dedup, skip missing), `card_ids_where(sql, param)`, `log_manually_scheduled_review` (Manual, button 0, factor = ease or FSRS d scaled `((d−1)/9+0.1)·1000`), `Card::{last_position, original_or_current_due, set_due_date, schedule_as_new, set_new_position}`.
- RNG for ranges and shuffles: `StdRng::seed_from_u64(now_millis)` (clock-injected).
- `unbury_if_day_rolled_over` uses `transact_no_undo` + `storage.put_card` (no mtime/usn change). Flags: `storage.put_card` with usn −1 and the mtime kept.
- Forget restore/new-card position, the reposition `nextPos` handling and the `schedule_as_new` field list were ported from memory (no upstream fetch). Check them against the parity fixtures.
- Asked master to exclude `Op::SetFlag` from the derived `study_queues` (undo/mod.rs).

## Filtered decks (P12.01) — what exists
- `filtered/mod.rs`: contract ops live; `pub(crate)` `empty_filtered_deck_inner`, `rebuild_filtered_deck_inner`, `save_and_build_filtered_deck` (empty build → InvalidInput, rolled back). `decks/update.rs` remove hook calls `empty_filtered_deck_inner`.
- Build = search `(term) -is:suspended -is:buried -deck:filtered` with `SearchOrder::Filtered`, truncate to limit, positions from −100 000 running across terms; only positive dues are replaced (a day-0 review keeps 0). Reschedule off → queue Review on build.
- `filtered/custom_study.rs`: limit bumps lower `new/review_studied` on deck + ancestors + descendants (from Python `extendLimits`, memory); session deck "Custom Study Session" (reused if filtered, error if normal). Defaults 10/50 when no stored extend amount. available_* = raw totals (not "beyond limit").
- Deck names in tests: a fresh collection's day is 0.

## Custom scheduling (P14.02) — what exists
- `custom.rs`: script stored as JSON string under Anki key `cardStateCustomizer` (100 KiB cap, undoable via set_config_json). Core never runs it; the frontend sandboxed worker is requested from master. `cd` persistence/validation lives in answering.rs.
- A-Q14 (owner): `loadBalancerEnabled` defaults to ON (commit f72c525 on agent/scheduler/P04.05-AQ14, since P04.05 was checked out in another worktree).
- Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md every step; reports need "Owner answers applied: A-…".
- `run.sh` G1 fails fast on the expected bindings test, so run `cargo nextest run --workspace --no-fail-fast` too.

## Gotchas
- Creation-day before rollover: "day −1" is clamped to 0, so day 0 lasts until the *second* rollover. Don't assert "+1 at every next_day_at" from creation.
- DST: fixed offset of `now` for the whole day → next_day_at an hour off on change days until recompute (ANALYSIS §4). Day count never goes backwards.
- Legacy path: at exactly the rollover, `next_day_at == now` (secs_until_rollover 0).
- Wired Collection methods return NotImplemented until P01.02 (`creation_stamp`) and P01.03 (`get_config`, `rollover_hour`) merge.

## Ideas for later steps
- Integration test for `timing_today` on a real in-memory collection once P01.02/P01.03 land (set crt, creationOffset, rollover; FixedClock with offset).
- Saturating helpers: chained `saturating_*` can clamp an intermediate value and then move away from the bound. Do extreme-range arithmetic in i128 and clamp once (bit `day_start`).
- G8 (JS licences) failed env-wide at P03.01 time ("Unknown" licences from pnpm). Not ours; report it, don't fix.
- Gate output: don't pipe `run.sh` through `tail`, because G1 details get cut. Use `--only G1` and read `target/gates/g1-nextest.log`.

## FSRS (P04.01, done)
- `fsrs = "=6.6.2"` in workspace + core manifests. `fsrs/model.rs`: `Fsrs { w, inner: fsrs::FSRS }`; `next_states` → crate (returns `Result`). Scalar port (`port_next_states`, `retrievability`, `next_interval`, `step`) is `#[cfg(test)]` only, the oracle in `fsrs/model/tests.rs`.
- Crate facts: S_MIN 0.001; interval NOT clamped (max_ivl caps it); `FSRS::new` clips params; last S/D clamped before step.
- ctx: `fsrs_item/fsrs_memory/fsrs_short_term`; `CardSchedulingInputs.fsrs: Option<FsrsCardInputs>`. Config `fsrs` defaults ON (Q10) → SM-2 collection fixtures set `BoolKey::Fsrs=false` (answering, filtered, states tests).
- Gates: `--paths` is one space-separated quoted string.

## FSRS history (P04.02)
- `fsrs/memory_state.rs`: `reviews_for_fsrs(entries, next_day_at, training, ignore_ms)` (training mode ready for P04.03), `single_card_revlog_to_item`, `Collection::compute_memory_state`, `Fsrs::{memory_state, memory_state_from_sm2}`, `ignore_revlogs_before_ms`.
- Parity replay `fsrs/parity_tests.rs` over `fsrs/testdata/*.json` (copies of P05.06a). Fixtures are UNFUZZED (ANKI_TEST_MODE honoured) → replay with FuzzMode::Off.
- Anki stores s 4 dp, d 3 dp (`answering::round_to_places`). Relearn Hard keeps elapsed_secs; leaving relearning keeps review elapsed_days.

## Optimizer (P04.03)
- `fsrs/params.rs`: `fsrs_training_set` (reviews_for_fsrs training mode + card ids), compute via `fsrs::compute_parameters` on a scoped thread (50 ms poll, want_abort on cancel), evaluate via `FSRS::evaluate`. Defaults returned → `not_enough_data`.
- Handoffs (protocol §2a): docs/orchestration/handoffs/<STEP>.md, deleted in the final commit.

## Retrievability / reschedule / simulator (P04.04)
- `fsrs/retrievability.rs`: `retrievability_at(memory, elapsed_secs, decay)` = THE shared curve (queues-search to switch stats/graphs.rs + queue/gather.rs); `data_retrievability`, SQL fn `extract_fsrs_retrievability` (storage must register; allow(dead_code) until then).
- `fsrs/reschedule.rs`: `card_desired_retention`, reschedule (kind 5, Op::RescheduleCards), `simulate_workload` (seed 42, crate default costs).

## FSRS parity vs Anki 26.09.4 (PARITY-FSRS2) — verified facts
- Generator `tools/parity/generate_fsrs_history.py` (system `anki` 26.9.4 works: `TZ=UTC ANKI_TEST_MODE=1 python3 -I ...`), fixtures in `crates/core/src/scheduler/fsrs/testdata/fsrs_{memory,reschedule,training,workload}.json`, replay `fsrs/history_parity_tests.rs`. Revlog rows are relative to next rollover (`daysAgo`/`offSecs`).
- Stored memory state: replay of the revlog only. `compute_memory_state` has NO SM-2 fallback and recompute leaves new cards stateless; the SM-2 fallback (`memory_state_with_sm2_fallback`) is for scheduling only.
- SM-2 start = first review of the USABLE history (`ReviewsForFsrs.start`), not of the whole revlog.
- Reschedule: review-type, not suspended (buried ok), has a revlog item; days from the last graded row (button 1-4, not manual/resched/cram; filtered with factor != 0 counts), never `lrt`; no clamp.
- Simulator: `new_cards_ignore_review_limit` from the collection bool; review priority = lowest retrievability first; results are Monte Carlo (Anki's seed unknown), test tolerance 6 % / 15 %.
- Simulator review order / leech-suspend threshold are now mapped from the preset (PARITY-FSRS3); Anki's simulate ignores easy days (measured), so do we.
- Optimizer output now compared with Anki (PARITY-FSRS3): 8 epochs (`ANKI_NUM_EPOCHS`), training and evaluation sets sorted by each item's last-review revlog time (`ReviewsForFsrs.item_times`), card_ids passed; parameters equal to 1e-3. `evaluate_fsrs_params_with_cutoff` is the cutoff-aware entry (Tauri command not updated, CCR suggested).
- Generator `tools/parity/generate_fsrs_parity3.py` (fixtures `fsrs_optimizer.json`, `fsrs_simulate.json`); on a loaded machine it took up to 15 min wall.
- Anki's `compute_fsrs_params` takes about 2 s per call, so run the `training` fixture kind alone.
- Harness: heredocs with `cat >>` and complex pipelines are refused by the worktree guard; use python3 -I - or the Write tool.

## Load balancer (P04.05)
- `scheduler/load_balancer.rs`: `find_interval` weighted pick (seed = fuzz seed), `day_weight`, `easy_days_modifiers`, `load_balancer_for` (on by default). `StateContext::review_fuzz` = Anki ctx.with_review_fuzz; use it for all review fuzz.
- r3: LB acts only when `state.card_queues` is Some (Anki lifecycle). PARITY-LB replay in fsrs/parity_tests.rs (fuzz ON, clock at recorded weekday/offset/rollover) passes 13/13. Rescheduling filtered decks wrap only (re)learning outcomes. Parity fixtures now read from crates/testkit/fixtures/parity.
- r4/r5: counting = exact Anki due-range SQL (no queue/type/odid filter). Session balancer = Mutex<SessionLoadBalancer> in CardQueues.scheduler_slot (P05.04), built on first use, updated after each answer; testkit load_balancer REPLAYED 13/13 via get_queued_cards.
## Deck-options queries (CCR-8/9)
- `scheduler/preview.rs`: `scheduler_today`, `steps_preview` (SM-2 state machine, fuzz off), `interval_label` = Anki answer_button_time_collapsible (structured; UI does i18n). Command stubs in commands/scheduler.rs need registering in commands/mod.rs (master).

## PERF-LEARN-QUEUE (answered-ids sync)
- `CardQueues.answered` (answer order) is pushed by `answer_card_inner` after `update_card`; `sync_answered_entries` handles only those ids (one card read each, via `read_queue_card`, counted in tests) plus the 1-card main-head safety check. Requeue is per answer, in answer order (Anki mod.rs:216).
- Oracle test keeps the old full scan as `old_sync_answered_entries` in session_tests.rs; one answer per fetch is identical to it.
- Lazy `take(limit)` DROPPED: the order vec is ids only (no SQL), so it is not measurable next to the per-card reads; not parity-relevant.
- Findings (1)-(2) below were FIXED in LEARN-QUEUE-PARITY; (3) kept on purpose (defensive).

## LEARN-QUEUE-PARITY (intraday learning queue = Anki)
- `CardQueues.learning_cutoff` = Anki `current_learning_cutoff`: build time, then each answer's time (collection clock, not the client `answered_at`), or the clock when all counts are zero (`refreshed_counts`). Time alone never moves it. `answered: Vec<(CardId, TimestampSecs)>`.
- Per answer: pop, `requeue_learning_entry` with the STALE cutoff (nudge `next.due + 1 < cutoff + learn_ahead`, main empty; insert by `binary_search_by (reps == 0, due)`), THEN `learning_cutoff = answer time`. Keep (unchanged card) moves nothing. Counts are derived from queue + cutoff (`current_counts`), presentation uses filters (`due <= cutoff`, `cutoff < due <= cutoff + ahead`), never take_while.
- Behavioural consequence (owner chose it): a learning card that falls due waits behind main until the next answer. Tests that call `f.clock.advance_secs` then expect a due learning card first must answer something in between.
- Fixture `learning_session.json`: generator runs ops at `T0 + k + 0.05` on real seconds and reruns on a second-boundary slip; ~40 s; two runs byte-identical. `ANKI_TEST_MODE=1 python3 -I tools/parity/generate.py <dir> learning_session` (the system `anki` 26.9.4 works). Replay `queues.rs::learning_session` on a FixedClock at `NOW + k`.
- Test-writing trap: heredoc + `;` chains with python in one Bash call is refused by the worktree guard; use `python3 -I - <<EOF` alone or a script file in the scratchpad.
- Still differs from Anki: counts derived (equal unless the clock goes backwards); undo clears queues. (`intraday_learning_only` vs `fetch_limit`: fixed in LEARN-FETCH-LIMIT.)

## LEARN-FETCH-LIMIT
- `get_queued_cards_inner`: `truncate(fetch_limit)` only when `!intraday_learning_only` (Anki `queue/mod.rs:104`; branch 97-102 has no `take`). Intraday-only = every now entry, then every ahead entry, no main, no cap. Counts unaffected (computed before).
- Fixture ops for `learning_session` may be `["fetch", at, limit, intraday_only]`; the 2-item form means limit 100, flag false, so old scenarios are unchanged. New scenario goes at the END of `LS_SCENARIOS`.
- Tool traps: the worktree guard refuses `cp`/`git show` chains mixed with cargo in one command; save the fix as a patch in the scratchpad and use `git apply -R` / `git apply` for the revert-red.

## Deck Options save (OPTIONS-WINDOW-d)
- `fsrs/inputs.rs`: `deck_fsrs_inputs()` before a save, `reschedule_changed_decks(before, job)` after. Compares as Anki update.rs:226-316. Rescheduling runs per scope (`reschedule_scope`), not only per preset.
- Any new op that changes a deck's preset or retention must take the inputs first and call `mark_fsrs_recompute_if_changed`; its command must run `run_pending_fsrs_job`.
- Screens save through `save_deck_edits` / `save_preferences_edits` (`edits::apply_edits!`): the macro names every field, so a new struct field fails to compile until it is listed.
- Pending recompute: an op that takes a deck off a preset must also call `keep_fsrs_recompute_of_deck(deck, old_preset)`; the marker for a preset covers only the decks on it when the job runs.

## SCHED-ANSWER (2026-12-23)
- Studied counters: New -> new; Review **and DayLearn** -> review; Learn / PreviewRepeat -> nothing (`answering.rs`).
- `bury_siblings` skips queues gathered before the answered card's (`gather_order`, Anki bury_and_suspend.rs:146-165). Pass the card as it was *before* the answer.
- Set due date branches on config `fsrs`, never on `data.memory_state()`. FSRS + new queue or interval 0 -> interval 0, no `max(1)`. `memory_state_with_sm2_fallback` gives `None` for interval 0. Manual tests that pin SM-2 use `sm2_col_at` (new collections have FSRS on).
- Load balancer: preset of `home_deck_id()`; sibling days only when that preset has `bury_reviews`, the card's own entry included. An empty day weighs 1.0 and ignores every modifier, so a fixture needs loads on **every** candidate day to see siblings or Easy Days.
- No due card of the preset in `[today, today + 99)` -> no entry -> plain fuzz, and answers never create one (`SessionLoadBalancer::add_card` = `get_mut`; only `insert_due`, while building, creates). Answers only add, and only cards in queue Review. One-answer fixtures can't show any of this: use `load_balancer_session` (whole sessions, `lb_session` in generate.py).
- Session fixtures need every card overdue by another number of days: ties are ordered by `fnvhash(id, mod)`, so by the clock. In a fresh collection today is day 0, and a due of 0 or less is kept by a filtered deck.
- Open: an undo rebuilds Jade's queues and so the balancer; Anki keeps it. An answer no longer does (QUEUE-ORDER).
- Fixtures: `answer_effects.json` (new), `manual_ops` `set_due_date_*/fsrs_*`, `next_states` `fsrs_no_steps*`, `load_balancer` `busy_*` and `fsrs_relearning/*` (fuzz on). Regenerate with the main checkout's `.claude/tmp/anki-26.09.4/python tools/parity/generate.py ...`; with `-I` the child processes would have used the system's Anki 26.11.

## FSRS-MEMORY
- `refresh_fsrs_data(card, preset, model, retention)` in `fsrs/memory_state.rs` is what FSRS stores on a card; the recompute and Change Deck share it. The caller writes the card.
- `storage.time_of_last_review` = Anki's `time_of_last_review.sql`. Don't filter revlog rows by hand for "last review": cram is easy to forget.
- `reviews_for_fsrs` returns one item outside training. Training items are capped at 512 reviews (`MAX_TRAINING_REVIEWS`), above the trainer's `max_seq_len` of 256.
- `Fsrs::memory_state_from_sm2` reads a historical retention outside 0.7-0.97 as 0.9 (Anki does it when it reads a preset). With `preset_params` below, no preset value I know of can stop the recompute.
- `Fsrs::preset_params` passes over a set the model refuses. Every finite set of 21 is accepted: `FSRS::new` clips it.
- `FsrsTrainingRequest` = what the options screen shows, saved or not. Core never reads the stored preset for training settings.
- Real Anki 26.09.4 for fixtures: `TZ=UTC ANKI_TEST_MODE=1 .claude/tmp/anki-26.09.4/python tools/parity/generate_fsrs_history.py <dir> memory derived set_deck` (main checkout; not `python3 -I`, the system Anki is newer).
