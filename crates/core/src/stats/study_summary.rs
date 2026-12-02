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
/// inverse of the floor rule in `revlog_day_sql`; the one place the streak walk does day math.
pub(crate) fn day_start_ms(next_day_at: i64, day: i64) -> i64 {
    (next_day_at + (day - 1) * DAY_SECS) * 1000
}

/// Relative study day of a positive revlog id (ms): the floor rule of `revlog_day_sql`. Test
/// only since STREAK-JOIN (the walk asks per day); it pins `day_start_ms` as its inverse.
#[cfg(test)]
pub(crate) fn day_of_id(next_day_at: i64, id_ms: i64) -> i64 {
    (id_ms / 1000 - next_day_at).div_euclid(DAY_SECS) + 1
}

impl Collection {
    /// The current study streak (read-only).
    ///
    /// Asks one study day at a time whether it holds a counted answer on a live card (STREAK-JOIN).
    /// Each step reads at most one day's rows, so a long stretch of orphan rows costs one day's
    /// scan, not one card lookup per orphan row (the `MAX(id) < day` walk took ~95 ms on 500k
    /// newest orphan rows; this takes about a millisecond).
    pub fn study_streak(&self) -> Result<StudyStreak> {
        let next_day_at = self.timing_today()?.next_day_at.0;
        let mut stmt = self.storage.db().prepare_cached(&format!(
            "SELECT EXISTS (SELECT 1 FROM revlog r WHERE {ANSWERS} AND r.id >= ?1 AND r.id < ?2 \
             AND EXISTS (SELECT 1 FROM cards c WHERE c.id = r.cid))"
        ))?;
        let mut studied = |day: i64| -> Result<bool> {
            let (start, end) = (
                day_start_ms(next_day_at, day),
                day_start_ms(next_day_at, day + 1),
            );
            // Only positive ids count. The bound is clamped here, not added as `r.id > 0`: with
            // two lower bounds SQLite seeks on the constant one and scans the whole older log.
            let start = start.max(1);
            if end <= start {
                return Ok(false);
            }
            Ok(stmt.query_row([start, end], |r| r.get::<_, bool>(0))?)
        };
        // The streak ends today or, when today has no answer yet, yesterday. Rows at or after
        // tomorrow's start (future-dated) are never seen.
        let mut day = if studied(0)? {
            0
        } else if studied(-1)? {
            -1
        } else {
            return Ok(StudyStreak { days: 0 });
        };
        let mut days = 1u32;
        loop {
            day -= 1;
            if !studied(day)? {
                break;
            }
            days = days.saturating_add(1);
        }
        Ok(StudyStreak { days })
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
