//! Load balancer and Easy Days (ANALYSIS §7, §3.6 RULE). Port of Anki's
//! `rslib/src/scheduler/states/load_balancer.rs` (facts in
//! `docs/orchestration/notes/anki-load-balancer-source.md`): instead of a uniform pick inside
//! the fuzz range, a weighted pick (seeded like fuzz) favouring days with fewer due cards of
//! the same preset, shorter intervals, days away from siblings (only when the preset buries
//! review siblings), and the preset's Easy Days.
//!
//! Behind config `loadBalancerEnabled` (default on, A-Q14: Anki 26.09.4 reads a missing key as true).
//! PARITY-LB fixtures are the final judge.

use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex};

use rand::SeedableRng;
use rand::distr::Distribution;
use rand::distr::weighted::WeightedIndex;
use rand::rngs::StdRng;

use super::fuzz::constrained_fuzz_bounds;
use crate::cards::Card;
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::DeckConfigId;
use crate::time::{Clock, TimestampSecs};

/// Intervals beyond this are not balanced (the need is low that far out).
pub(crate) const MAX_LOAD_BALANCE_INTERVAL: u32 = 90;
/// Days tracked: a fuzzed 90-day interval can land a little past 90.
pub(crate) const LOAD_BALANCE_DAYS: usize = (MAX_LOAD_BALANCE_INTERVAL as f32 * 1.1) as usize;
/// Sibling modifier by distance (candidate − sibling due) from −5 to +5 days.
pub(crate) const SIBLING_MODIFIERS: [f32; 11] =
    [1.0, 0.8, 0.6, 0.4, 0.2, 0.000_001, 0.2, 0.4, 0.6, 0.8, 1.0];
/// Easy Days modifier of a Minimum day (and of a Reduced day over its share).
pub(crate) const EASY_DAYS_MINIMUM: f32 = 0.0001;
/// Raw load modifier of a Reduced day (its share in `total_percents`).
const EASY_DAYS_REDUCED: f32 = 0.5;
/// Exponents of the day weight (Anki's code; its doc comment says 2 and 1).
const COUNT_EXPONENT: f32 = 2.15;
const INTERVAL_EXPONENT: i32 = 3;

/// Anki's `EasyDay` class of a weekday's percentage.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EasyDay {
    /// 0 %.
    Minimum,
    /// Anything between 0 % and 100 %.
    Reduced,
    /// 100 %.
    Normal,
}

impl EasyDay {
    pub(crate) fn from_percentage(percentage: f32) -> Self {
        if percentage == 1.0 {
            Self::Normal
        } else if percentage == 0.0 {
            Self::Minimum
        } else {
            Self::Reduced
        }
    }

    /// The raw load modifier summed into `total_percents`.
    fn load_modifier(self) -> f32 {
        match self {
            Self::Minimum => EASY_DAYS_MINIMUM,
            Self::Reduced => EASY_DAYS_REDUCED,
            Self::Normal => 1.0,
        }
    }
}

/// The preset's Easy Days: empty → all Normal; 7 entries (Monday first) → classes; any other
/// length → `None` (Anki errors; the caller then skips balancing).
pub(crate) fn easy_days_classes(percentages: &[f32]) -> Option<[EasyDay; 7]> {
    match percentages.len() {
        0 => Some([EasyDay::Normal; 7]),
        7 => {
            let mut out = [EasyDay::Normal; 7];
            for (slot, &p) in out.iter_mut().zip(percentages) {
                *slot = EasyDay::from_percentage(p);
            }
            Some(out)
        }
        _ => None,
    }
}

/// Anki's easy-days modifiers for the candidate days: Normal 1.0, Minimum 0.0001; a Reduced
/// day is Minimum when `reviews / 0.5 > other_reviews / (total_percents − 0.5)`, else Normal.
pub(crate) fn easy_days_modifiers(
    classes: &[EasyDay; 7],
    weekdays: &[usize],
    review_counts: &[usize],
) -> Vec<f32> {
    let total_reviews: usize = review_counts.iter().sum();
    let total_percents: f32 = weekdays.iter().map(|&wd| classes[wd].load_modifier()).sum();
    weekdays
        .iter()
        .zip(review_counts)
        .map(|(&wd, &count)| match classes[wd] {
            EasyDay::Normal => 1.0,
            EasyDay::Minimum => EASY_DAYS_MINIMUM,
            EasyDay::Reduced => {
                let other_reviews = (total_reviews - count) as f32;
                let other_percents = total_percents - EASY_DAYS_REDUCED;
                // f32 division as Anki: a zero denominator gives inf/NaN, and the comparison
                // then picks Normal.
                if count as f32 / EASY_DAYS_REDUCED > other_reviews / other_percents {
                    EASY_DAYS_MINIMUM
                } else {
                    1.0
                }
            }
        })
        .collect()
}

/// The sibling modifier of candidate day `target`: each sibling due within ±5 days multiplies
/// in its distance's modifier.
pub(crate) fn sibling_modifier(target: u32, sibling_days: &[u32]) -> f32 {
    sibling_days
        .iter()
        .filter_map(|&s| {
            let distance = i64::from(target) - i64::from(s);
            usize::try_from(distance + 5)
                .ok()
                .and_then(|i| SIBLING_MODIFIERS.get(i))
        })
        .product()
}

/// Weight of a candidate day: no reviews → exactly 1.0 (modifiers ignored); else
/// `(1/count)^2.15 × (1/target)^3 × sibling × easy_days`.
pub(crate) fn day_weight(review_count: usize, target: u32, sibling: f32, easy_days: f32) -> f32 {
    if review_count == 0 {
        return 1.0;
    }
    (1.0 / review_count as f32).powf(COUNT_EXPONENT)
        * (1.0 / target.max(1) as f32).powi(INTERVAL_EXPONENT)
        * sibling
        * easy_days
}

/// Due counts of one preset by days from today, plus the card's siblings' due days.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct LoadBalancer {
    /// `day_counts[d]` = review cards of the preset due `d` days from today.
    day_counts: Vec<usize>,
    /// Days from today on which the card's siblings (any preset) are due; empty unless the
    /// preset buries review siblings.
    sibling_days: Vec<u32>,
    easy_days: [EasyDay; 7],
    /// Weekday of today, Monday = 0.
    today_weekday: usize,
}

impl LoadBalancer {
    pub(crate) fn new(
        day_counts: Vec<usize>,
        sibling_days: Vec<u32>,
        easy_days: [EasyDay; 7],
        today_weekday: usize,
    ) -> Self {
        Self {
            day_counts,
            sibling_days,
            easy_days,
            today_weekday: today_weekday % 7,
        }
    }

    /// The balanced interval, or `None` to fall back to plain fuzz (no seed, far out, outside
    /// the tracked days, or no usable weights).
    pub(crate) fn find_interval(
        &self,
        interval: f32,
        minimum: u32,
        maximum: u32,
        fuzz_seed: Option<u64>,
    ) -> Option<u32> {
        let seed = fuzz_seed?;
        if interval > MAX_LOAD_BALANCE_INTERVAL as f32 || minimum > MAX_LOAD_BALANCE_INTERVAL {
            return None;
        }
        let (lower, upper) = constrained_fuzz_bounds(interval, minimum, maximum);
        if upper as usize >= self.day_counts.len() {
            return None;
        }
        let candidates: Vec<u32> = (lower..=upper).collect();
        let weekdays: Vec<usize> = candidates
            .iter()
            .map(|&d| (self.today_weekday + d as usize) % 7)
            .collect();
        let counts: Vec<usize> = candidates
            .iter()
            .map(|&d| self.day_counts[d as usize])
            .collect();
        let easy = easy_days_modifiers(&self.easy_days, &weekdays, &counts);
        let weights: Vec<f32> = candidates
            .iter()
            .zip(&counts)
            .zip(&easy)
            .map(|((&d, &count), &easy)| {
                day_weight(count, d, sibling_modifier(d, &self.sibling_days), easy)
            })
            .collect();
        select_weighted(&candidates, &weights, seed)
    }
}

/// Anki's `select_weighted_interval` pick: candidate `i` with probability `weights[i] / Σ`,
/// drawn from `StdRng` seeded with the fuzz seed. `None` when the weights are unusable (empty,
/// all zero, negative or NaN), so the caller falls back to plain fuzz.
pub(crate) fn select_weighted(candidates: &[u32], weights: &[f32], seed: u64) -> Option<u32> {
    let index = WeightedIndex::new(weights).ok()?;
    let mut rng = StdRng::seed_from_u64(seed);
    candidates.get(index.sample(&mut rng)).copied()
}

/// Local weekday (Monday = 0) of `instant` at a UTC offset of `offset_west_mins`.
fn local_weekday(instant: i64, offset_west_mins: i32) -> usize {
    let local_days = (instant - i64::from(offset_west_mins) * 60).div_euclid(86_400);
    // 1970-01-01 was a Thursday (Monday = 0 → Thursday = 3).
    usize::try_from((local_days + 3).rem_euclid(7)).unwrap_or(0)
}

/// Weekday (Monday = 0) of study day `today + offset_days`: Anki's `interval_to_weekday`
/// and the rescheduler's weekday (fsrs/rescheduler.rs:152-162), the local date of
/// `next_day_at + (offset_days − 1)` days, at the local offset in effect at that instant.
pub(crate) fn study_day_weekday(
    clock: &dyn Clock,
    next_day_at: TimestampSecs,
    offset_days: i64,
) -> usize {
    let instant = TimestampSecs(next_day_at.0 + (offset_days - 1) * 86_400);
    local_weekday(instant.0, clock.local_offset_mins_at(instant))
}

/// The session's due cards by preset and day (Anki's `LoadBalancer::days_by_preset`), kept in
/// the queues' scheduler slot and updated after each answer.
#[derive(Debug, Default)]
pub(crate) struct SessionLoadBalancer {
    /// Per preset: `days[d]` = (card id, note id) due `d` days from today.
    days_by_preset: HashMap<DeckConfigId, Vec<Vec<(i64, i64)>>>,
}

impl SessionLoadBalancer {
    pub(crate) fn add_card(
        &mut self,
        card_id: i64,
        note_id: i64,
        preset: DeckConfigId,
        day: usize,
    ) {
        if day >= LOAD_BALANCE_DAYS {
            return;
        }
        self.days_by_preset
            .entry(preset)
            .or_insert_with(|| vec![Vec::new(); LOAD_BALANCE_DAYS])[day]
            .push((card_id, note_id));
    }

    pub(crate) fn remove_card(&mut self, card_id: i64) {
        for days in self.days_by_preset.values_mut() {
            for day in days.iter_mut() {
                day.retain(|&(cid, _)| cid != card_id);
            }
        }
    }

    /// A card's balancer: its preset's day counts and, when `siblings_of` names the card, its
    /// siblings' days in any preset (a day once).
    pub(crate) fn view(
        &self,
        preset: DeckConfigId,
        siblings_of: Option<&Card>,
        easy_days: [EasyDay; 7],
        today_weekday: usize,
    ) -> LoadBalancer {
        let day_counts = self.days_by_preset.get(&preset).map_or_else(
            || vec![0; LOAD_BALANCE_DAYS],
            |days| days.iter().map(Vec::len).collect(),
        );
        let mut sibling_days = BTreeSet::new();
        if let Some(card) = siblings_of {
            for days in self.days_by_preset.values() {
                for (d, cards) in days.iter().enumerate() {
                    if cards
                        .iter()
                        .any(|&(cid, nid)| nid == card.note_id.0 && cid != card.id.0)
                    {
                        sibling_days.insert(u32::try_from(d).unwrap_or(u32::MAX));
                    }
                }
            }
        }
        LoadBalancer::new(
            day_counts,
            sibling_days.into_iter().collect(),
            easy_days,
            today_weekday,
        )
    }
}

/// One row of Anki's `get_all_cards_due_in_range`.
struct DueRow {
    card_id: i64,
    note_id: i64,
    deck_id: i64,
    /// Days from today, `0..LOAD_BALANCE_DAYS`.
    day: usize,
}

impl Collection {
    /// Anki's storage `get_all_cards_due_in_range(today, today + 99)`, exactly:
    /// `select id, nid, did, due from cards where due >= ?1 and due < ?2`.
    ///
    /// Anki quirk, kept for parity: there is no queue, type or `odid` filter, so suspended and
    /// buried cards count, and so does a new card whose `due` (a queue position) happens to
    /// fall in the range; filtered-deck cards are dropped later only because their current
    /// deck maps to no preset.
    fn cards_due_in_balance_range(&self) -> Result<Vec<DueRow>> {
        let today = i64::from(self.timing_today()?.days_elapsed);
        let upper = today + LOAD_BALANCE_DAYS as i64;
        let db = self.storage.db();
        let mut stmt = db
            .prepare("SELECT id, nid, did, due FROM cards WHERE due >= ?1 AND due < ?2")
            .map_err(|e| AppError::db(format!("load balancer due cards: {e}")))?;
        let rows = stmt
            .query_map(rusqlite::params![today, upper], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            })
            .map_err(|e| AppError::db(format!("load balancer due cards: {e}")))?;
        let mut out = Vec::new();
        for row in rows {
            let (card_id, note_id, deck_id, due) =
                row.map_err(|e| AppError::db(format!("load balancer due cards: {e}")))?;
            // `due - today` is in 0..99 by the WHERE clause.
            if let Ok(day) = usize::try_from(due - today) {
                out.push(DueRow {
                    card_id,
                    note_id,
                    deck_id,
                    day,
                });
            }
        }
        Ok(out)
    }

    /// Builds the session's balancer from the due-range query (Anki `LoadBalancer::new`).
    fn build_session_load_balancer(&self) -> Result<SessionLoadBalancer> {
        // Anki's `did_to_dcid`: normal decks only, so filtered-deck rows map to nothing.
        let did_to_preset: HashMap<i64, DeckConfigId> = self
            .get_all_decks()?
            .into_iter()
            .filter_map(|d| match &d.kind {
                DeckKind::Normal(n) => Some((d.id.0, n.config_id)),
                DeckKind::Filtered(_) => None,
            })
            .collect();
        let mut lb = SessionLoadBalancer::default();
        for row in self.cards_due_in_balance_range()? {
            if let Some(&preset) = did_to_preset.get(&row.deck_id) {
                lb.add_card(row.card_id, row.note_id, preset, row.day);
            }
        }
        Ok(lb)
    }

    /// The session balancer kept in the queues' scheduler slot, built on first use; `None`
    /// when no session queues exist (Anki keeps it in the queue state).
    fn session_load_balancer(&mut self) -> Result<Option<Arc<Mutex<SessionLoadBalancer>>>> {
        let Some(queues) = self.session_queues_mut() else {
            return Ok(None);
        };
        if let Some(lb) = queues.scheduler_slot.get::<Mutex<SessionLoadBalancer>>() {
            return Ok(Some(lb));
        }
        let built = self.build_session_load_balancer()?;
        let Some(queues) = self.session_queues_mut() else {
            return Ok(None);
        };
        queues.scheduler_slot.set(Mutex::new(built));
        Ok(queues.scheduler_slot.get::<Mutex<SessionLoadBalancer>>())
    }

    /// The load balancer for `card`, or `None` when disabled, the study queues are not built,
    /// or the preset's Easy Days are malformed.
    ///
    /// As Anki (scheduler/answering/mod.rs:243-262): the preset is the home deck's, so a card
    /// in a filtered deck is balanced too, and siblings are only spread when that preset buries
    /// review siblings.
    ///
    /// Lifecycle as Anki: the balancer lives in the queue state, so it only acts once the
    /// session's queues exist (`get_queued_cards`); before that, plain fuzz (PARITY-LB).
    pub(crate) fn load_balancer_for(&mut self, card: &Card) -> Result<Option<LoadBalancer>> {
        if !self.get_bool(BoolKey::LoadBalancerEnabled)? {
            return Ok(None);
        }
        let config = self.config_for_deck(card.home_deck_id())?;
        let Some(easy_days) = easy_days_classes(&config.inner.easy_days_percentages) else {
            return Ok(None);
        };
        let Some(session) = self.session_load_balancer()? else {
            return Ok(None);
        };
        let weekday = self.today_weekday()?;
        let session = session
            .lock()
            .map_err(|_| AppError::internal("load balancer lock poisoned"))?;
        let siblings_of = config.inner.bury_reviews.then_some(card);
        Ok(Some(session.view(
            config.id,
            siblings_of,
            easy_days,
            weekday,
        )))
    }

    /// Anki's update after an answer: the card leaves its old day and, when its new interval
    /// is under 99 days, joins its preset's day `interval`. No-op without a session balancer.
    pub(crate) fn update_load_balancer_after_answer(&mut self, card: &Card) -> Result<()> {
        let Some(lb) = self
            .session_queues_mut()
            .and_then(|q| q.scheduler_slot.get::<Mutex<SessionLoadBalancer>>())
        else {
            return Ok(());
        };
        let preset = match self.get_deck(card.deck_id)?.map(|d| d.kind) {
            Some(DeckKind::Normal(n)) => Some(n.config_id),
            _ => None,
        };
        let mut lb = lb
            .lock()
            .map_err(|_| AppError::internal("load balancer lock poisoned"))?;
        lb.remove_card(card.id.0);
        if let Some(preset) = preset
            && (card.interval as usize) < LOAD_BALANCE_DAYS
        {
            lb.add_card(card.id.0, card.note_id.0, preset, card.interval as usize);
        }
        Ok(())
    }

    /// Weekday (Monday = 0) of the current study day, in local time.
    pub(crate) fn today_weekday(&self) -> Result<usize> {
        let timing = self.timing_today()?;
        // The study day started 24 h before the next rollover; its local calendar date is
        // that instant shifted by the local offset (minutes west). The offset is the one at
        // `next_day_at` (unchanged behaviour); `study_day_weekday` takes it at the instant.
        let start = timing.next_day_at.0 - 86_400;
        let offset_west = self.clock().local_offset_mins_at(timing.next_day_at);
        Ok(local_weekday(start, offset_west))
    }
}

#[cfg(test)]
mod tests;
