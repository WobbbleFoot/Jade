# CCR-STUDY-SUMMARY-a — report (queues-search)

Branch `agent/queues-search/CCR-STUDY-SUMMARY-a`, base main @ a0fea28 (worktree already there).

## Summary
- Core: `crates/core/src/stats/study_summary.rs` (`study_streak`, `session_mark`, `session_summary` + `StudyStreak`, `SessionMark`, `SessionSummary`), re-exported from `stats/mod.rs`. No `lib.rs` change needed.
- Commands: `stats_study_streak` (commands/stats.rs), `study_session_mark`, `study_session_summary(since_ms)` (commands/study.rs). Unregistered; master registers and regenerates bindings.
- Tests: 19 in `stats/study_summary_tests.rs`. Red first (17 of 19 failed against stubs; the 2 passing were the SQL-helper test and the read-only test, both trivially true on stubs), then green.
- Gates: `just check-fast` OK (1183 tests); quick gate G0 PASS, G1 PASS (1183), G8 PASS; `just parity` 12/12. G5 not run (master updates the snapshot).

## Decisions and notes
- Mark = `now_millis()` from the Clock; window `since < id <= now` at query time. Required future-row test passes (`a_future_dated_row_does_not_swallow_the_session`).
- Day math: one helper pair `day_start_ms` / `day_of_id`; a test checks it against `revlog_day_sql` at every day edge (+/-1 ms).
- Streak: `SELECT MAX(id) ... id > 0 AND id < ?` seek per streak day, `prepare_cached`, starting below tomorrow's start (future ignored). Agreement with `deck_streaks` tested on 40 seeded random day sets.
- **Orphan revlog rows count** in the collection streak (differs from the deck streak's join only there). Master: copy to OPEN_QUESTIONS. Deleting a deck/cards removes their revlog (deck-stats lifecycle), so those days leave the streak; undo restores them (tested).
- Rows synced mid-session with id in `(since, now]` count; documented in the module doc, not guarded.
- `time_secs` = whole seconds of the summed `revlog.time` (sum first, then /1000). `since_ms` outside +/-(2^53-1) gives `InvalidInput` "session mark N is outside the supported range" (A-Q6). No product name appears in strings.
- Read-only: no transact, `undo_status` unchanged (asserted).
- Perf (budget a few ms at 2M revlog rows) not measured here; part b. Streak is O(streak length) PK seeks; the summary is one PK range scan. A very long run of manual-only rows near the cursor would scan them (rare).
- Environment: `~/.local/bin/athena-rustc-wrapper` was missing during one clippy run (check-fast failed on `deck_tree` bench); a rerun was fine. Not caused by this step.

## Anki reference (day arithmetic)
`tools/parity/anki-ref/rslib/src/scheduler/timing.rs` lines 36-46: `rollover_passed = rollover_today_datetime <= now_datetime`; `next_day_at` = rollover today (+1 day if passed). Lines 69-80: `days_elapsed` subtracts one when the rollover has not passed. Study day d spans `[next_day_at + (d-1)*86400, next_day_at + d*86400)`, which is what `day_start_ms` encodes.

## Contract lines for the master
ipc.md:
- `stats_study_streak() -> StudyStreak { days: u32 }` (read-only)
- `study_session_mark() -> SessionMark { sinceMs: i64 }` (read-only)
- `study_session_summary(sinceMs: i64) -> SessionSummary { timeSecs: u32, answered: u32, cards: u32, remembered: u32 }` (read-only; InvalidInput naming "session mark" outside +/-(2^53-1))

core-api.md (`athena_core::stats`):
- `Collection::study_streak(&self) -> Result<StudyStreak>`
- `Collection::session_mark(&self) -> Result<SessionMark>`
- `Collection::session_summary(&self, since_ms: i64) -> Result<SessionSummary>`

Owner answers applied: A-P16.01, A-Q6 (range check, error names "session mark"), A-ANKI-REF (timing.rs quoted), A-APPLE-WEB-3 and A-Q22 (shapes per plan, nothing UI here), deck-stats lifecycle (deleted deck days leave the streak, tested), and the product-name relay (no literals).
