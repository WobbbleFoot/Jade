//! Load balancer and Easy Days (ANALYSIS §7, §3.6 RULE). Port of Anki's
//! `scheduler/states/load_balancer.rs`: instead of a uniform pick inside the fuzz range, a
//! weighted pick (seeded like fuzz) favouring days with fewer due cards of the same preset,
//! shorter intervals, days without a sibling, and weekdays the preset's Easy Days allow.
//!
//! Behind config `loadBalancerEnabled` (default off, for parity with the P05.06a fixtures).
//! The formulas are a port from memory of Anki 26.09.4; see the P04.05 report for the
//! parity scenarios that should confirm them.

use rand::SeedableRng;
use rand::distr::Distribution;
use rand::distr::weighted::WeightedIndex;
use rand::rngs::StdRng;

use super::fuzz::constrained_fuzz_bounds;
use crate::cards::{Card, CardQueue};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::decks::DeckKind;
use crate::error::Result;
use crate::ids::{DeckConfigId, NoteId};
use crate::search::SearchOrder;

/// Intervals beyond this are not balanced (the need is low that far out).
pub(crate) const MAX_LOAD_BALANCE_INTERVAL: u32 = 90;
/// Days tracked: a fuzzed 90-day interval can land a little past 90.
pub(crate) const LOAD_BALANCE_DAYS: usize = (MAX_LOAD_BALANCE_INTERVAL as f32 * 1.1) as usize;
/// Weight multiplier for a day that already has a sibling of the card.
pub(crate) const SIBLING_PENALTY: f32 = 0.001;
/// Easy Days multiplier for a day already above its share of reviews.
pub(crate) const EASY_DAYS_OVER_SHARE: f32 = 0.0001;

/// Due review cards of one preset, by days from today (index 0 = today).
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct LoadBalancer {
    /// `days[d]` = note ids of the cards due `d` days from today.
    days: Vec<Vec<NoteId>>,
    /// Easy Days review share per weekday, Monday first.
    easy_days: [f32; 7],
    /// Weekday of today, Monday = 0.
    today_weekday: usize,
}

/// Anki `calculate_easy_days_modifiers`: a weekday at 0 % is excluded; a day whose reviews,
/// normalised by its percentage, exceed the average of the other candidate days is strongly
/// discouraged; others are neutral.
pub(crate) fn easy_days_modifiers(
    easy_days: &[f32; 7],
    weekdays: &[usize],
    review_counts: &[usize],
) -> Vec<f32> {
    let total_reviews: usize = review_counts.iter().sum();
    let total_percent: f32 = weekdays.iter().map(|&wd| easy_days[wd]).sum();
    weekdays
        .iter()
        .zip(review_counts)
        .map(|(&wd, &count)| {
            let ratio = easy_days[wd];
            if ratio == 0.0 {
                return 0.0;
            }
            let other_reviews = (total_reviews - count) as f32;
            let other_percent = total_percent - ratio;
            if other_percent <= 0.0 {
                return 1.0;
            }
            let normalized = count as f32 / ratio;
            let others_avg = other_reviews / other_percent;
            if normalized <= others_avg {
                1.0
            } else {
                EASY_DAYS_OVER_SHARE
            }
        })
        .collect()
}

/// Weight of one candidate day: no cards → 1; else `(1/count)² × 1/interval`, times the
/// sibling penalty.
pub(crate) fn day_weight(card_count: usize, interval: u32, has_sibling: bool) -> f32 {
    let sibling = if has_sibling { SIBLING_PENALTY } else { 1.0 };
    let base = if card_count == 0 {
        1.0
    } else {
        (1.0 / card_count as f32).powi(2) * (1.0 / interval.max(1) as f32)
    };
    base * sibling
}

impl LoadBalancer {
    pub(crate) fn new(days: Vec<Vec<NoteId>>, easy_days: [f32; 7], today_weekday: usize) -> Self {
        Self {
            days,
            easy_days,
            today_weekday: today_weekday % 7,
        }
    }

    /// The balanced interval, or `None` to fall back to plain fuzz (no seed, far out, outside
    /// the tracked days, or every candidate excluded).
    pub(crate) fn find_interval(
        &self,
        interval: f32,
        minimum: u32,
        maximum: u32,
        fuzz_seed: Option<u64>,
        note_id: NoteId,
    ) -> Option<u32> {
        let seed = fuzz_seed?;
        if interval > MAX_LOAD_BALANCE_INTERVAL as f32 || minimum > MAX_LOAD_BALANCE_INTERVAL {
            return None;
        }
        let (lower, upper) = constrained_fuzz_bounds(interval, minimum, maximum);
        if upper as usize >= self.days.len() {
            return None;
        }
        let candidates: Vec<u32> = (lower..=upper).collect();
        let weekdays: Vec<usize> = candidates
            .iter()
            .map(|&d| (self.today_weekday + d as usize) % 7)
            .collect();
        let counts: Vec<usize> = candidates
            .iter()
            .map(|&d| self.days[d as usize].len())
            .collect();
        let easy = easy_days_modifiers(&self.easy_days, &weekdays, &counts);
        let weights: Vec<f32> = candidates
            .iter()
            .zip(&counts)
            .zip(&easy)
            .map(|((&d, &count), &easy)| {
                let sibling = self.days[d as usize].contains(&note_id);
                day_weight(count, d, sibling) * easy
            })
            .collect();
        let index = WeightedIndex::new(&weights).ok()?;
        let mut rng = StdRng::seed_from_u64(seed);
        Some(candidates[index.sample(&mut rng)])
    }
}

/// `easy_days_percentages` as an array (missing entries count as 100 %).
fn easy_days_array(percentages: &[f32]) -> [f32; 7] {
    let mut out = [1.0; 7];
    for (slot, &p) in out.iter_mut().zip(percentages) {
        *slot = p.clamp(0.0, 1.0);
    }
    out
}

impl Collection {
    /// The load balancer for `card`'s preset, or `None` when disabled or the card is in a
    /// filtered deck. Built from the review / interday-learning cards due in the next
    /// [`LOAD_BALANCE_DAYS`] days in the preset's decks.
    pub(crate) fn load_balancer_for(&mut self, card: &Card) -> Result<Option<LoadBalancer>> {
        if !self.get_bool(BoolKey::LoadBalancerEnabled)? || card.original_deck_id.0 != 0 {
            return Ok(None);
        }
        let config = self.config_for_deck(card.deck_id)?;
        let preset: DeckConfigId = config.id;
        let deck_ids: Vec<String> = self
            .get_all_decks()?
            .into_iter()
            .filter(|d| matches!(&d.kind, DeckKind::Normal(n) if n.config_id == preset))
            .map(|d| d.id.0.to_string())
            .collect();
        let mut days = vec![Vec::new(); LOAD_BALANCE_DAYS];
        if !deck_ids.is_empty() {
            let timing = self.timing_today()?;
            let today = i64::from(timing.days_elapsed);
            let search = format!(
                "did:{} prop:due>=0 prop:due<{LOAD_BALANCE_DAYS}",
                deck_ids.join(",")
            );
            for id in self.search_cards(&search, SearchOrder::None)? {
                let Some(other) = self.get_card(id)? else {
                    continue;
                };
                if !matches!(other.queue, CardQueue::Review | CardQueue::DayLearn) {
                    continue;
                }
                let due = if other.original_due != 0 {
                    other.original_due
                } else {
                    other.due
                };
                let offset = i64::from(due) - today;
                if let Some(day) = usize::try_from(offset).ok().and_then(|d| days.get_mut(d)) {
                    day.push(other.note_id);
                }
            }
        }
        Ok(Some(LoadBalancer::new(
            days,
            easy_days_array(&config.inner.easy_days_percentages),
            self.today_weekday()?,
        )))
    }

    /// Weekday (Monday = 0) of the current study day, in local time.
    pub(crate) fn today_weekday(&self) -> Result<usize> {
        let timing = self.timing_today()?;
        // The study day started 24 h before the next rollover; its local calendar date is
        // that instant shifted by the local offset (minutes west).
        let start = timing.next_day_at.0 - 86_400;
        let offset_west = i64::from(self.clock().local_offset_mins_at(timing.next_day_at));
        let local_days = (start - offset_west * 60).div_euclid(86_400);
        // 1970-01-01 was a Thursday (Monday = 0 → Thursday = 3).
        Ok(usize::try_from((local_days + 3).rem_euclid(7)).unwrap_or(0))
    }
}

#[cfg(test)]
mod tests;
