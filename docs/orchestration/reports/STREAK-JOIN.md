# Report STREAK-JOIN — the study streak ignores review rows whose card is gone
**Agent:** queues-search · **Branch:** agent/queues-search/STREAK-JOIN-r1 (from agent/queues-search/STREAK-JOIN @ 310a6c39 + main @ 3be3e771) · **Head:** see the branch tip · **Base:** main@3be3e771
**Status:** DONE

## Summary
- A-STREAK-ORPHANS: the collection streak counts only answers on cards that still exist (`EXISTS (SELECT 1 FROM cards c WHERE c.id = r.cid)`); `session_summary` stays revlog-only. No contract change, no bindings change. (310a6c39, previous agent.)
- Quiet-slot measurement (r1): the plan's `MAX(id) < day` walk with the `EXISTS` took **~95 ms** median on the orphan-heavy fixture, over the 50 ms line, so the plan's per-day windowed fallback was built: `study_streak` asks one study day at a time `SELECT EXISTS (... r.id >= day_start AND r.id < day_end AND EXISTS card)`. Same semantics; all 23 study-summary tests pass unchanged. Orphan-heavy is now **~1.0 ms**.
- Trap found and fixed while measuring: a constant `r.id > 0` next to the bound `r.id >= ?1` made SQLite seek on the constant bound and scan the whole older log for every day (the run hung past 3 min; EXPLAIN shows `rowid>? AND rowid<?` in both cases, so the plan text does not reveal it). The bound is now clamped in Rust (`start.max(1)`), with a comment.
- Budgets now asserted in the ignored perf test (`study_summary_200k_cards_within_budget`): streak 5 ms (365 and 1,234 days), session summary 10 ms, orphan-heavy streak 50 ms (medians of 20). The test prints median and max.
- Merge of main (JADE-RENAME-a): conflicts in the bench and the perf test resolved to the branch content with jade names (`jade-core`, `jade_core`, `jade-` temp prefix). `python3 tools/rename/jade_rename.py --check`: `jade_rename --check: clean`.
- Plan items: 1 (missed-day mock = streak 1) done in 310a6c39; 2 (URL reset in afterEach) done in 310a6c39; 3 (1,234-day streak, long window asserted separately, unbounded) done in 310a6c39, budget done now; 4 (200k real cards, orphan-heavy variant, perf test and bench) done in 310a6c39; 5 (bench `jade-` temp name + Drop guard) done in 310a6c39; 6 (dated update line in CCR-STUDY-SUMMARY-b) done in 310a6c39.
- `just check-fast`: OK. Quick gates: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (85s)`.

### Measurement (quiet slot, 2026-12-02)
Command: `cargo test -p jade-core --release study_summary_200k -- --ignored --nocapture`. Fixture: 2,000,000 revlog rows, 200,000 real cards, in-memory. Each figure is the median (max) of 20 calls inside one run; three runs each.

Before the fallback (MAX-walk + EXISTS), 15:05:17–15:07:10 UTC, load 1.8–2.2:
| case | run 1 | run 2 | run 3 | median of runs | max |
|---|---|---|---|---|---|
| streak 365 days | 0.961 | 0.988 | 0.998 | 0.988 ms | 1.616 ms |
| streak 1,234 days | 3.629 | 3.228 | 3.545 | 3.545 ms | 4.667 ms |
| streak orphan-heavy | 94.721 | 97.880 | 94.441 | **94.721 ms** | 116.083 ms |
| session summary 30 min | 0.028 | 0.028 | 0.029 | 0.028 ms | 0.036 ms |
All three runs failed on the orphan-heavy 50 ms assertion, which triggered the fallback.

After the fallback (per-day walk), 15:18:55–15:20:37 UTC, load 1.2–1.6:
| case | run 1 | run 2 | run 3 | median of runs | max |
|---|---|---|---|---|---|
| streak 365 days | 0.938 | 0.954 | 0.935 | 0.938 ms | 2.058 ms |
| streak 1,234 days | 3.281 | 3.277 | 3.138 | 3.277 ms | 6.502 ms |
| streak orphan-heavy | 1.017 | 1.009 | 0.998 | **1.009 ms** | 1.058 ms |
| session summary 30 min | 0.028 | 0.028 | 0.028 | 0.028 ms | 0.072 ms |
| full-log window (informational, no budget) | 846 | 849 | 839 | 846 ms | — |
All three runs passed. MEASURE DONE 15:20:37 UTC.

The 1,234-day max (6.5 ms, one call in 20) is over 5 ms; the budget is on the median, which sits at 3.3 ms.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `orphan_rows_never_count` (flipped, approved PREAPPROVED entry 4) | orphan rows give streak 0; later assertions unchanged | A-STREAK-ORPHANS |
| `streak_ignores_days_whose_only_reviews_belong_to_deleted_cards` | a day with only orphan rows does not count | A-STREAK-ORPHANS |
| `streak_mixed_orphan_and_live_rows_on_one_day_counts_the_day` / `streak_orphan_days_break_the_run` | mixed day counts; orphan days break a run | A-STREAK-ORPHANS |
| `collection_streak_equals_deck_streak_of_all_decks` | random day sets across 3 decks with orphans: collection = deck streak | A-STREAK-ORPHANS |
| `study_summary_200k_cards_within_budget` (ignored, release) | 365 / 1,234 / orphan-heavy streak and session budgets | ARCHITECTURE §7 |

Flipped test, before (`orphan_revlog_rows_count_but_deleted_deck_cards_take_their_days`): two orphan rows on days 0 and −1 → `assert_eq!(fx.streak(), 2)`. After (`orphan_rows_never_count`): the same two rows → `assert_eq!(fx.streak(), 0)`; then two new setup lines answer days 0 and −1 on the live card and a new `assert_eq!(fx.streak(), 2)`; the remaining assertions (3, then 2 after the deck is deleted) are unchanged. The `Fx::new` fixture change (a real "Live" deck and card) touches every streak test in `study_summary_tests.rs`; the diff 310a6c39^..310a6c39 removes exactly one assertion line (the flipped `2`), so every other expected value is unchanged.

The fallback itself needed no new correctness test: the walk's contract is pinned by `streak_golden_values`, `the_walk_agrees_with_deck_streaks_on_random_day_sets`, `time_zone_change_moves_the_day` and the orphan tests above, all green before and after (red-to-green for the fallback was the perf test's orphan-heavy assertion).

## Decisions & assumptions
Owner answers applied: A-STREAK-ORPHANS (`stats/study_summary.rs` `study_streak`); A-NAME-JADE (merge resolved to jade names; bench temp prefix `jade-`); A-Q6, A-P16.01, A-ANKI-REF: no new effect in this round.
Skills loaded: m10-performance, sql-queries, tdd.
1. Fallback built because the orphan-heavy case measured 94.7 ms median (> 50 ms), as the plan required.
2. `day_of_id` is now `#[cfg(test)]`: the walk no longer maps ids to days; the helper still pins `day_start_ms` as its inverse in `day_helpers_match_the_sql_floor_rule`.
3. No query-plan regression test for the `r.id > 0` trap: the EXPLAIN text is identical in the good and bad forms, so only timing shows it. The ignored perf test and the criterion bench cover it; the code comment names the trap.
4. The perf-test edits (STREAK_BUDGET, median+max printing) landed inside the merge commit, because they share files with the conflict resolution.

## Requests to master
- ARCHITECTURE §7 row (master-owned), proposed wording: "Study streak (end screen, `stats_study_streak`): ≤ 5 ms median at 2M revlog rows / 200k cards for a 365- or 1,234-day streak; ≤ 50 ms worst case (newest 500k rows orphaned). Measured 2026-12-02: 0.94 / 3.3 / 1.0 ms."
- metrics.json: no new `#[ignore]`; the perf probe is the existing approved one.
- CCRs: none. Dependencies: none.

## Risks noticed
- Any new query that mixes a constant id bound with a bound parameter on the same rowid can silently become a full scan in SQLite 3.54.1; worth a line in the SQL style notes.
- The 1,234-day streak's tail (max 6.5 ms in one call of 20) is close to 5 ms on a busy machine; the median assertion leaves room.

## Gates
- `just check-fast`: `check-fast: OK` (vitest 163 files / 2240 tests passed; fmt, clippy, tsc clean).
- G0 PASS — rust app rename (19s)
- G1 PASS — rust 1060 vitest 519 (65s) (no #[ignore] flag raised)
- G8 PASS — brand clean · Rust licences ok (1s)
- `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (85s)`
- `python3 tools/rename/jade_rename.py --check`: clean
