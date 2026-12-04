//! The reschedule load balancer (ANALYSIS §8.3 RULE, §7). Port of Anki 26.09.4
//! `rslib/src/scheduler/fsrs/rescheduler.rs` (tools/parity/anki-ref): when rescheduling after a
//! parameter or retention change with the load balancer on, each card's interval is a weighted
//! pick inside its fuzz range, favouring days with fewer review cards of the same preset,
//! shorter intervals and the preset's Easy Days. Unlike the answering balancer
//! (`scheduler/load_balancer.rs`) there is no sibling term and no 90-day cap, and days count
//! from the card's last review (`days_elapsed`), not from today.

use std::collections::HashMap;
use std::sync::Arc;

use crate::collection::Collection;
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId};
use crate::scheduler::fuzz::constrained_fuzz_bounds;
use crate::scheduler::load_balancer::{
    EasyDay, day_weight, easy_days_classes, easy_days_modifiers, select_weighted, study_day_weekday,
};
use crate::scheduler::timing::SchedTimingToday;
use crate::time::{Clock, TimestampSecs};

/// Review cards due per day and preset, and today's load, for one reschedule run (Anki
/// `Rescheduler`).
pub(crate) struct Rescheduler {
    /// Days since collection creation.
    today: i32,
    next_day_at: TimestampSecs,
    /// For the local weekday of a candidate day.
    clock: Arc<dyn Clock>,
    /// Per preset: due day → review cards due that day (filtered cards by `odue`).
    due_by_preset: HashMap<DeckConfigId, HashMap<i32, usize>>,
    /// Per preset: review cards due today or earlier.
    due_today: HashMap<DeckConfigId, usize>,
    /// Per preset: cards studied today.
    reviewed_today: HashMap<DeckConfigId, usize>,
    /// Per preset: Easy Days classes; a preset with malformed percentages is absent.
    easy_days: HashMap<DeckConfigId, [EasyDay; 7]>,
}

impl Rescheduler {
    /// Anki `Rescheduler::new` from its two queries: `deck_due_counts` = (home deck, due day,
    /// cards) and `studied_today` = (home deck, cards), mapped to presets by `did_to_preset`
    /// (normal decks only). Rows of a deck with no preset are skipped (Anki errors on a due row
    /// of such a deck; see the FSRS-RESCHED-LOADBAL-a report).
    pub(crate) fn new(
        timing: SchedTimingToday,
        clock: Arc<dyn Clock>,
        deck_due_counts: Vec<(DeckId, i32, usize)>,
        studied_today: Vec<(DeckId, usize)>,
        did_to_preset: &HashMap<DeckId, DeckConfigId>,
        easy_days: HashMap<DeckConfigId, [EasyDay; 7]>,
    ) -> Self {
        let today = i32::try_from(timing.days_elapsed).unwrap_or(i32::MAX);
        let mut due_by_preset: HashMap<DeckConfigId, HashMap<i32, usize>> = HashMap::new();
        for (did, due, count) in deck_due_counts {
            if let Some(&preset) = did_to_preset.get(&did) {
                *due_by_preset
                    .entry(preset)
                    .or_default()
                    .entry(due)
                    .or_default() += count;
            }
        }
        let due_today = due_by_preset
            .iter()
            .map(|(&preset, days)| {
                let due: usize = days
                    .iter()
                    .filter(|&(&day, _)| day <= today)
                    .map(|(_, &n)| n)
                    .sum();
                (preset, due)
            })
            .collect();
        let mut reviewed_today: HashMap<DeckConfigId, usize> = HashMap::new();
        for (did, count) in studied_today {
            if let Some(&preset) = did_to_preset.get(&did) {
                *reviewed_today.entry(preset).or_default() += count;
            }
        }
        Self {
            today,
            next_day_at: timing.next_day_at,
            clock,
            due_by_preset,
            due_today,
            reviewed_today,
            easy_days,
        }
    }

    /// Anki `update_due_cnt_per_day`: a rescheduled card leaves day `before` and joins day
    /// `after`; today's load follows a move across today. Counts never go below zero.
    pub(crate) fn update_due(&mut self, before: i32, after: i32, preset: DeckConfigId) {
        if let Some(days) = self.due_by_preset.get_mut(&preset) {
            if let Some(n) = days.get_mut(&before) {
                *n = n.saturating_sub(1);
            }
            *days.entry(after).or_default() += 1;
        }
        if before <= self.today
            && after > self.today
            && let Some(n) = self.due_today.get_mut(&preset)
        {
            *n = n.saturating_sub(1);
        }
        if before > self.today && after <= self.today {
            *self.due_today.entry(preset).or_default() += 1;
        }
    }

    fn todays_load(&self, preset: DeckConfigId) -> usize {
        self.due_today.get(&preset).copied().unwrap_or(0)
            + self.reviewed_today.get(&preset).copied().unwrap_or(0)
    }

    /// Anki `Rescheduler::find_interval`: the balanced interval inside the fuzz range, never
    /// before `days_elapsed`, or `None` (plain fuzz) when the card is overdue past the range,
    /// the preset is unknown or has malformed Easy Days, fuzz is off, or no weight is usable.
    /// Candidate `ivl` lands on day `today + ivl − days_elapsed`; a day up to today weighs
    /// today's backlog plus the cards reviewed today.
    pub(crate) fn find_interval(
        &self,
        interval: f32,
        minimum: u32,
        maximum: u32,
        days_elapsed: u32,
        preset: DeckConfigId,
        fuzz_seed: Option<u64>,
    ) -> Option<u32> {
        let (lower, upper) = constrained_fuzz_bounds(interval, minimum, maximum);
        if upper < days_elapsed {
            return None;
        }
        let lower = lower.max(days_elapsed);
        let easy_days = self.easy_days.get(&preset)?;
        let seed = fuzz_seed?;
        let candidates: Vec<u32> = (lower..=upper).collect();
        let days_from_today: Vec<i64> = candidates
            .iter()
            .map(|&ivl| i64::from(ivl) - i64::from(days_elapsed))
            .collect();
        let counts: Vec<usize> = days_from_today
            .iter()
            .map(|&offset| {
                if offset > 0 {
                    let day = i64::from(self.today) + offset;
                    i32::try_from(day)
                        .ok()
                        .and_then(|day| self.due_by_preset.get(&preset)?.get(&day).copied())
                        .unwrap_or(0)
                } else {
                    self.todays_load(preset)
                }
            })
            .collect();
        let weekdays: Vec<usize> = days_from_today
            .iter()
            .map(|&offset| study_day_weekday(self.clock.as_ref(), self.next_day_at, offset))
            .collect();
        let easy = easy_days_modifiers(easy_days, &weekdays, &counts);
        let weights: Vec<f32> = candidates
            .iter()
            .zip(&counts)
            .zip(&easy)
            .map(|((&ivl, &count), &easy)| day_weight(count, ivl, 1.0, easy))
            .collect();
        select_weighted(&candidates, &weights, seed)
    }
}

impl Collection {
    /// A rescheduler from the collection: Anki's `deck_due_counts.sql` and
    /// `studied_today_by_deck.sql`, and each preset's Easy Days.
    pub(crate) fn rescheduler(&self) -> Result<Rescheduler> {
        let timing = self.timing_today()?;
        let did_to_preset: HashMap<DeckId, DeckConfigId> = self
            .get_all_decks()?
            .into_iter()
            .filter_map(|d| match &d.kind {
                DeckKind::Normal(n) => Some((d.id, n.config_id)),
                DeckKind::Filtered(_) => None,
            })
            .collect();
        let easy_days = self
            .storage
            .get_all_deck_configs()?
            .into_iter()
            .filter_map(|c| Some((c.id, easy_days_classes(&c.inner.easy_days_percentages)?)))
            .collect();
        Ok(Rescheduler::new(
            timing,
            Arc::clone(&self.clock),
            self.deck_due_counts()?,
            self.studied_today_by_deck(timing.next_day_at)?,
            &did_to_preset,
            easy_days,
        ))
    }

    /// Anki `deck_due_counts.sql`: review-type cards not suspended, by home deck and due day
    /// (`odue` for cards in a filtered deck).
    fn deck_due_counts(&self) -> Result<Vec<(DeckId, i32, usize)>> {
        let err = |e: rusqlite::Error| AppError::db(format!("reschedule due counts: {e}"));
        let db = self.storage.db();
        let mut stmt = db
            .prepare(
                "SELECT CASE WHEN odid == 0 THEN did ELSE odid END, \
                 CASE WHEN odid == 0 THEN due ELSE odue END, COUNT() \
                 FROM cards WHERE type = 2 AND queue != -1 GROUP BY 1, 2",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    DeckId(row.get(0)?),
                    row.get::<_, i32>(1)?,
                    usize::try_from(row.get::<_, i64>(2)?).unwrap_or(0),
                ))
            })
            .map_err(err)?;
        rows.collect::<std::result::Result<_, _>>().map_err(err)
    }

    /// Anki `studied_today_by_deck.sql`: distinct cards with a rated, non-cram revlog row since
    /// today's start, by home deck.
    fn studied_today_by_deck(&self, next_day_at: TimestampSecs) -> Result<Vec<(DeckId, usize)>> {
        let err = |e: rusqlite::Error| AppError::db(format!("reschedule studied today: {e}"));
        let start_ms = (next_day_at.0 - 86_400) * 1000;
        let db = self.storage.db();
        let mut stmt = db
            .prepare(
                "SELECT CASE WHEN c.odid == 0 THEN c.did ELSE c.odid END, \
                 COUNT(DISTINCT r.cid) \
                 FROM revlog AS r JOIN cards AS c ON r.cid = c.id \
                 WHERE r.id > ?1 AND r.ease > 0 AND (r.type < 3 OR r.factor != 0) \
                 GROUP BY 1",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map([start_ms], |row| {
                Ok((
                    DeckId(row.get(0)?),
                    usize::try_from(row.get::<_, i64>(1)?).unwrap_or(0),
                ))
            })
            .map_err(err)?;
        rows.collect::<std::result::Result<_, _>>().map_err(err)
    }
}

#[cfg(test)]
mod tests;
