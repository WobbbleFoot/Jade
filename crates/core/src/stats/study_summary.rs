//! Study streak and session summary (CCR-STUDY-SUMMARY). Read-only.
//!
//! - Streak: consecutive study days with a counted answer (`ANSWERS`) on a card that still
//!   exists (A-STREAK-ORPHANS: rows whose card is gone, kept by an import or a sync, never
//!   count), ending today or, when today has none yet, yesterday. Whole collection, no deck
//!   filter, so a card in a filtered deck counts. Display only: no row is changed.
//! - Session summary stays `revlog` only.
//! - Session: `session_mark` is "now" from the injected clock; `session_summary(since)` counts
//!   answers with `since < id <= now` at query time. Rows synced in mid-session after the mark
//!   count as well (documented, not guarded).

use serde::{Deserialize, Serialize};

use super::graphs::{ANSWERS, DAY_SECS, to_u32};
use crate::collection::Collection;
use crate::error::{AppError, Result};

/// Largest integer a JS `number` holds exactly (A-Q6).
const MAX_SAFE: i64 = (1 << 53) - 1;

/// Consecutive study days; 0 means "hide the line".
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct StudyStreak {
    pub days: u32,
}

/// Where a study session starts: `now` in ms from the collection's clock.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SessionMark {
    pub since_ms: i64,
}

/// What one session achieved.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    /// Sum of `revlog.time`, whole seconds ("studying", not wall-clock).
    pub time_secs: u32,
    /// Answer rows.
    pub answered: u32,
    /// Distinct cards answered.
    pub cards: u32,
    /// Answers with ease > 1.
    pub remembered: u32,
}

/// First millisecond of study day `day` (0 = today) for a given `next_day_at` (secs). The
/// inverse of the floor rule in `revlog_day_sql`. Test only since STREAK-BUDGET: the walk does
/// its day math in SQL (`day_start_sql`), and this is that expression's Rust twin.
#[cfg(test)]
pub(crate) fn day_start_ms(next_day_at: i64, day: i64) -> i64 {
    (next_day_at + (day - 1) * DAY_SECS) * 1000
}

/// `day_start_ms` written in SQL, for the recursive walk: `?1` is `next_day_at` (secs) and `day`
/// is an SQL expression. Pinned to `day_start_ms` by a test.
pub(crate) fn day_start_sql(day: &str) -> String {
    format!("((?1 + ({day} - 1) * {DAY_SECS}) * 1000)")
}

/// Relative study day of a positive revlog id (ms): the floor rule of `revlog_day_sql`. Test
/// only since STREAK-JOIN; it pins `day_start_ms` as its inverse.
#[cfg(test)]
pub(crate) fn day_of_id(next_day_at: i64, id_ms: i64) -> i64 {
    (id_ms / 1000 - next_day_at).div_euclid(DAY_SECS) + 1
}

impl Collection {
    /// The current study streak (read-only).
    ///
    /// Walks back one study day at a time while the day holds a counted answer on a live card
    /// (STREAK-JOIN), as one recursive SQL statement (STREAK-BUDGET: 1,235 separate per-day
    /// statements cost ~5 µs each in statement and read-transaction overhead). Each step reads at
    /// most one day's rows, so a long stretch of orphan rows costs one day's scan, not one card
    /// lookup per orphan row.
    pub fn study_streak(&self) -> Result<StudyStreak> {
        let next_day_at = self.timing_today()?.next_day_at.0;
        // `?2` is the first day asked; the count is the run of studied days from it backwards.
        // Only positive ids count. The lower bound is clamped with `max(1, …)`, not added as
        // `r.id > 0`: with two lower bounds SQLite seeks on the constant one and scans the
        // whole older log. Once a day ends at or before id 1 its range is empty and the walk
        // stops on its own. The live-card check is a join (`c.id` is the primary key, so it is
        // still a pure existence test): written as a nested `EXISTS`, SQLite turns the outer
        // one into a join and runs the card check as a correlated subquery per row, ~20% slower
        // on a day full of orphan rows.
        let mut stmt = self.storage.db().prepare_cached(&format!(
            "WITH RECURSIVE w(day) AS (SELECT ?2 UNION ALL SELECT day - 1 FROM w WHERE EXISTS (\
             SELECT 1 FROM revlog r JOIN cards c ON c.id = r.cid \
             WHERE {ANSWERS} AND r.id >= max(1, {start}) AND r.id < {end})) \
             SELECT COUNT(*) - 1 FROM w",
            start = day_start_sql("day"),
            end = day_start_sql("day + 1"),
        ))?;
        let mut run_from = |day: i64| -> Result<i64> {
            Ok(stmt.query_row([next_day_at, day], |r| r.get::<_, i64>(0))?)
        };
        // The streak ends today or, when today has no answer yet, yesterday. Rows at or after
        // tomorrow's start (future-dated) are never seen.
        let days = match run_from(0)? {
            0 => run_from(-1)?,
            days => days,
        };
        Ok(StudyStreak { days: to_u32(days) })
    }

    /// The start of a session: now from the injected clock.
    pub fn session_mark(&self) -> Result<SessionMark> {
        Ok(SessionMark {
            since_ms: self.now_millis().0,
        })
    }

    /// Answers with `since_ms < id <= now` (read-only).
    pub fn session_summary(&self, since_ms: i64) -> Result<SessionSummary> {
        if !(-MAX_SAFE..=MAX_SAFE).contains(&since_ms) {
            return Err(AppError::invalid_input(format!(
                "session mark {since_ms} is outside the supported range ±{MAX_SAFE}"
            )));
        }
        let now_ms = self.now_millis().0;
        let mut stmt = self.storage.db().prepare_cached(&format!(
            "SELECT COUNT(*), COUNT(DISTINCT r.cid), CAST(TOTAL(r.time) AS INTEGER), \
             CAST(TOTAL(r.ease > 1) AS INTEGER) \
             FROM revlog r WHERE {ANSWERS} AND r.id > ?1 AND r.id <= ?2"
        ))?;
        let (answered, cards, time_ms, remembered) =
            stmt.query_row(rusqlite::params![since_ms, now_ms], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            })?;
        Ok(SessionSummary {
            time_secs: to_u32(time_ms / 1000),
            answered: to_u32(answered),
            cards: to_u32(cards),
            remembered: to_u32(remembered),
        })
    }
}
