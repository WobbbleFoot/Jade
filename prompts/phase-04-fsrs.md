# Phase 04 — FSRS

**Outcome:** FSRS-6 scheduling identical to Anki 26.x, plus optimizer, retrievability, rescheduling, Easy Days and the load balancer.

---

### P04.01 — FSRS next states
**Read:** ANALYSIS §8 (RULE); ARCHITECTURE §2 (crate pin).
**Do:** Add `fsrs = "=6.6.2"` (the exact version Anki 26.09.4 locks; if Anki has moved on, match its current `Cargo.lock`). Module `scheduler::fsrs`: build `FSRS` from preset params (`fsrs_params_6`, fallback `_5`, `_4`, else defaults); `memory_state(card)` from `data.s/d` (or computed, see P04.02); elapsed days from `lrt` (fallback: last revlog entry); `next_states(memory, desired_retention, elapsed_days)` → put into `StateContext.fsrs_next_states`. Update P03 state code paths for FSRS exactly as §8.3: no interval modifier; passing intervals `hard ≥ 1`, `good ≥ hard+1`, `easy ≥ good+1` via `minimum_review_fuzz_interval`; again interval from FSRS; short-term handling (`< 0.5 day` + no steps or the "short-term with steps" flag → stays in (re)learning); learning Easy ≥ fuzzed Good + 1. Persist `s`, `d`, `dr`, `decay`, `lrt` in `cards.data`; revlog factor = `round(((D−1)/9 + 0.1)×1000)`.
**Tests:** formulas in §8.2 reimplemented as a pure reference function and compared with the crate for random inputs (tolerance 1e-4); golden next-state tables at DR 0.9 and 0.8.
**Commit:** `feat(fsrs): FSRS-6 next states (P04.01)`

### P04.02 — Revlog → FSRS history and memory states
**Read:** ANALYSIS §8.3.
**Do:** Convert a card's revlog to FSRS items: exclude Manual (0 ease) and Rescheduled entries, filtered "cram" reviews without rescheduling, entries before `ignore_revlogs_before_date`; a Forget/reset discards earlier history; same-day reviews have `delta_t = 0`. `recompute_memory_states(preset or search)` for all cards (progress + cancel), falling back to `memory_state_from_sm2(ease, interval, historical_retention)` when history is missing/incomplete. Run it when FSRS is enabled, params change or desired retention changes.
**Tests:** item conversion on crafted revlogs (cram filtered, reset drops history, learning steps on the same day).
**Commit:** `feat(fsrs): memory states from history (P04.02)`

### P04.03 — Optimizer
**Do:** `compute_params(preset_id or search, ignore_before)` using the crate's training API on a blocking thread with progress/cancel; minimum-data handling (return defaults with a "not enough reviews" note); `evaluate_params(params)` → log loss + RMSE(bins) for old vs new; save to `fsrs_params_6` only if the user accepts (the UI decides; core returns both).
**Tests:** runs on a synthetic revlog of ~2k reviews (generated with the crate's simulator) and returns 21 finite params.
**Commit:** `feat(fsrs): optimizer and evaluation (P04.03)`

### P04.04 — Retrievability, per-deck retention, rescheduling, simulator
**Do:** `current_retrievability(card, now)`; register SQLite functions used by search/sort (`extract_fsrs_retrievability`, `extract_fsrs_variable` for s/d) so `prop:r<0.8`, `prop:s>30`, review orders `RetrievabilityAscending/Descending`, `RelativeOverdueness` work; per-deck `desired_retention` override; `reschedule_cards_on_change(preset)` (revlog kind 5, fuzzed, respecting max interval); `simulate_workload(preset, desired_retention_range)` returning daily review counts/time for the options UI (crate simulator).
**Tests:** retrievability matches the formula; reschedule writes kind-5 revlog; search props filter correctly.
**Commit:** `feat(fsrs): retrievability, rescheduling, simulator (P04.04)`

### P04.05 — Easy Days and load balancer
**Read:** ANALYSIS §7 (load balancer), §3.6 (easy days).
**Do:** Behind config `loadBalancerEnabled` (default **on**: Anki 26.09.4 reads a missing key as true, see OPEN_QUESTIONS Q14; update `config/mod.rs`, the dbcheck default and the config tests): when choosing within the fuzz range, weight candidate days inversely by their existing due counts (per preset), and scale by `easy_days_percentages[weekday]` (0 = avoid the day, 1 = normal). Cache due counts per day for the session; update incrementally after each answer.
**Tests:** with Sunday at 0 %, no review lands on Sunday when another day in range exists; distribution flattens a synthetic spike.
**Commit:** `feat(fsrs): easy days and load balancer (P04.05)`
