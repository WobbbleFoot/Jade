//! Insights engine (P18.01): one grouped pass per metric over *home* decks, then sums up the
//! deck tree in Rust (`prompts/phase-18-insights.md` §2, §5, §6).
//!
//! - The home deck of a card is `COALESCE(NULLIF(odid, 0), did)`; filtered decks never appear.
//! - Only counted answers (`ANSWERS`) are used; `revlog.time` is summed as stored (D10).
//! - Retention counts the rows Anki's true retention counts (`TRUE_RETENTION_ROWS`).
//! - Roll-ups add counts and sums, so a parent equals the direct union of its subtree.
//! - All "now" values come from `timing_today()` (the injected clock).

use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap};

use rusqlite::types::Value;

use super::graphs::{ANSWERS, DAY_SECS, MATURE_DAYS, TRUE_RETENTION_ROWS, to_u32};
use super::insights::{
    DailySeries, DeckInsights, InsightsNode, InsightsPeriod, InsightsTree, MasteryMethod,
    RetentionKpi,
};
use crate::cards::{Card, CardData};
use crate::collection::Collection;
use crate::decks::{DeckKind, DeckTreeNode};
use crate::error::{AppError, Result};
use crate::ids::DeckId;
use crate::scheduler::queue::counts::SecsPerCard;
use crate::scheduler::timing::SchedTimingToday;

/// Study days -59..=0 (two month windows).
const WINDOW: usize = 60;
const HOME_DECK: &str = "COALESCE(NULLIF(c.odid, 0), c.did)";
/// Forecast slots: study days 1..=7 individually, then one slot for days 8..=30.
/// What the Deck screen needs beyond the per-day aggregates, gathered in the same revlog pass
/// (so a deck's insights read its own cards' revlog rows once): every study day with a counted
/// answer, and the `time` of the answers since `since_ms` (for the median).
struct PassExtras {
    since_ms: i64,
    days: BTreeSet<i64>,
    times: Vec<i64>,
}

impl PassExtras {
    fn new(since_ms: i64) -> Self {
        Self {
            since_ms,
            days: BTreeSet::new(),
            times: Vec::new(),
        }
    }

    /// Median `time` in seconds: the middle value, or the mean of the two middle ones
    /// (`(a + b) / 2` in f64, then ms to s), as the SQL OFFSET reads did.
    fn median_secs(&mut self) -> Option<f32> {
        let n = self.times.len();
        if n == 0 {
            return None;
        }
        self.times.sort_unstable();
        let at = |i: usize| self.times.get(i).copied().unwrap_or(0) as f64;
        let ms = if n % 2 == 1 {
            at(n / 2)
        } else {
            (at(n / 2 - 1) + at(n / 2)) / 2.0
        };
        Some(f32_of(ms / 1000.0))
    }

    fn streaks(&self) -> (u32, u32) {
        let days: Vec<i64> = self.days.iter().copied().collect();
        streaks(&days)
    }
}

const FORECAST_SLOTS: usize = 8;

#[derive(Debug, Clone, Copy, Default)]
struct DayAgg {
    answers: u32,
    time_ms: u64,
    reviews: u32,
    passes: u32,
}

impl DayAgg {
    fn add(&mut self, other: &Self) {
        self.answers = self.answers.saturating_add(other.answers);
        self.time_ms = self.time_ms.saturating_add(other.time_ms);
        self.reviews = self.reviews.saturating_add(other.reviews);
        self.passes = self.passes.saturating_add(other.passes);
    }
}

/// Raw sums for one deck (own home cards) or a whole subtree.
#[derive(Debug, Clone)]
pub(crate) struct Agg {
    cards: u32,
    learned: u32,
    mature: u32,
    due_learn: u32,
    due_review: u32,
    overdue: u32,
    forecast: [u32; FORECAST_SLOTS],
    target_sum: f64,
    target_n: u32,
    target_min: f32,
    target_max: f32,
    retr_sum: f64,
    retr_n: u32,
    time_total_ms: u64,
    days: Vec<DayAgg>,
}

impl Default for Agg {
    fn default() -> Self {
        Self {
            cards: 0,
            learned: 0,
            mature: 0,
            due_learn: 0,
            due_review: 0,
            overdue: 0,
            forecast: [0; FORECAST_SLOTS],
            target_sum: 0.0,
            target_n: 0,
            target_min: f32::MAX,
            target_max: f32::MIN,
            retr_sum: 0.0,
            retr_n: 0,
            time_total_ms: 0,
            days: vec![DayAgg::default(); WINDOW],
        }
    }
}

impl Agg {
    fn add(&mut self, other: &Self) {
        self.cards = self.cards.saturating_add(other.cards);
        self.learned = self.learned.saturating_add(other.learned);
        self.mature = self.mature.saturating_add(other.mature);
        self.due_learn = self.due_learn.saturating_add(other.due_learn);
        self.due_review = self.due_review.saturating_add(other.due_review);
        self.overdue = self.overdue.saturating_add(other.overdue);
        for (a, b) in self.forecast.iter_mut().zip(other.forecast) {
            *a = a.saturating_add(b);
        }
        self.target_sum += other.target_sum;
        self.target_n = self.target_n.saturating_add(other.target_n);
        self.target_min = self.target_min.min(other.target_min);
        self.target_max = self.target_max.max(other.target_max);
        self.retr_sum += other.retr_sum;
        self.retr_n = self.retr_n.saturating_add(other.retr_n);
        self.time_total_ms = self.time_total_ms.saturating_add(other.time_total_ms);
        for (a, b) in self.days.iter_mut().zip(&other.days) {
            a.add(b);
        }
    }

    /// Sum over slots `from..to` of `days`.
    fn window(&self, from: usize, to: usize) -> DayAgg {
        let mut out = DayAgg::default();
        for day in self.days.get(from..to).unwrap_or(&[]) {
            out.add(day);
        }
        out
    }

    fn active_days(&self, from: usize, to: usize) -> u32 {
        let n = self
            .days
            .get(from..to)
            .unwrap_or(&[])
            .iter()
            .filter(|d| d.answers > 0)
            .count();
        u32::try_from(n).unwrap_or(u32::MAX)
    }
}

/// Identity of one cached aggregate set.
#[derive(Debug, Clone, PartialEq, Eq)]
struct CacheKey {
    modified: i64,
    max_revlog: i64,
    revlog_rows: i64,
    card_rows: i64,
    max_card_mod: i64,
    /// Per-deck desired retention (deck and preset edits do not touch the revlog).
    targets: Vec<(i64, u32)>,
    days_elapsed: u32,
    fsrs: bool,
    hour: i64,
}

/// The last aggregate set computed for the whole collection (one entry: the dashboard).
/// Lives in `CollectionState`, so collections never share it; any revlog change (an answer,
/// undo or redo of one) alters the key's row count / newest id and so misses.
#[derive(Debug, Default)]
pub(crate) struct InsightsCache(RefCell<Option<(CacheKey, HashMap<DeckId, Agg>)>>);

impl InsightsCache {
    fn get(&self, key: &CacheKey) -> Option<HashMap<DeckId, Agg>> {
        match self.0.borrow().as_ref() {
            Some((k, own)) if k == key => Some(own.clone()),
            _ => None,
        }
    }

    #[cfg(test)]
    pub(crate) fn is_filled(&self) -> bool {
        self.0.borrow().is_some()
    }

    fn put(&self, key: CacheKey, own: &HashMap<DeckId, Agg>) {
        *self.0.borrow_mut() = Some((key, own.clone()));
    }
}

/// A deck with its rolled-up sums, in tree order.
struct Rolled {
    deck_id: DeckId,
    name: String,
    full_name: String,
    parent_id: Option<DeckId>,
    depth: u32,
    base_target: f32,
    has_children: bool,
    agg: Agg,
}

fn f32_of(value: f64) -> f32 {
    // Bounded display values; narrowing is the intent.
    value as f32
}

fn ratio(num: u32, den: u32) -> Option<f32> {
    (den > 0).then(|| f32_of(f64::from(num) / f64::from(den)))
}

fn scope_param(scope: Option<&[DeckId]>) -> Result<Value> {
    match scope {
        None => Ok(Value::Null),
        Some(ids) => {
            let raw: Vec<i64> = ids.iter().map(|d| d.0).collect();
            serde_json::to_string(&raw)
                .map(Value::Text)
                .map_err(|err| AppError::internal(err.to_string()))
        }
    }
}

/// `?1` is the scope (NULL = every deck).
fn in_scope() -> String {
    format!("(?1 IS NULL OR {HOME_DECK} IN (SELECT value FROM json_each(?1)))")
}

impl Collection {
    pub(crate) fn insights_tree_inner(&self, period: InsightsPeriod) -> Result<InsightsTree> {
        let timing = self.timing_today()?;
        let fsrs = self.get_preferences()?.fsrs;
        let rolled = self.rolled_decks(&timing, fsrs, None, None)?;
        let secs = self.secs_per_card()?;
        let nodes = rolled
            .iter()
            .filter(|r| !(r.deck_id == DeckId::DEFAULT && r.agg.cards == 0 && !r.has_children))
            .map(|r| node_of(r, period, fsrs, secs))
            .collect();
        Ok(InsightsTree {
            period,
            fsrs_enabled: fsrs,
            mastery_method: if fsrs {
                MasteryMethod::Fsrs
            } else {
                MasteryMethod::Maturity
            },
            nodes,
        })
    }

    pub(crate) fn deck_insights_inner(
        &self,
        deck_id: DeckId,
        period: InsightsPeriod,
        include_streak: bool,
    ) -> Result<DeckInsights> {
        let deck = self
            .get_deck(deck_id)?
            .ok_or_else(|| AppError::not_found(format!("deck {deck_id} not found")))?;
        if deck.is_filtered() {
            return Err(AppError::invalid_input(
                "Insights are not available for filtered decks",
            ));
        }
        let timing = self.timing_today()?;
        let fsrs = self.get_preferences()?.fsrs;
        let subtree: Vec<DeckId> = self
            .deck_and_child_ids(deck_id)?
            .into_iter()
            .filter(|id| {
                self.get_deck(*id)
                    .ok()
                    .flatten()
                    .is_some_and(|d| !d.is_filtered())
            })
            .collect();
        let len = period.days();
        let mut extras = PassExtras::new(
            (timing.next_day_at.0 - i64::try_from(len).unwrap_or(7) * DAY_SECS) * 1000,
        );
        let rolled = self.rolled_decks(&timing, fsrs, Some(&subtree), Some(&mut extras))?;
        let secs = self.secs_per_card()?;
        let me = rolled
            .iter()
            .find(|r| r.deck_id == deck_id)
            .ok_or_else(|| AppError::not_found(format!("deck {deck_id} not found")))?;
        let node = node_of(me, period, fsrs, secs);
        let agg = &me.agg;
        let cur = agg.window(WINDOW - len, WINDOW);
        let active = agg.active_days(WINDOW - len, WINDOW);
        let series = |f: &dyn Fn(&DayAgg) -> Option<f32>| DailySeries {
            first_day: -i32::try_from(len.saturating_sub(1)).unwrap_or(0),
            values: agg
                .days
                .get(WINDOW - len..)
                .unwrap_or(&[])
                .iter()
                .map(|d| if d.answers == 0 { None } else { f(d) })
                .collect(),
        };
        let (streak_days, longest_streak_days) = if include_streak {
            let (s, l) = extras.streaks();
            (Some(s), Some(l))
        } else {
            (None, None)
        };
        Ok(DeckInsights {
            median_secs: extras.median_secs(),
            time_7d_ms: agg.window(WINDOW - 7, WINDOW).time_ms,
            time_30d_ms: agg.window(WINDOW - 30, WINDOW).time_ms,
            reviews_per_active_day: (active > 0)
                .then(|| f32_of(f64::from(cur.answers) / f64::from(active))),
            forecast_30: agg.forecast.iter().fold(0u32, |a, b| a.saturating_add(*b)),
            forecast_next_7: agg.forecast.iter().take(7).copied().collect(),
            streak_days,
            longest_streak_days,
            retention_daily: series(&|d| ratio(d.passes, d.reviews)),
            reviews_daily: series(&|d| Some(f32_of(f64::from(d.answers)))),
            time_daily_ms: series(&|d| Some(f32_of(d.time_ms as f64))),
            avg_secs_daily: series(&|d| {
                Some(f32_of(d.time_ms as f64 / f64::from(d.answers) / 1000.0))
            }),
            node,
        })
    }

    /// Every normal deck in tree order with its subtree's summed aggregates. `scope` limits
    /// the cards read (the subtree of one deck); decks outside it come out empty.
    fn rolled_decks(
        &self,
        timing: &SchedTimingToday,
        fsrs: bool,
        scope: Option<&[DeckId]>,
        extras: Option<&mut PassExtras>,
    ) -> Result<Vec<Rolled>> {
        let tree = self.deck_tree()?;
        let mut base = HashMap::new();
        for deck in self.get_all_decks()? {
            if let DeckKind::Normal(normal) = &deck.kind {
                let target = match normal.desired_retention {
                    Some(r) => r,
                    None => self.config_for_deck(deck.id)?.inner.desired_retention,
                };
                base.insert(deck.id, target);
            }
        }
        let key = if scope.is_none() && extras.is_none() {
            self.cache_key(timing, fsrs, &base)?
        } else {
            None
        };
        let cached = key.as_ref().and_then(|k| self.state.insights_cache.get(k));
        let own = match cached {
            Some(own) => own,
            None => {
                let mut own = self.home_aggregates(timing, scope, extras)?;
                self.add_targets(&base, scope, &mut own)?;
                if fsrs {
                    self.add_retrievability(scope, &mut own)?;
                }
                if let Some(key) = key {
                    self.state.insights_cache.put(key, &own);
                }
                own
            }
        };
        let mut out = Vec::new();
        for top in &tree.children {
            roll(top, None, "", &base, &own, &mut out);
        }
        Ok(out)
    }

    /// The aggregate cache key (D16, in the style of A-P05.05): collection file, `col.mod`,
    /// newest revlog id, study day, FSRS flag and the hour (retrievability moves with time).
    /// `None` for in-memory collections, which have no stable identity.
    fn cache_key(
        &self,
        timing: &SchedTimingToday,
        fsrs: bool,
        base: &HashMap<DeckId, f32>,
    ) -> Result<Option<CacheKey>> {
        let mut targets: Vec<(i64, u32)> = base.iter().map(|(d, t)| (d.0, t.to_bits())).collect();
        targets.sort_unstable();
        let (max_revlog, revlog_rows): (i64, i64) = self.storage.db().query_row(
            "SELECT COALESCE(MAX(id), 0), COUNT(*) FROM revlog",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let (card_rows, max_card_mod): (i64, i64) = self.storage.db().query_row(
            "SELECT COUNT(*), COALESCE(MAX(mod), 0) FROM cards",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok(Some(CacheKey {
            revlog_rows,
            card_rows,
            max_card_mod,
            targets,
            modified: self.modified()?.0,
            max_revlog,
            days_elapsed: timing.days_elapsed,
            fsrs,
            hour: timing.now.0.div_euclid(3600),
        }))
    }

    /// Card counts, due buckets, and revlog days per home deck.
    fn home_aggregates(
        &self,
        timing: &SchedTimingToday,
        scope: Option<&[DeckId]>,
        mut extras: Option<&mut PassExtras>,
    ) -> Result<HashMap<DeckId, Agg>> {
        let nda = timing.next_day_at.0;
        let today = i64::from(timing.days_elapsed);
        let param = scope_param(scope)?;
        let scope_sql = in_scope();
        let mut out: HashMap<DeckId, Agg> = HashMap::new();

        let cards_sql = format!(
            "SELECT h, COUNT(*), TOTAL(t != 0), TOTAL(t = 2 AND ivl >= {MATURE_DAYS}), \
               TOTAL(q IN (1, 4) AND d <= 0), \
               TOTAL((q = 2 AND d = 0) OR (q = 3 AND d <= 0)), \
               TOTAL(q = 2 AND d < 0), \
               TOTAL(q IN (1, 2, 3, 4) AND d = 1), TOTAL(q IN (1, 2, 3, 4) AND d = 2), \
               TOTAL(q IN (1, 2, 3, 4) AND d = 3), TOTAL(q IN (1, 2, 3, 4) AND d = 4), \
               TOTAL(q IN (1, 2, 3, 4) AND d = 5), TOTAL(q IN (1, 2, 3, 4) AND d = 6), \
               TOTAL(q IN (1, 2, 3, 4) AND d = 7), \
               TOTAL(q IN (1, 2, 3, 4) AND d BETWEEN 8 AND 30) \
             FROM (SELECT {HOME_DECK} AS h, c.type AS t, c.queue AS q, c.ivl AS ivl, \
                 CASE WHEN c.queue IN (1, 4) \
                      THEN (c.due - {nda} + {shift}) / {DAY_SECS} - {big} + 1 \
                      ELSE (CASE WHEN c.odid != 0 AND c.odue != 0 THEN c.odue ELSE c.due END) \
                           - {today} END AS d \
                 FROM cards c WHERE {scope_sql}) GROUP BY h",
            shift = super::graphs::DAY_SHIFT * DAY_SECS,
            big = super::graphs::DAY_SHIFT
        );
        let mut stmt = self.storage.db().prepare_cached(&cards_sql)?;
        let mut rows = stmt.query(rusqlite::params![param])?;
        while let Some(row) = rows.next()? {
            let agg = out.entry(DeckId(row.get(0)?)).or_default();
            let n =
                |i: usize| -> rusqlite::Result<u32> { Ok(to_u32(row.get::<_, f64>(i)? as i64)) };
            agg.cards = to_u32(row.get(1)?);
            agg.learned = n(2)?;
            agg.mature = n(3)?;
            agg.due_learn = n(4)?;
            agg.due_review = n(5)?;
            agg.overdue = n(6)?;
            for slot in 0..FORECAST_SLOTS {
                if let Some(f) = agg.forecast.get_mut(slot) {
                    *f = n(7 + slot)?;
                }
            }
        }
        drop(rows);

        // Card -> home deck, then one streaming scan of the revlog in primary-key order. A join
        // per revlog row costs random card lookups (seconds at 500k rows); a hash lookup does not.
        let home_sql = format!("SELECT c.id, {HOME_DECK} FROM cards c WHERE {scope_sql}");
        let mut stmt = self.storage.db().prepare_cached(&home_sql)?;
        let mut rows = stmt.query(rusqlite::params![param])?;
        let mut home: HashMap<i64, i64> = HashMap::new();
        while let Some(row) = rows.next()? {
            home.insert(row.get(0)?, row.get(1)?);
        }
        drop(rows);
        let window = i64::try_from(WINDOW).unwrap_or(60);
        let since_ms = (nda - window * DAY_SECS) * 1000;
        // Column 3: whether the row counts toward retention (Anki's true-retention rule).
        // COALESCE: a NULL `lastIvl`/`factor` in a damaged file makes the rule NULL; such a row
        // is not a retention row, and must not fail the whole scan.
        let revlog_sql = revlog_pass_sql(scope.is_some());
        let mut stmt = self.storage.db().prepare_cached(&revlog_sql)?;
        let mut rows = if scope.is_some() {
            stmt.query(rusqlite::params![param])?
        } else {
            stmt.query([])?
        };
        while let Some(row) = rows.next()? {
            let Some(deck) = home.get(&row.get::<_, i64>(0)?) else {
                continue;
            };
            let id: i64 = row.get(1)?;
            let ease: i64 = row.get(2)?;
            let retention_row: bool = row.get(3)?;
            let raw_time: i64 = row.get(4)?;
            let time_ms = u64::try_from(raw_time.max(0)).unwrap_or(0);
            // Study day relative to today: 0 = today (`revlog_day_sql`, in Rust).
            let day = (id / 1000 - nda).div_euclid(DAY_SECS) + 1;
            if let Some(extras) = extras.as_deref_mut() {
                extras.days.insert(day);
                if id >= extras.since_ms {
                    extras.times.push(raw_time);
                }
            }
            let agg = out.entry(DeckId(*deck)).or_default();
            agg.time_total_ms = agg.time_total_ms.saturating_add(time_ms);
            if id < since_ms {
                continue;
            }
            let Ok(slot) = usize::try_from(day + window - 1) else {
                continue;
            };
            if let Some(cell) = agg.days.get_mut(slot) {
                cell.answers = cell.answers.saturating_add(1);
                cell.time_ms = cell.time_ms.saturating_add(time_ms);
                if retention_row {
                    cell.reviews = cell.reviews.saturating_add(1);
                    if ease > 1 {
                        cell.passes = cell.passes.saturating_add(1);
                    }
                }
            }
        }
        Ok(out)
    }

    /// Effective target retention of learned cards (D9): own `dr`, else the deck's value.
    fn add_targets(
        &self,
        base: &HashMap<DeckId, f32>,
        scope: Option<&[DeckId]>,
        own: &mut HashMap<DeckId, Agg>,
    ) -> Result<()> {
        let sql = format!(
            "SELECT h, dr, COUNT(*) FROM (SELECT {HOME_DECK} AS h, \
               CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.dr') END AS dr \
             FROM cards c WHERE c.type != 0 AND {}) GROUP BY h, dr",
            in_scope()
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![scope_param(scope)?])?;
        while let Some(row) = rows.next()? {
            let deck = DeckId(row.get(0)?);
            let own_dr = match row.get::<_, Value>(1)? {
                Value::Real(r) => Some(f32_of(r)),
                Value::Integer(i) => Some(f32_of(i as f64)),
                _ => None,
            };
            let Some(target) = own_dr.or_else(|| base.get(&deck).copied()) else {
                continue;
            };
            let count = to_u32(row.get(2)?);
            let agg = own.entry(deck).or_default();
            agg.target_sum += f64::from(target) * f64::from(count);
            agg.target_n = agg.target_n.saturating_add(count);
            agg.target_min = agg.target_min.min(target);
            agg.target_max = agg.target_max.max(target);
        }
        Ok(())
    }

    /// M3: current retrievability of learned cards with an FSRS memory state, through the
    /// shared `current_retrievability` (not the local copy in `graphs.rs`).
    fn add_retrievability(
        &self,
        scope: Option<&[DeckId]>,
        own: &mut HashMap<DeckId, Agg>,
    ) -> Result<()> {
        let sql = format!(
            "SELECT {HOME_DECK}, c.data, c.due, c.odue, c.odid, c.ivl FROM cards c \
             WHERE c.type != 0 AND json_valid(c.data) \
               AND json_extract(c.data, '$.s') IS NOT NULL \
               AND json_extract(c.data, '$.d') IS NOT NULL AND {}",
            in_scope()
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params![scope_param(scope)?])?;
        while let Some(row) = rows.next()? {
            let card = Card {
                data: CardData::from_json(&row.get::<_, String>(1)?),
                due: row.get(2)?,
                original_due: row.get(3)?,
                original_deck_id: DeckId(row.get(4)?),
                interval: to_u32(row.get(5)?),
                ..Card::default()
            };
            if let Some(r) = self.current_retrievability(&card)? {
                let agg = own.entry(DeckId(row.get(0)?)).or_default();
                agg.retr_sum += f64::from(r);
                agg.retr_n = agg.retr_n.saturating_add(1);
            }
        }
        Ok(())
    }

    /// M5 reference: median `time` (ms to seconds) of the window's counted answers in `subtree`,
    /// from a COUNT and two OFFSET reads, never by loading every row.
    #[cfg(test)]
    pub(crate) fn median_secs(
        &self,
        timing: &SchedTimingToday,
        subtree: &[DeckId],
        len: usize,
    ) -> Result<Option<f32>> {
        let since_ms = (timing.next_day_at.0 - i64::try_from(len).unwrap_or(7) * DAY_SECS) * 1000;
        let param = scope_param(Some(subtree))?;
        let from = format!(
            "FROM revlog r JOIN cards c ON c.id = r.cid WHERE {ANSWERS} AND r.id >= ?2 AND {}",
            in_scope()
        );
        let count: i64 = self
            .storage
            .db()
            .prepare_cached(&format!("SELECT COUNT(*) {from}"))?
            .query_row(rusqlite::params![param, since_ms], |row| row.get(0))?;
        if count == 0 {
            return Ok(None);
        }
        let at = |offset: i64| -> Result<f64> {
            Ok(self
                .storage
                .db()
                .prepare_cached(&format!(
                    "SELECT r.time {from} ORDER BY r.time LIMIT 1 OFFSET ?3"
                ))?
                .query_row(rusqlite::params![param, since_ms, offset], |row| {
                    row.get::<_, f64>(0)
                })?)
        };
        let mid = count / 2;
        let ms = if count % 2 == 1 {
            at(mid)?
        } else {
            (at(mid - 1)? + at(mid)?) / 2.0
        };
        Ok(Some(f32_of(ms / 1000.0)))
    }

    /// D15 reference: consecutive study days with a counted answer, ending today (or yesterday when
    /// today has none yet), and the longest such run ever.
    #[cfg(test)]
    pub(crate) fn deck_streaks(
        &self,
        timing: &SchedTimingToday,
        subtree: &[DeckId],
    ) -> Result<(u32, u32)> {
        let day = super::graphs::revlog_day_sql(timing.next_day_at.0);
        let sql = format!(
            "SELECT DISTINCT {day} AS day FROM revlog r JOIN cards c ON c.id = r.cid \
             WHERE {ANSWERS} AND {} ORDER BY 1",
            in_scope()
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let days = stmt
            .query_map(rusqlite::params![scope_param(Some(subtree))?], |row| {
                row.get::<_, i64>(0)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(streaks(&days))
    }
}

/// The one scan of the revlog behind `home_aggregates`. Scoped (one deck's insights), it reads
/// only the rows of the scope's cards through `ix_revlog_cid`; unscoped it streams the table in
/// primary-key order. `?1` is the scope (scoped form only).
pub(super) fn revlog_pass_sql(scoped: bool) -> String {
    let cols = format!("SELECT r.cid, r.id, r.ease, COALESCE(({TRUE_RETENTION_ROWS}), 0), r.time");
    if scoped {
        // CROSS JOIN fixes the order (scope's cards first, then their rows through
        // `ix_revlog_cid`); an `IN (subquery)` makes SQLite scan the whole revlog instead.
        format!(
            "{cols} FROM cards c CROSS JOIN revlog r ON r.cid = c.id \
             WHERE {HOME_DECK} IN (SELECT value FROM json_each(?1)) AND {ANSWERS}"
        )
    } else {
        format!("{cols} FROM revlog r WHERE {ANSWERS}")
    }
}

/// `days` ascending and distinct, relative to today (0). Returns `(current, longest)`.
fn streaks(days: &[i64]) -> (u32, u32) {
    let mut longest = 0u32;
    let mut run = 0u32;
    let mut prev: Option<i64> = None;
    let mut last_run = 0u32;
    for &d in days.iter().filter(|d| **d <= 0) {
        run = if prev == Some(d - 1) {
            run.saturating_add(1)
        } else {
            1
        };
        longest = longest.max(run);
        prev = Some(d);
        last_run = run;
    }
    let current = match prev {
        Some(0 | -1) => last_run,
        _ => 0,
    };
    (current, longest)
}

/// Depth-first: pushes the node, recurses into children, then fills in the summed aggregate.
fn roll(
    tree: &DeckTreeNode,
    parent: Option<DeckId>,
    prefix: &str,
    base: &HashMap<DeckId, f32>,
    own: &HashMap<DeckId, Agg>,
    out: &mut Vec<Rolled>,
) {
    if tree.filtered {
        return;
    }
    let full_name = if prefix.is_empty() {
        tree.name.clone()
    } else {
        format!("{prefix}::{}", tree.name)
    };
    let index = out.len();
    out.push(Rolled {
        deck_id: tree.deck_id,
        name: tree.name.clone(),
        full_name: full_name.clone(),
        parent_id: parent,
        depth: tree.level,
        base_target: base.get(&tree.deck_id).copied().unwrap_or(0.9),
        has_children: tree.children.iter().any(|c| !c.filtered),
        agg: own.get(&tree.deck_id).cloned().unwrap_or_default(),
    });
    for child in &tree.children {
        let before = out.len();
        roll(child, Some(tree.deck_id), &full_name, base, own, out);
        if out.len() > before {
            let child_agg = out[before].agg.clone();
            out[index].agg.add(&child_agg);
        }
    }
}

fn node_of(
    r: &Rolled,
    period: InsightsPeriod,
    fsrs: bool,
    secs: Option<SecsPerCard>,
) -> InsightsNode {
    let a = &r.agg;
    let len = period.days();
    let cur = a.window(WINDOW - len, WINDOW);
    let prev = a.window(WINDOW - 2 * len, WINDOW - len);
    let current = ratio(cur.passes, cur.reviews);
    let previous = ratio(prev.passes, prev.reviews);
    let (target, mixed) = if a.target_n > 0 {
        (
            f32_of(a.target_sum / f64::from(a.target_n)),
            a.target_max - a.target_min > 1e-6,
        )
    } else {
        (r.base_target, false)
    };
    let mastery = if fsrs {
        (a.retr_n > 0).then(|| f32_of(a.retr_sum / f64::from(a.retr_n)))
    } else {
        ratio(a.mature, a.learned)
    };
    let est_minutes_today = secs.map(|s| {
        f32_of((f64::from(a.due_learn) * s.learn + f64::from(a.due_review) * s.review) / 60.0)
    });
    InsightsNode {
        deck_id: r.deck_id,
        name: r.name.clone(),
        full_name: r.full_name.clone(),
        parent_id: r.parent_id,
        depth: r.depth,
        card_count: a.cards,
        retention: RetentionKpi {
            current,
            previous,
            delta_pp: current.zip(previous).map(|(c, p)| (c - p) * 100.0),
            target,
            target_is_mixed: mixed,
            reviews_current: cur.reviews,
            reviews_previous: prev.reviews,
        },
        mastery,
        due_today: a.due_learn.saturating_add(a.due_review),
        overdue: a.overdue,
        forecast_7: a
            .forecast
            .iter()
            .take(7)
            .fold(0u32, |x, y| x.saturating_add(*y)),
        est_minutes_today,
        avg_secs: (cur.answers > 0)
            .then(|| f32_of(cur.time_ms as f64 / f64::from(cur.answers) / 1000.0)),
        time_today_ms: a.days.last().map_or(0, |d| d.time_ms),
        time_total_ms: a.time_total_ms,
        active_days: a.active_days(WINDOW - len, WINDOW),
        active_days_previous: a.active_days(WINDOW - 2 * len, WINDOW - len),
    }
}

#[cfg(test)]
mod unit {
    use super::streaks;

    #[test]
    fn streaks_cover_gaps_and_an_empty_today() {
        assert_eq!(streaks(&[]), (0, 0));
        assert_eq!(streaks(&[-5, -4, -3, 0]), (1, 3));
        assert_eq!(streaks(&[-3, -2, -1]), (3, 3));
        assert_eq!(streaks(&[-3, -2]), (0, 2));
        assert_eq!(streaks(&[-9, -8, -7, -6, -2, -1, 0]), (3, 4));
    }
}
