//! `graphs()` (ANALYSIS §22): every Statistics-screen series from SQL aggregates over `revlog`
//! and `cards`, restricted to the cards matching the search.
//!
//! Conventions (Anki's stats screen):
//! - A revlog row's study day is relative to today (0 = today, −1 = yesterday), using the
//!   rollover through `next_day_at`: `day = floor((secs − next_day_at) / 86400) + 1`.
//! - Answers are rows with `ease` 1–4 and kind learn / review / relearn / filtered; manual and
//!   rescheduled rows are left out.
//! - Young/mature reviews split on the interval *before* the answer (`lastIvl` < 21 days; a
//!   NULL `lastIvl` from a damaged file reads as 0, young).
//! - `days` limits the revlog-based series and the future-due / added ranges (0 = all time);
//!   Today uses its own fixed period.
//! - Revlog parity (ANALYSIS §22 "RULE (Stats graphs, revlog)"): Today's mature split counts
//!   every answer kind; Hours skip filtered rows; Answer Buttons put filtered rows in Learning;
//!   True Retention reads the revlog from a day before the range (`next_day_at − (days + 1)`
//!   days, all of it when `days` is 0) up to the next day start.

use std::collections::BTreeMap;

use rusqlite::types::Value;

use super::{
    ButtonCounts, CardCounts, DayCount, GraphsData, HistogramBucket, HourStat, RetentionCell,
    ReviewDay, TodayStats, TrueRetentionRow, TrueRetentionTable,
};
use crate::cards::CardData;
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::scheduler::fsrs::retrievability::data_retrievability;
use crate::scheduler::timing::SchedTimingToday;
use crate::search::SearchOrder;

pub(crate) const DAY_SECS: i64 = 86_400;
/// Shifts timestamps positive before integer division, so SQLite's truncation is a floor.
pub(crate) const DAY_SHIFT: i64 = 1_000_000;
/// Mature = interval ≥ 21 days.
pub(crate) const MATURE_DAYS: i64 = 21;
/// Answer rows (not manual / rescheduled).
pub(crate) const ANSWERS: &str = "r.type IN (0, 1, 2, 3) AND r.ease BETWEEN 1 AND 4";
/// Rows that count toward true retention, as in Anki (rslib/src/stats/graphs/retention.rs:55-61,
/// rslib/src/revlog/mod.rs:115-131): a rated answer that is not cramming (filtered row with
/// factor 0) on a card whose previous interval was at least a day (a review row, or `lastIvl`
/// ≥ 1 day, or ≤ −86400 seconds). So learn and relearn rows with a day-long previous interval
/// count, and so does a non-cram filtered review. Built on `ANSWERS` rather than Anki's
/// `ease > 0` (the FSRS-MALFORMED-ROWS precedent): the two differ only on malformed rows
/// (manual/rescheduled rows with a button, or ease above 4).
pub(crate) const TRUE_RETENTION_ROWS: &str = "r.type IN (0, 1, 2, 3) AND r.ease BETWEEN 1 AND 4 \
     AND NOT (r.type = 3 AND r.factor = 0) \
     AND (r.type = 1 OR r.lastIvl >= 1 OR r.lastIvl <= -86400)";

pub(crate) fn to_u32(value: i64) -> u32 {
    u32::try_from(value.max(0)).unwrap_or(u32::MAX)
}

/// Retrievability now from a card's stored FSRS state (`None` without a memory state).
/// `due` is the home due (original due in a filtered deck).
pub(crate) fn card_retrievability(
    data: &CardData,
    due: i32,
    interval: u32,
    timing: &SchedTimingToday,
) -> Option<f32> {
    data_retrievability(
        data,
        i64::from(due),
        i64::from(interval),
        i64::from(timing.days_elapsed),
        timing.next_day_at,
        timing.now,
    )
}

/// SQL for the relative study day of a revlog row (`r.id` in ms).
pub(crate) fn revlog_day_sql(next_day_at: i64) -> String {
    format!(
        "((r.id / 1000 - {next_day_at} + {shift}) / {DAY_SECS} - {days} + 1)",
        shift = DAY_SHIFT * DAY_SECS,
        days = DAY_SHIFT
    )
}

/// Counts per distinct value, ascending.
fn buckets(rows: impl IntoIterator<Item = (f32, u32)>) -> Vec<HistogramBucket> {
    let mut map: BTreeMap<i64, u32> = BTreeMap::new();
    for (start, count) in rows {
        // Values are whole numbers already (SQL rounds); the key keeps them ordered.
        *map.entry(start.round() as i64).or_default() += count;
    }
    map.into_iter()
        .map(|(start, count)| HistogramBucket {
            start: start as f32,
            count,
        })
        .collect()
}

struct Scope {
    /// `cid IN (…)` / `c.id IN (…)` restriction (bound `?1`), or none for the whole collection.
    card_ids_json: Option<String>,
}

impl Scope {
    fn revlog_filter(&self) -> &'static str {
        if self.card_ids_json.is_some() {
            "r.cid IN (SELECT value FROM json_each(?1))"
        } else {
            "?1 IS NULL"
        }
    }

    fn card_filter(&self) -> &'static str {
        if self.card_ids_json.is_some() {
            "c.id IN (SELECT value FROM json_each(?1))"
        } else {
            "?1 IS NULL"
        }
    }

    fn param(&self) -> Value {
        self.card_ids_json.clone().map_or(Value::Null, Value::Text)
    }
}

impl Collection {
    pub(crate) fn graphs_inner(&mut self, search: &str, days: u32) -> Result<GraphsData> {
        let scope = if search.trim().is_empty() {
            Scope {
                card_ids_json: None,
            }
        } else {
            let ids: Vec<i64> = self
                .search_cards(search, SearchOrder::None)?
                .into_iter()
                .map(|id| id.0)
                .collect();
            Scope {
                card_ids_json: Some(
                    serde_json::to_string(&ids)
                        .map_err(|err| AppError::internal(err.to_string()))?,
                ),
            }
        };
        let timing = self.timing_today()?;
        let prefs = self.get_preferences()?;
        let nda = timing.next_day_at.0;
        // Revlog rows from this id on (0 = all time).
        let since_ms = if days == 0 {
            0
        } else {
            (nda - i64::from(days) * DAY_SECS) * 1000
        };

        let fsrs = prefs.fsrs;
        Ok(GraphsData {
            today: self.today_stats(&scope, nda)?,
            future_due: self.future_due(&scope, &timing, days)?,
            future_due_has_backlog: false,
            reviews: self.review_days(&scope, nda, since_ms)?,
            card_counts: self.card_counts(&scope)?,
            intervals: self.card_histogram(&scope, "c.ivl")?,
            eases: if fsrs {
                Vec::new()
            } else {
                self.card_histogram(&scope, "c.factor / 10")?
            },
            difficulty: if fsrs {
                self.card_histogram(&scope, &fsrs_value_sql("d", "((v - 1.0) / 9.0 * 100.0)"))?
            } else {
                Vec::new()
            },
            stability: if fsrs {
                self.card_histogram(&scope, &fsrs_value_sql("s", "v"))?
            } else {
                Vec::new()
            },
            retrievability: if fsrs {
                self.retrievability_histogram(&scope, &timing)?
            } else {
                Vec::new()
            },
            hours: self.hours(&scope, nda, since_ms, prefs.rollover)?,
            buttons: self.buttons(&scope, since_ms)?,
            added: self.added(&scope, nda, days)?,
            true_retention: self.true_retention(&scope, nda, days)?,
            fsrs,
            rollover_hour: prefs.rollover,
            today_date: self.study_day_date(&timing),
        })
        .map(|mut data| {
            data.future_due_has_backlog = data.future_due.iter().any(|d| d.day < 0);
            data
        })
    }

    fn today_stats(&self, scope: &Scope, nda: i64) -> Result<TodayStats> {
        let sql = format!(
            "SELECT COUNT(*), TOTAL(r.time), TOTAL(r.ease > 1), \
               TOTAL(r.lastIvl >= {MATURE_DAYS} AND r.ease > 1), \
               TOTAL(r.lastIvl >= {MATURE_DAYS}), \
               TOTAL(r.type = 0), TOTAL(r.type = 1), TOTAL(r.type = 2), TOTAL(r.type = 3) \
             FROM revlog r WHERE {ANSWERS} AND r.id >= ?2 AND {}",
            scope.revlog_filter()
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let today_start_ms = (nda - DAY_SECS) * 1000;
        let stats = stmt.query_row(rusqlite::params![scope.param(), today_start_ms], |row| {
            let n =
                |i: usize| -> rusqlite::Result<u32> { Ok(to_u32(row.get::<_, f64>(i)? as i64)) };
            Ok(TodayStats {
                answer_count: to_u32(row.get(0)?),
                answer_millis: n(1)?,
                correct_count: n(2)?,
                mature_correct: n(3)?,
                mature_count: n(4)?,
                learn_count: n(5)?,
                review_count: n(6)?,
                relearn_count: n(7)?,
                early_review_count: n(8)?,
            })
        })?;
        Ok(stats)
    }

    fn review_days(&self, scope: &Scope, nda: i64, since_ms: i64) -> Result<Vec<ReviewDay>> {
        let day = revlog_day_sql(nda);
        let sql = format!(
            "SELECT {day} AS day, r.type, COALESCE(r.lastIvl, 0) >= {MATURE_DAYS}, COUNT(*), \
               TOTAL(r.time) \
             FROM revlog r WHERE {ANSWERS} AND r.id >= ?2 AND {} GROUP BY 1, 2, 3 ORDER BY 1",
            scope.revlog_filter()
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![scope.param(), since_ms])?;
        let mut days: BTreeMap<i32, ReviewDay> = BTreeMap::new();
        while let Some(row) = rows.next()? {
            let d = i32::try_from(row.get::<_, i64>(0)?).unwrap_or(i32::MIN);
            let kind: i64 = row.get(1)?;
            let mature: bool = row.get(2)?;
            let count = to_u32(row.get(3)?);
            let millis = to_u32(row.get::<_, f64>(4)? as i64);
            let entry = days.entry(d).or_insert_with(|| ReviewDay {
                day: d,
                ..ReviewDay::default()
            });
            let (n, ms) = match (kind, mature) {
                (0, _) => (&mut entry.learn, &mut entry.learn_millis),
                (2, _) => (&mut entry.relearn, &mut entry.relearn_millis),
                (3, _) => (&mut entry.filtered, &mut entry.filtered_millis),
                (_, false) => (&mut entry.young, &mut entry.young_millis),
                (_, true) => (&mut entry.mature, &mut entry.mature_millis),
            };
            *n = n.saturating_add(count);
            *ms = ms.saturating_add(millis);
        }
        Ok(days.into_values().collect())
    }

    fn hours(&self, scope: &Scope, nda: i64, since_ms: i64, rollover: u8) -> Result<Vec<HourStat>> {
        // Hours since the start of the study day, then shifted to the local clock hour.
        // Filtered rows are skipped, as in Anki (rslib/src/stats/graphs/hours.rs:32-40).
        let sql = format!(
            "SELECT ((r.id / 1000 - {nda} + {shift}) % {DAY_SECS}) / 3600, COUNT(*), \
               TOTAL(r.ease > 1) \
             FROM revlog r WHERE {ANSWERS} AND r.type != 3 AND r.id >= ?2 AND {} GROUP BY 1",
            scope.revlog_filter(),
            shift = DAY_SHIFT * DAY_SECS
        );
        let mut out: Vec<HourStat> = (0..24u8)
            .map(|hour| HourStat {
                hour,
                ..HourStat::default()
            })
            .collect();
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![scope.param(), since_ms])?;
        while let Some(row) = rows.next()? {
            let since_rollover: i64 = row.get(0)?;
            let local =
                usize::try_from((since_rollover + i64::from(rollover)).rem_euclid(24)).unwrap_or(0);
            if let Some(slot) = out.get_mut(local) {
                slot.total = slot.total.saturating_add(to_u32(row.get(1)?));
                slot.correct = slot
                    .correct
                    .saturating_add(to_u32(row.get::<_, f64>(2)? as i64));
            }
        }
        Ok(out)
    }

    fn buttons(&self, scope: &Scope, since_ms: i64) -> Result<ButtonCounts> {
        let sql = format!(
            // Learn, relearn and filtered rows are Learning, as in Anki
            // (rslib/src/stats/graphs/buttons.rs:72-76).
            "SELECT CASE WHEN r.type IN (0, 2, 3) THEN 0 \
                    WHEN r.lastIvl >= {MATURE_DAYS} THEN 2 ELSE 1 END, r.ease, COUNT(*) \
             FROM revlog r WHERE {ANSWERS} AND r.id >= ?2 AND {} GROUP BY 1, 2",
            scope.revlog_filter()
        );
        let mut out = ButtonCounts::default();
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![scope.param(), since_ms])?;
        while let Some(row) = rows.next()? {
            let group: i64 = row.get(0)?;
            let ease = usize::try_from(row.get::<_, i64>(1)? - 1).unwrap_or(0);
            let counts = match group {
                0 => &mut out.learning,
                1 => &mut out.young,
                _ => &mut out.mature,
            };
            if let Some(slot) = counts.get_mut(ease) {
                *slot = slot.saturating_add(to_u32(row.get(2)?));
            }
        }
        Ok(out)
    }

    /// True retention over the revlog Anki loads for the graphs: from a day before the range
    /// (`next_day_at − (days + 1)` days; all rows when `days` is 0) up to the next day start
    /// (rslib/src/stats/graphs/mod.rs:43-57, retention.rs:16-45, 63-64). So with a range,
    /// "all time" and the longer periods cover only that window, as in Anki.
    fn true_retention(&self, scope: &Scope, nda: i64, days: u32) -> Result<TrueRetentionTable> {
        let day = revlog_day_sql(nda);
        let sql = format!(
            "SELECT {day}, COALESCE(r.lastIvl, 0) >= {MATURE_DAYS}, TOTAL(r.ease > 1), \
               TOTAL(r.ease = 1) \
             FROM revlog r WHERE {TRUE_RETENTION_ROWS} AND r.id >= ?2 AND r.id < ?3 AND {} \
             GROUP BY 1, 2",
            scope.revlog_filter()
        );
        let start_ms = if days == 0 {
            0
        } else {
            (nda - (i64::from(days) + 1) * DAY_SECS) * 1000
        };
        let end_ms = nda * 1000;
        let mut table = TrueRetentionTable::default();
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![scope.param(), start_ms, end_ms])?;
        while let Some(row) = rows.next()? {
            let d: i64 = row.get(0)?;
            let mature: bool = row.get(1)?;
            let passed = to_u32(row.get::<_, f64>(2)? as i64);
            let failed = to_u32(row.get::<_, f64>(3)? as i64);
            let add = |period: &mut TrueRetentionRow| {
                let cell: &mut RetentionCell = if mature {
                    &mut period.mature
                } else {
                    &mut period.young
                };
                cell.passed = cell.passed.saturating_add(passed);
                cell.failed = cell.failed.saturating_add(failed);
            };
            if d == 0 {
                add(&mut table.today);
            }
            if d == -1 {
                add(&mut table.yesterday);
            }
            if d > -7 {
                add(&mut table.week);
            }
            if d > -30 {
                add(&mut table.month);
            }
            if d > -365 {
                add(&mut table.year);
            }
            add(&mut table.all_time);
        }
        Ok(table)
    }

    fn card_counts(&self, scope: &Scope) -> Result<CardCounts> {
        let sql = format!(
            "SELECT CASE WHEN c.queue = -1 THEN 's' WHEN c.queue IN (-2, -3) THEN 'b' \
                    WHEN c.type = 0 THEN 'n' WHEN c.type = 1 THEN 'l' WHEN c.type = 3 THEN 'r' \
                    WHEN c.ivl >= {MATURE_DAYS} THEN 'm' ELSE 'y' END, COUNT(*) \
             FROM cards c WHERE {} GROUP BY 1",
            scope.card_filter()
        );
        let mut out = CardCounts::default();
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![scope.param()])?;
        while let Some(row) = rows.next()? {
            let kind: String = row.get(0)?;
            let count = to_u32(row.get(1)?);
            match kind.as_str() {
                "s" => out.suspended = count,
                "b" => out.buried = count,
                "n" => out.new = count,
                "l" => out.learn = count,
                "r" => out.relearn = count,
                "m" => out.mature = count,
                _ => out.young = count,
            }
        }
        Ok(out)
    }

    /// Histogram of `value_sql` (rounded) over review cards (`type = 2`); NULLs are skipped.
    fn card_histogram(&self, scope: &Scope, value_sql: &str) -> Result<Vec<HistogramBucket>> {
        let sql = format!(
            "SELECT ROUND({value_sql}) AS v, COUNT(*) FROM cards c \
             WHERE c.type = 2 AND {} AND v IS NOT NULL GROUP BY 1",
            scope.card_filter()
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let rows = stmt
            .query_map(rusqlite::params![scope.param()], |row| {
                Ok((row.get::<_, f64>(0)? as f32, to_u32(row.get(1)?)))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(buckets(rows))
    }

    /// Retrievability (percent) of review cards with an FSRS state.
    fn retrievability_histogram(
        &self,
        scope: &Scope,
        timing: &SchedTimingToday,
    ) -> Result<Vec<HistogramBucket>> {
        let sql = format!(
            "SELECT c.data, CASE WHEN c.odid != 0 AND c.odue != 0 THEN c.odue ELSE c.due END, \
               c.ivl FROM cards c WHERE c.type = 2 AND {}",
            scope.card_filter()
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![scope.param()])?;
        let mut values = Vec::new();
        while let Some(row) = rows.next()? {
            let data = CardData::from_json(&row.get::<_, String>(0)?);
            let due: i32 = row.get(1)?;
            let ivl = to_u32(row.get(2)?);
            if let Some(r) = card_retrievability(&data, due, ivl, timing) {
                values.push(((r * 100.0).round(), 1));
            }
        }
        Ok(buckets(values))
    }

    fn future_due(
        &self,
        scope: &Scope,
        timing: &SchedTimingToday,
        days: u32,
    ) -> Result<Vec<DayCount>> {
        let nda = timing.next_day_at.0;
        let today = i64::from(timing.days_elapsed);
        let sql = format!(
            "SELECT CASE WHEN c.queue IN (1, 4) \
                      THEN (c.due - {nda} + {shift}) / {DAY_SECS} - {big} + 1 \
                      ELSE (CASE WHEN c.odid != 0 AND c.odue != 0 THEN c.odue ELSE c.due END) \
                           - {today} END AS day, COUNT(*) \
             FROM cards c WHERE c.queue IN (1, 2, 3, 4) AND {} GROUP BY 1 ORDER BY 1",
            scope.card_filter(),
            shift = DAY_SHIFT * DAY_SECS,
            big = DAY_SHIFT
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let rows = stmt
            .query_map(rusqlite::params![scope.param()], |row| {
                Ok(DayCount {
                    day: i32::try_from(row.get::<_, i64>(0)?).unwrap_or(i32::MAX),
                    count: to_u32(row.get(1)?),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows
            .into_iter()
            .filter(|d| days == 0 || i64::from(d.day) < i64::from(days))
            .collect())
    }

    fn added(&self, scope: &Scope, nda: i64, days: u32) -> Result<Vec<DayCount>> {
        let sql = format!(
            "SELECT (c.id / 1000 - {nda} + {shift}) / {DAY_SECS} - {big} + 1, COUNT(*) \
             FROM cards c WHERE {} GROUP BY 1 ORDER BY 1",
            scope.card_filter(),
            shift = DAY_SHIFT * DAY_SECS,
            big = DAY_SHIFT
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let rows = stmt
            .query_map(rusqlite::params![scope.param()], |row| {
                Ok(DayCount {
                    day: i32::try_from(row.get::<_, i64>(0)?).unwrap_or(i32::MIN),
                    count: to_u32(row.get(1)?),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows
            .into_iter()
            .filter(|d| days == 0 || i64::from(d.day) > -i64::from(days))
            .collect())
    }
}

/// A numeric FSRS value from `cards.data` (`v` in `expr` stands for it); NULL when absent.
fn fsrs_value_sql(key: &str, expr: &str) -> String {
    let value = format!("(CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.{key}') END)");
    format!(
        "(CASE WHEN {value} IS NULL THEN NULL ELSE {} END)",
        expr.replace('v', &value)
    )
}
