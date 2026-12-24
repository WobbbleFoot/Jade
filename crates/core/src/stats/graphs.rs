//! `graphs()` (ANALYSIS §22): every Statistics-screen series, restricted to the cards matching the
//! search. One pass over `cards` and one over `revlog` fill all of them (PERF-STATS): a query per
//! series read the same rows up to five times.
//!
//! Conventions (Anki's stats screen):
//! - A revlog row's study day is relative to today (0 = today, −1 = yesterday), using the
//!   rollover through `next_day_at`: `day = floor((secs − next_day_at) / 86400) + 1`
//!   (True Retention, Insights). The Reviews series uses Anki's own day,
//!   `(secs − next_day_at) / 86400` truncated toward zero (`review_days`).
//! - Today, Reviews and Hours count every row of kind learn / review / relearn / filtered,
//!   whatever its button (Anki filters on the kind only); Answer Buttons also need `ease` 1–4.
//!   Manual and rescheduled rows are left out.
//! - Young/mature reviews split on the interval *before* the answer (`lastIvl` < 21 days; a
//!   NULL `lastIvl` from a damaged file reads as 0, young).
//! - `days` limits the revlog-based series and the future-due / added ranges (0 = all time);
//!   Today uses its own fixed period.
//! - Revlog parity (ANALYSIS §22 "RULE (Stats graphs, revlog)"): Today's mature split counts
//!   every answer kind; Hours skip filtered rows; Answer Buttons put filtered rows in Learning;
//!   True Retention reads the revlog from a day before the range (`next_day_at − (days + 1)`
//!   days, all of it when `days` is 0) up to the next day start.
//! - Card parity (ANALYSIS §22 "RULE (Stats graphs, cards)"): Intervals and Ease count review
//!   and relearning cards (Ease only those without a memory state); Difficulty, Stability and
//!   Retrievability count every card with a memory state; Future Due follows Anki's
//!   future_due.rs.

use std::collections::BTreeMap;

use rusqlite::types::Value;

use super::{
    ButtonCounts, CardCounts, DayCount, GraphsData, HistogramBucket, HourStat, ReviewDay,
    TodayStats, TrueRetentionRow, TrueRetentionTable,
};
use crate::cards::CardData;
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::scheduler::fsrs::retrievability::data_retrievability;
use crate::scheduler::timing::SchedTimingToday;
use crate::search::SearchOrder;
use crate::search::sqlfuncs::read_memory_data;

pub(crate) const DAY_SECS: i64 = 86_400;
/// A due above this is a timestamp, not a day number (Anki scheduler/timing.rs:182-184).
const DUE_IS_TIMESTAMP: i64 = 1_000_000_000;
/// Shifts timestamps positive before integer division, so SQLite's truncation is a floor.
pub(crate) const DAY_SHIFT: i64 = 1_000_000;
/// Mature = interval ≥ 21 days.
pub(crate) const MATURE_DAYS: i64 = 21;
/// Answer rows (not manual / rescheduled).
pub(crate) const ANSWERS: &str = "r.type IN (0, 1, 2, 3) AND r.ease BETWEEN 1 AND 4";
/// Rows Anki's Today, Reviews and Hours graphs count: the kind alone, any button
/// (rslib/src/stats/graphs/today.rs:17-22, reviews.rs:13-17, hours.rs:33-40).
const ANSWER_KINDS: &str = "r.type IN (0, 1, 2, 3)";
/// Rows that count toward true retention, as in Anki (rslib/src/stats/graphs/retention.rs:55-61,
/// rslib/src/revlog/mod.rs:115-131): a rated answer that is not cramming (filtered row with
/// factor 0) on a card whose previous interval was at least a day (a review row, or `lastIvl`
/// ≥ 1 day, or ≤ −86400 seconds). So learn and relearn rows with a day-long previous interval
/// count, and so does a non-cram filtered review. Built on `ANSWERS` rather than Anki's
/// `ease > 0` (the FSRS-MALFORMED-ROWS precedent): the two differ only on malformed rows
/// (manual/rescheduled rows with a button, or ease above 4). [`Answer::is_true_retention`] is the
/// same rule in Rust.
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
#[cfg(test)]
pub(crate) fn revlog_day_sql(next_day_at: i64) -> String {
    format!(
        "((r.id / 1000 - {next_day_at} + {shift}) / {DAY_SECS} - {days} + 1)",
        shift = DAY_SHIFT * DAY_SECS,
        days = DAY_SHIFT
    )
}

/// Counts per value, ascending. A value is keyed by its whole number (stability rounds, the rest
/// are whole already).
#[derive(Default)]
struct Histogram(BTreeMap<i64, u32>);

impl Histogram {
    fn add(&mut self, value: f32) {
        *self.0.entry(value.round() as i64).or_default() += 1;
    }

    fn buckets(self) -> Vec<HistogramBucket> {
        self.0
            .into_iter()
            .map(|(start, count)| HistogramBucket {
                start: start as f32,
                count,
            })
            .collect()
    }
}

/// The cards the graphs cover: ids ascending, or `None` for the whole collection.
struct Scope(Option<Vec<i64>>);

impl Scope {
    /// How a pass over a table keeps to these cards: the text for `?1`, which makes SQLite look
    /// the ids up in `<column> IN (…)`, or `NULL` and the ids to check each row against. A lookup
    /// costs about five times as much per row as reading the whole table in order (PERF-CORE), so
    /// `dense` (a fifth of the rows or more) reads it all.
    fn filter(&self, dense: bool) -> Result<(Value, Option<&[i64]>)> {
        Ok(match &self.0 {
            None => (Value::Null, None),
            Some(ids) if dense => (Value::Null, Some(ids)),
            Some(ids) => {
                let json = serde_json::to_string(ids)
                    .map_err(|err| AppError::internal(err.to_string()))?;
                (Value::Text(json), None)
            }
        })
    }
}

/// The SQL side of [`Scope::filter`].
fn scope_sql(column: &str, param: &Value) -> String {
    match param {
        Value::Null => "?1 IS NULL".to_string(),
        _ => format!("{column} IN (SELECT value FROM json_each(?1))"),
    }
}

/// What the pass over `cards` gives.
#[derive(Default)]
struct CardGraphs {
    counts: CardCounts,
    intervals: Histogram,
    eases: Histogram,
    difficulty: Histogram,
    stability: Histogram,
    retrievability: Histogram,
    future_due: Vec<DayCount>,
    added: Vec<DayCount>,
    /// The cards' answers by their own count: about how many revlog rows they have.
    reps: i64,
}

/// What the pass over `revlog` gives.
#[derive(Default)]
struct RevlogGraphs {
    today: TodayStats,
    reviews: Vec<ReviewDay>,
    hours: Vec<HourStat>,
    buttons: ButtonCounts,
    true_retention: TrueRetentionTable,
}

/// One revlog row of an answer kind (0 learn, 1 review, 2 relearn, 3 filtered).
struct Answer {
    kind: i64,
    ease: i64,
    last_ivl: i64,
    factor: i64,
}

impl Answer {
    fn is_right(&self) -> bool {
        self.ease > 1
    }

    fn is_mature(&self) -> bool {
        self.last_ivl >= MATURE_DAYS
    }

    /// [`TRUE_RETENTION_ROWS`].
    fn is_true_retention(&self) -> bool {
        (1..=4).contains(&self.ease)
            && !(self.kind == 3 && self.factor == 0)
            && (self.kind == 1 || self.last_ivl >= 1 || self.last_ivl <= -DAY_SECS)
    }
}

/// An integer column. A damaged file can hold anything else: a `NULL` reads as 0, so one bad
/// row doesn't fail the screen.
fn int(row: &rusqlite::Row<'_>, column: usize) -> rusqlite::Result<i64> {
    use rusqlite::types::ValueRef;
    Ok(match row.get_ref(column)? {
        ValueRef::Integer(value) => value,
        ValueRef::Real(value) => value as i64,
        _ => 0,
    })
}

fn bump(count: &mut u32) {
    *count = count.saturating_add(1);
}

impl Collection {
    pub(crate) fn graphs_inner(&mut self, search: &str, days: u32) -> Result<GraphsData> {
        let scope = if search.trim().is_empty() {
            Scope(None)
        } else {
            let mut ids: Vec<i64> = self
                .search_cards(search, SearchOrder::None)?
                .into_iter()
                .map(|id| id.0)
                .collect();
            ids.sort_unstable();
            Scope(Some(ids))
        };
        let timing = self.timing_today()?;
        let prefs = self.get_preferences()?;
        let fsrs = prefs.fsrs;
        let cards = self.card_graphs(&scope, &timing, days, fsrs)?;
        let revlog = self.revlog_graphs(
            &scope,
            timing.next_day_at.0,
            days,
            prefs.rollover,
            cards.reps,
        )?;
        Ok(GraphsData {
            today: revlog.today,
            future_due_has_backlog: cards.future_due.iter().any(|d| d.day < 0),
            future_due: cards.future_due,
            reviews: revlog.reviews,
            card_counts: cards.counts,
            intervals: cards.intervals.buckets(),
            eases: cards.eases.buckets(),
            difficulty: cards.difficulty.buckets(),
            stability: cards.stability.buckets(),
            retrievability: cards.retrievability.buckets(),
            hours: revlog.hours,
            buttons: revlog.buttons,
            added: cards.added,
            true_retention: revlog.true_retention,
            fsrs,
            rollover_hour: prefs.rollover,
            today_date: self.study_day_date(&timing),
        })
    }

    /// The series of the answers: Today, Reviews, Hours, Answer Buttons and True Retention.
    /// `reps` is about how many revlog rows the scope's cards have.
    ///
    /// - Reviews, as Anki: the day is `(secs − next_day_at) / 86400` truncated toward zero
    ///   (rslib/src/stats/graphs/reviews.rs:18); a range loads the revlog from
    ///   `next_day_at − (days + 1)` days (L4) and keeps the days from the graph's first day on
    ///   (`reviews_first_day`).
    /// - Hours: hours since the start of the study day, then shifted to the local clock hour. Anki
    ///   takes the local clock hour at today's UTC offset (hours.rs:42); the two agree because the
    ///   study day starts at the rollover hour, local time, also at half-hour offsets (ANALYSIS
    ///   §22, Hours note). Filtered rows are skipped, as in Anki (hours.rs:32-40).
    /// - Answer Buttons: learn, relearn and filtered rows are Learning, as in Anki
    ///   (rslib/src/stats/graphs/buttons.rs:72-76).
    /// - True Retention over the revlog Anki loads for the graphs: from a day before the range
    ///   (`next_day_at − (days + 1)` days; all rows when `days` is 0) up to the next day start
    ///   (rslib/src/stats/graphs/mod.rs:43-57, retention.rs:16-45, 63-64). So with a range, "all
    ///   time" and the longer periods cover only that window, as in Anki.
    fn revlog_graphs(
        &self,
        scope: &Scope,
        nda: i64,
        days: u32,
        rollover: u8,
        reps: i64,
    ) -> Result<RevlogGraphs> {
        let db = self.storage.db();
        let days_before = |days: i64| (nda - days * DAY_SECS) * 1000;
        // Rows from these ids on (0 = all time): the whole pass, then Hours and Answer Buttons.
        let (loaded_ms, since_ms, first_day) = if days == 0 {
            (0, 0, i64::MIN)
        } else {
            (
                days_before(i64::from(days) + 1),
                days_before(i64::from(days)),
                reviews_first_day(days),
            )
        };
        let (today_ms, end_ms) = (days_before(1), days_before(0));

        let mut today = TodayStats::default();
        let mut today_millis: i64 = 0;
        // Per day: rows and milliseconds by kind, reviews split into young (1) and mature (4).
        let mut by_day: BTreeMap<i64, [(u32, i64); 5]> = BTreeMap::new();
        let mut hours: Vec<HourStat> = (0..24u8)
            .map(|hour| HourStat {
                hour,
                ..HourStat::default()
            })
            .collect();
        let mut buttons = ButtonCounts::default();
        let mut retention = TrueRetentionTable::default();

        let dense = match &scope.0 {
            None => true,
            Some(_) => {
                let log: i64 = db.query_row("SELECT COUNT(*) FROM revlog", [], |row| row.get(0))?;
                reps.saturating_mul(5) >= log
            }
        };
        let (param, only) = scope.filter(dense)?;
        let sql = format!(
            "SELECT r.cid, r.id, r.type, r.ease, r.lastIvl, r.time, r.factor FROM revlog r \
             WHERE {ANSWER_KINDS} AND r.id >= ?2 AND {}",
            scope_sql("r.cid", &param)
        );
        let mut stmt = db.prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![param, loaded_ms])?;
        while let Some(row) = rows.next()? {
            if let Some(ids) = only
                && ids.binary_search(&int(row, 0)?).is_err()
            {
                continue;
            }
            let id = int(row, 1)?;
            let answer = Answer {
                kind: int(row, 2)?,
                ease: int(row, 3)?,
                last_ivl: int(row, 4)?,
                factor: int(row, 6)?,
            };
            let millis = int(row, 5)?;
            let (right, mature) = (answer.is_right(), answer.is_mature());
            let secs = id / 1000 - nda;

            if id >= today_ms {
                bump(&mut today.answer_count);
                today_millis = today_millis.saturating_add(millis);
                if right {
                    bump(&mut today.correct_count);
                }
                if mature {
                    bump(&mut today.mature_count);
                    if right {
                        bump(&mut today.mature_correct);
                    }
                }
                bump(match answer.kind {
                    0 => &mut today.learn_count,
                    1 => &mut today.review_count,
                    2 => &mut today.relearn_count,
                    _ => &mut today.early_review_count,
                });
            }

            let day = secs / DAY_SECS;
            if day >= first_day {
                let slot = match (answer.kind, mature) {
                    (0, _) => 0,
                    (2, _) => 2,
                    (3, _) => 3,
                    (_, false) => 1,
                    (_, true) => 4,
                };
                let (count, ms) = &mut by_day.entry(day).or_default()[slot];
                bump(count);
                *ms = ms.saturating_add(millis);
            }

            if id >= since_ms {
                if answer.kind != 3 {
                    let since_rollover = (secs + DAY_SHIFT * DAY_SECS) % DAY_SECS / 3600;
                    let local = (since_rollover + i64::from(rollover)).rem_euclid(24);
                    if let Some(slot) = usize::try_from(local).ok().and_then(|h| hours.get_mut(h)) {
                        bump(&mut slot.total);
                        if right {
                            bump(&mut slot.correct);
                        }
                    }
                }
                let group = match (answer.kind, mature) {
                    (1, true) => &mut buttons.mature,
                    (1, false) => &mut buttons.young,
                    _ => &mut buttons.learning,
                };
                if let Some(slot) = usize::try_from(answer.ease - 1)
                    .ok()
                    .and_then(|button| group.get_mut(button))
                {
                    bump(slot);
                }
            }

            if id < end_ms && answer.is_true_retention() {
                let day = (secs + DAY_SHIFT * DAY_SECS) / DAY_SECS - DAY_SHIFT + 1;
                let periods: [(bool, &mut TrueRetentionRow); 6] = [
                    (day == 0, &mut retention.today),
                    (day == -1, &mut retention.yesterday),
                    (day > -7, &mut retention.week),
                    (day > -30, &mut retention.month),
                    (day > -365, &mut retention.year),
                    (true, &mut retention.all_time),
                ];
                for (_, period) in periods.into_iter().filter(|(covers, _)| *covers) {
                    let cell = if mature {
                        &mut period.mature
                    } else {
                        &mut period.young
                    };
                    bump(if right {
                        &mut cell.passed
                    } else {
                        &mut cell.failed
                    });
                }
            }
        }

        today.answer_millis = to_u32(today_millis);
        let reviews = by_day
            .into_iter()
            .map(
                |(day, [learn, young, relearn, filtered, mature])| ReviewDay {
                    day: i32::try_from(day).unwrap_or(i32::MIN),
                    learn: learn.0,
                    relearn: relearn.0,
                    young: young.0,
                    mature: mature.0,
                    filtered: filtered.0,
                    learn_millis: to_u32(learn.1),
                    relearn_millis: to_u32(relearn.1),
                    young_millis: to_u32(young.1),
                    mature_millis: to_u32(mature.1),
                    filtered_millis: to_u32(filtered.1),
                },
            )
            .collect();
        Ok(RevlogGraphs {
            today,
            reviews,
            hours,
            buttons,
            true_retention: retention,
        })
    }

    /// The series of the cards: Card Counts, Intervals, Ease, the FSRS histograms, Future Due and
    /// Added.
    ///
    /// - Intervals count review and relearning cards (rslib/src/stats/graphs/intervals.rs:12-18).
    /// - Ease (SM-2): review and relearning cards without a memory state, by `factor / 10`
    ///   (rslib/src/stats/graphs/eases.rs:16-30). The memory-state check is the FSRS graphs' own,
    ///   so a card is in exactly one of them.
    /// - Difficulty, stability and retrievability: every card with a memory state, whatever its
    ///   type, as Anki (eases.rs:16-22, intervals.rs:23-34, retrievability.rs:25-46): percents
    ///   floor into 1-wide bins, stability rounds.
    /// - Future Due as Anki (rslib/src/stats/graphs/future_due.rs:18-41): new and suspended cards
    ///   are skipped; the due is the home due of a filtered card (Jade also needs `odue != 0`,
    ///   ANALYSIS §22 C4); a timestamp due becomes `(due − next_day_at) / 86400` truncated, a day
    ///   number `due − today`; a buried card is dropped only when due today or earlier.
    /// - Added: Anki's day is `ceil((card secs − next_day_start) / 86400)`
    ///   (rslib/src/stats/graphs/added.rs:9-20): a card on a day start belongs to the day before.
    ///   Integer division truncates, so the difference is shifted positive and `DAY_SECS − 1`
    ///   added before dividing (STATS-ADDED-DAY-BOUNDARY).
    fn card_graphs(
        &self,
        scope: &Scope,
        timing: &SchedTimingToday,
        days: u32,
        fsrs: bool,
    ) -> Result<CardGraphs> {
        let db = self.storage.db();
        let nda = timing.next_day_at.0;
        let today = i64::from(timing.days_elapsed);
        let dense = match &scope.0 {
            None => true,
            Some(ids) => {
                let cards: i64 =
                    db.query_row("SELECT COUNT(*) FROM cards", [], |row| row.get(0))?;
                i64::try_from(ids.len())
                    .unwrap_or(i64::MAX)
                    .saturating_mul(5)
                    >= cards
            }
        };
        let (param, only) = scope.filter(dense)?;
        let sql = format!(
            "SELECT c.id, c.type, c.queue, c.due, c.ivl, c.factor, c.reps, c.odue, c.odid, c.data \
             FROM cards c WHERE {}",
            scope_sql("c.id", &param)
        );
        let mut out = CardGraphs::default();
        let mut intervals: BTreeMap<i64, u32> = BTreeMap::new();
        let mut future_due: BTreeMap<i64, u32> = BTreeMap::new();
        let mut added: BTreeMap<i64, u32> = BTreeMap::new();
        let mut stmt = db.prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![param])?;
        while let Some(row) = rows.next()? {
            let id = int(row, 0)?;
            if only.is_some_and(|ids| ids.binary_search(&id).is_err()) {
                continue;
            }
            let (ctype, queue, ivl) = (int(row, 1)?, int(row, 2)?, int(row, 4)?);
            let (odue, odid) = (int(row, 7)?, int(row, 8)?);
            let due = if odid != 0 && odue != 0 {
                odue
            } else {
                int(row, 3)?
            };
            out.reps = out.reps.saturating_add(int(row, 6)?);

            bump(match (queue, ctype) {
                (-1, _) => &mut out.counts.suspended,
                (-2 | -3, _) => &mut out.counts.buried,
                (_, 0) => &mut out.counts.new,
                (_, 1) => &mut out.counts.learn,
                (_, 3) => &mut out.counts.relearn,
                _ if ivl >= MATURE_DAYS => &mut out.counts.mature,
                _ => &mut out.counts.young,
            });

            let review_or_relearn = matches!(ctype, 2 | 3);
            if review_or_relearn {
                bump(intervals.entry(ivl).or_default());
            }
            if fsrs || review_or_relearn {
                let data = card_data(row.get_ref(9)?);
                match data.memory_state() {
                    Some(state) if fsrs => {
                        let percent = (state.difficulty - 1.0) / 9.0 * 100.0;
                        out.difficulty.add(percent_to_bin(percent, 1) as f32);
                        out.stability.add(state.stability.round().max(0.0));
                        let ivl = i64::from(to_u32(ivl));
                        if let Some(value) = data_retrievability(
                            &data,
                            due,
                            ivl,
                            today,
                            timing.next_day_at,
                            timing.now,
                        ) {
                            out.retrievability
                                .add(percent_to_bin(value * 100.0, 1) as f32);
                        }
                    }
                    None if !fsrs => out.eases.add((int(row, 5)? / 10) as f32),
                    _ => {}
                }
            }

            if ctype != 0 && queue != -1 {
                let day = if due > DUE_IS_TIMESTAMP {
                    (due - nda) / DAY_SECS
                } else {
                    due.saturating_sub(today)
                };
                if !(day <= 0 && matches!(queue, -2 | -3)) {
                    bump(future_due.entry(day).or_default());
                }
            }

            let day =
                (id / 1000 - nda + DAY_SHIFT * DAY_SECS + DAY_SECS - 1) / DAY_SECS - DAY_SHIFT;
            bump(added.entry(day).or_default());
        }

        for (ivl, count) in intervals {
            // Through `f32`, the type of a bucket's start.
            *out.intervals.0.entry(ivl as f32 as i64).or_default() += count;
        }
        let day_counts = |counts: BTreeMap<i64, u32>, out_of_range: i32| {
            counts.into_iter().map(move |(day, count)| DayCount {
                day: i32::try_from(day).unwrap_or(out_of_range),
                count,
            })
        };
        out.future_due = day_counts(future_due, i32::MAX)
            .filter(|d| days == 0 || i64::from(d.day) < i64::from(days))
            .collect();
        out.added = day_counts(added, i32::MIN)
            .filter(|d| days == 0 || i64::from(d.day) >= added_first_day(days))
            .collect();
        Ok(out)
    }
}

/// The memory state in `cards.data` as Anki reads it (storage/card/data.rs:115-123): text is
/// parsed, anything else (a blob, NULL, a number) is no data.
fn card_data(value: rusqlite::types::ValueRef<'_>) -> CardData {
    match value {
        rusqlite::types::ValueRef::Text(text) => read_memory_data(&String::from_utf8_lossy(text)),
        _ => CardData::default(),
    }
}

/// The first day Anki's Reviews graph shows for a range (ts/routes/graphs/reviews.ts:97-110):
/// month −30, three months −89, year −364; another range starts at `−days`.
fn reviews_first_day(days: u32) -> i64 {
    match days {
        90 => -89,
        365 => -364,
        d => -i64::from(d),
    }
}

/// The first day Anki's Added graph shows for a range (ts/routes/graphs/added.ts:49-65, `xMin`):
/// month −31, three months −90, year −365; another range starts at `−days`. The graph bins
/// over `[xMin, 1]` (:66-75), so a card added on `xMin` shows; rslib sends every card's day
/// (rslib/src/stats/graphs/added.rs:9-20), and the range is applied here.
fn added_first_day(days: u32) -> i64 {
    match days {
        30 => -31,
        90 => -90,
        365 => -365,
        d => -i64::from(d),
    }
}

/// Anki's bin of a percent: floor to a multiple of `bin_size`, with 100 in the top bin
/// (rslib/src/stats/graphs/eases.rs:88-95).
pub(super) fn percent_to_bin(x: f32, bin_size: u32) -> u32 {
    if x == 100.0 {
        100 - bin_size
    } else {
        ((x / bin_size as f32).floor() * bin_size as f32) as u32
    }
}
