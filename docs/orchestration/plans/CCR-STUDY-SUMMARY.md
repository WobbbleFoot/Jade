# CCR-STUDY-SUMMARY — approved plan (queues-search aab277bc9d2cc29c7 phase 1, 2026-11-30)

## Definitions
- **A day with study** is a revlog row matching `ANSWERS`: `type IN (0,1,2,3) AND ease BETWEEN 1 AND 4`. Cram counts; manual and rescheduled rows don't. This is exactly P18's `deck_streaks` rule.
- **Streak** is the current run ending today, or ending yesterday when today has no answer yet. 0 means hide the line. Day indices come from `timing_today()` with the shared `revlog_day_sql` floor rule; use one helper, so the two can't drift.
- **Remembered** means `ease > 1`, as today's stats count it.
- **Answered** is the number of answer rows. **Cards** is the number of distinct cards answered (added on apple-designer's call).
- **Time** is the sum of `revlog.time` in whole seconds ("studying"; the number Statistics shows). It is not wall-clock time.

## Shapes (additive CCR; bindings show camelCase)
```rust
pub struct StudyStreak { pub days: u32 }
pub struct SessionMark { pub since_ms: i64 }
pub struct SessionSummary { pub time_secs: u32, pub answered: u32, pub cards: u32, pub remembered: u32 }
impl Collection {
    pub fn study_streak(&self) -> Result<StudyStreak>;
    pub fn session_mark(&self) -> Result<SessionMark>;
    pub fn session_summary(&self, since_ms: i64) -> Result<SessionSummary>;
}
```
Commands: `stats_study_streak()` in `commands/stats.rs`; `study_session_mark()` and `study_session_summary(since_ms)` in `commands/study.rs`. They are thin and read-only. `since_ms` is range-checked to ±(2^53−1) per A-Q6, with an error that names "session mark". The master registers the commands in `commands/mod.rs`, updates `docs/contracts/ipc.md` and `core-api.md`, and regenerates `bindings.ts` at part a's merge.

## SQL
- **Streak:** early-exit `MAX(id)` primary-key range seeks, one per streak day. The cursor starts at `next_day_at` (future rows ignored). `prepare_cached`.
- **Summary:** one primary-key range scan: `COUNT(*), COUNT(DISTINCT cid), TOTAL(time), TOTAL(ease > 1)` over `ANSWERS`.
- **Budget:** a few ms at 200k cards (~2M revlog rows).

## Master's change (binding)
- **The mark is `now_ms` from the collection's Clock.** The summary window is `since_ms < id <= now_ms` at query time.
- The plan's `max(now_ms, MAX(revlog.id))` is wrong. Revlog ids come from the IdGenerator at answer time in ms (`revlog/mod.rs:76-99`), so one future-dated row would put the mark after every new answer, and the summary would read 0 for good.
- **Required test:** with a future-dated row present, answers made after the mark ARE counted, and the future row is not.

## Tests first (`stats/study_summary_tests.rs`)
- **Streak golden values:**
  - empty → 0;
  - [-3..0] → 4;
  - [-3..-1] with nothing today → 3;
  - [-3,-2] → 0; [-1] → 1;
  - a missed day [-9..-6, -2..0] → 3;
  - manual or rescheduled-only days don't count; a cram day does;
  - rollover at 23:59:59 vs 00:00:00 and a 4 am rollover;
  - a time zone change;
  - future, odd and ≤ 0 ids ignored;
  - a deleted deck's cards take their days with them; orphan revlog rows count (recorded in OPEN_QUESTIONS);
  - a mid-session day crossing with `TestClock`;
  - the new walk agrees with `deck_streaks` on random day sets.
- **Summary:**
  - Good/Again/Good → answered 3, cards per distinct ids, remembered 2, time summed;
  - undo → recounted; redo restores; only-undone → zeros;
  - rows at or before the mark are excluded; manual or rescheduled rows in the window are excluded;
  - the future-row test above;
  - read-only, with no undo entry.

## Split
- **a:** core, commands and tests (~450 lines). Blocks apple-designer's P19.04a/c.
- **b:** after a merges and the bindings are regenerated:
  - a criterion bench and a 200k performance test;
  - mock scenarios:
    - default `{timeSecs:372, answered:7, cards:6, remembered:6}`, streak 12;
    - missed-day (streak 0);
    - day-one (1);
    - all-again `{48, 4, 4, 0}`;
    - empty;
    - long (streak 1,234; `{7500, 160, 135, 140}`, so "2 h 5 min" shows).

## Answers (PLAN-OK, master + apple-designer, 2026-11-30)
1. Approved, with the master's mark fix and the `cards` field.
2. `timeSecs` as is, labelled "studying" (apple-designer). No `wallSecs`.
3. Orphan revlog rows count in the collection streak (they differ from the deck streak's join only in that edge case). Record the choice in the report; the master copies it to OPEN_QUESTIONS.
4. Rows synced mid-session after the mark count. Document it; don't guard it.
5. How the screens use it (apple-designer):
   - Study fires `studySessionMark()` and `statsStudyStreak()` without awaiting them before the first card.
   - "Keep going" keeps the same mark.
   - A failed command hides only its part of the screen.
   - The commands must therefore be cheap and never on the answer→next path.
6. Effort medium. Part a lands before P19.04a branches.
