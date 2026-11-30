# STREAK-JOIN: plan (agent a37d8e979f2ac2234 phase 1, 2026-11-30)

PLAN STREAK-JOIN (queues-search, read-only; skills sql-queries and m10-performance loaded)

FACTS
- Collection streak: `crates/core/src/stats/study_summary.rs:62-84`. It runs one prepared `SELECT MAX(r.id) FROM revlog r WHERE {ANSWERS} AND r.id > 0 AND r.id < ?1` per streak day (`ANSWERS` = graphs.rs:34). It never reads `cards`; the module header (l.4) says "orphan revlog rows count".
- Deck streak: `insights_tree.rs:601-615` (`deck_streaks`). It runs `SELECT DISTINCT day FROM revlog r JOIN cards c ON c.id = r.cid` and scopes on `HOME_DECK` (deck_map.rs:17).
- Indexes (0001_initial.sql:139-143): the `revlog.id` PK serves the descending range scan, and `cards.id` (INTEGER PRIMARY KEY) serves the join. `ix_revlog_cid` is not used. No migration is needed.
- Measured baseline (report CCR-STUDY-SUMMARY-b): streak median 0.963 ms at 2M rows and 365 days.

CHANGE
Add `AND EXISTS (SELECT 1 FROM cards c WHERE c.id = r.cid)` to the walk query. There is no deck filter, so cards in a filtered deck still count. The header comment changes to "rows whose card exists". `session_summary` stays revlog-only (A-STREAK-ORPHANS names the streak only). Display only: nothing is imported or exported differently. Contract change: none (same signature, same IPC type, no bindings change).

Risk: an orphan-heavy newest history makes the reverse scan skip every orphan row, one rowid lookup each. If the typical streak stays under 5 ms but the orphan-heavy case (newest 500k rows orphaned) is over 50 ms, fallback: a per-day windowed query (`id >= day_start AND id < day_end AND ... LIMIT 1`). Its worst case is one day's rows per step, with the same semantics, so the same tests pass.

TESTS FIRST (study_summary_tests.rs)
Existing tests insert revlog rows with `cid` 1 and no card, so they would go red. `Fx::new` will create one real deck and card, and `row` and `raw` will use its cid. That is a fixture change, not a weakened assertion.
- `streak_ignores_days_whose_only_reviews_belong_to_deleted_cards`: red now. The day's only rows have a card deleted via `remove_cards`.
- `streak_mixed_orphan_and_live_rows_on_one_day_counts_the_day`: a live row and an orphan row on the same day.
- `streak_orphan_days_break_the_run`: the orphans sit in the middle of a run.
- Rewrite `orphan_revlog_rows_count_but_deleted_deck_cards_take_their_days` as `orphan_rows_never_count`. It is the old test with the orphan assertion flipped from 2 to 0. The reason is A-STREAK-ORPHANS, which I will record in the report.
- `collection_streak_equals_deck_streak_of_all_decks`: random day sets, orphans included, across 3 decks. The collection streak equals `deck_insights(root)` when every deck is in scope. This extends the existing agreement test, which uses one deck.
- Undo/redo of a card delete: kept (already covers the join via `undo`).
- `bound_params_only`: unchanged (no new values in the SQL).

SIX NITS
1. The "missed-day" mock pairs streak 0 with 7 answers. Core cannot return that, because answering today makes the streak at least 1. Request to ui-study and apple-designer, file `app/src/ipc/mock/scenarios/study-summary.ts` (the owner header says queues-search; your brief says ui-study. I will edit it only if you confirm that owner). Change: `missed-day` becomes `streakDays: 1` with the default summary, comment "after a missed day: Day 1 of a new streak". In `study-summary.test.ts`, l.40 `toBe(0)` becomes `toBe(1)`. The `empty` case already covers streak 0 with 0 answers. Question: `day-one` and `missed-day` now share `days: 1`, and React cannot tell them apart from `days` alone. Does apple-designer want one end-screen line for both?
2. In `study-summary.test.ts` l.67-72, `replaceState` is reset only on the last line. Move the reset into `afterEach`.
3. In the perf test, add a 1,234-day streak and a long window (`session_summary(0)` already runs informationally; assert it separately and leave it unbounded). Rows spread across 1,234 days fit (about 1.6k rows per day, unique second offsets). Budget: assert 5 ms for the streak, but set the final figure only after I measure it. Baseline is about 1 ms, and the join should add under 1 ms.
4. Fixture: insert 200k real `cards` rows (all NOT NULL columns, `did` 1) in perf test and bench. Add an orphan-heavy variant (newest 500k rows orphaned).
5. Bench: use `tempfile`/`std::env::temp_dir` with a `jade-` name and remove the file via a Drop guard (the current cleanup is skipped on panic). The `athena-` prefix goes, per A-NAME-JADE.
6. In `reports/CCR-STUDY-SUMMARY-b.md`, edit these stale lines: the status "bench cannot run until manifest entry", "Timed numbers: pending", "Command 2: NOT MEASURED", the "Requests to master" items (the manifest entry, the registry and the G1 baseline all landed in 55d556c7), and "A-STREAK-ORPHANS left alone". I will add a dated "Update (STREAK-JOIN)" line rather than rewrite history.

COST
Today (the deck list) has a 100 ms budget (ARCHITECTURE §7), and the streak is a separate IPC call. I will measure with `cargo test -p athena-core --release study_summary_200k -- --ignored --nocapture` on the 2M-row, 200k-card fixture, before and after, on a quiet machine. I will record the load, the time and the three cases (365 days, 1,234 days, orphan-heavy). Proposed budgets: 5 ms typical, 50 ms worst case.

OUT OF SCOPE
SUMMARY-WINDOW-CLAMP and BENCH-CID (the criterion run and its recorded numbers).

SIZE
About 250 changed lines (core 10, tests 150, perf test and bench 70, mock and test 15, report 10). That is under the 600-line limit.

QUESTIONS FOR MASTER
1. Who owns the mock scenario file, queues-search or ui-study?
2. May I add a Today/streak row to ARCHITECTURE §7 (master-owned)? The streak has no row of its own today.
3. Confirm that flipping the orphan test to "never count" is what A-STREAK-ORPHANS intends.

## Master's answers (PLAN-OK, 2026-11-30, master project-hercules-a7)
1. **The mock scenario file** `app/src/ipc/mock/scenarios/study-summary.ts` and its test are yours (its header says so, from CCR-STUDY-SUMMARY-b). Edit granted.
2. **missed-day becomes `streakDays: 1`** with the default summary, as you propose. Whether the end screen must tell "day one" from "a new streak after a missed day" is asked of apple-designer. If it must, that is a contract change and a step of its own; it is outside this step.
3. **ARCHITECTURE §7:** give the row's wording in your report. The master adds it at integration.
4. **The flipped test is approved under A-STREAK-ORPHANS**, which overrules the behaviour it pinned: `orphan_revlog_rows_count_but_deleted_deck_cards_take_their_days` becomes `orphan_rows_never_count`, orphan assertion 2 → 0. Show it before and after in the report. Every other existing assertion stays as it is; list each existing test the fixture change touches and confirm its expected values are unchanged. (Written in the pre-approval ledger, entry 4, so the owner sees a changed test.)
5. **`EXISTS` as proposed.** Build the per-day windowed fallback only if your measurement shows the orphan-heavy case over 50 ms, and say so with the numbers.
6. **Budgets:** assert the 5 ms figure in the ignored perf test only after a measurement on a quiet machine. Stop with `PARTIAL: QUIET SLOT NEEDED (measure) ~10 min` for it; the master resumes you with `quiet slot: go`.
7. **Build:** a fresh agent, effort high, skills sql-queries and m10-performance, once the LaTeX compile is off the machine.
