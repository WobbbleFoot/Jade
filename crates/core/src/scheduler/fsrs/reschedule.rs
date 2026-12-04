//! Per-deck retention, rescheduling after a parameter/retention change and the workload
//! simulator (ANALYSIS §8.3 RULE). Port of Anki's `reschedule_cards_as_new_fsrs`-style
//! rescheduling (revlog kind 5) and `simulate_workload` over the crate's simulator.

use std::sync::Arc;

use fsrs::{SimulatorConfig, simulate};

use super::memory_state::{days_elapsed, ignore_revlogs_before_ms, single_card_revlog_to_item};
use super::model::{Fsrs, difficulty_revlog_factor};
use super::{FsrsScope, SimulateWorkloadRequest, WorkloadPoint};
use crate::cards::{Card, CardQueue, CardType};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::deckconfig::{DeckConfigInner, LeechAction, ReviewCardOrder};
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::DeckConfigId;
use crate::progress::JobContext;
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::scheduler::fuzz::{
    fuzz_factor, fuzz_seed, minimum_review_fuzz_interval, with_review_fuzz,
};

/// Fixed simulator seed: the options screen shows the same curve for the same inputs.
const SIMULATOR_SEED: u64 = 42;

/// Anki's last-review lookup: a graded answer (1-4) that is not a manual/rescheduled row and
/// not a cram review (filtered, no rescheduling: factor 0).
fn counts_as_last_review(entry: &RevlogEntry) -> bool {
    (1..=4).contains(&entry.button_chosen)
        && !matches!(
            entry.review_kind,
            RevlogReviewKind::Manual | RevlogReviewKind::Rescheduled
        )
        && !(entry.review_kind == RevlogReviewKind::Filtered && entry.ease_factor == 0)
}

/// The interval before the latest review, used as the reschedule fuzz minimum (ANALYSIS §8.3).
/// Port of `previous_interval` in Anki's `get_last_revlog_info` (fsrs/memory_state.rs:479-510):
/// the last rated, non-cram row's `lastIvl` when its button is above Again and `lastIvl ≥ 0`;
/// a reset (Manual, factor 0) clears it; none reads as 0.
fn previous_interval(entries: &[RevlogEntry]) -> u32 {
    let mut previous = None;
    for e in entries {
        let cram = e.review_kind == RevlogReviewKind::Filtered && e.ease_factor == 0;
        if e.button_chosen > 0 && !cram {
            previous = (e.last_interval >= 0 && e.button_chosen > 1)
                .then(|| u32::try_from(e.last_interval).unwrap_or(0));
        } else if e.review_kind == RevlogReviewKind::Manual && e.ease_factor == 0 {
            previous = None;
        }
    }
    previous.unwrap_or(0)
}

impl Collection {
    /// The card's desired retention: its home deck's override, else the preset's (§8.3).
    pub(crate) fn card_desired_retention(
        &self,
        card: &Card,
        config: &DeckConfigInner,
    ) -> Result<f32> {
        let home = if card.original_deck_id.0 != 0 {
            card.original_deck_id
        } else {
            card.deck_id
        };
        let deck_override = self.get_deck(home)?.and_then(|d| match d.kind {
            DeckKind::Normal(n) => n.desired_retention,
            DeckKind::Filtered(_) => None,
        });
        Ok(deck_override.unwrap_or(config.desired_retention))
    }

    /// Review cards of the preset with a memory state get FSRS's interval at their desired
    /// retention (fuzzed, within the maximum interval), due counted from their last review,
    /// and a Rescheduled revlog row (kind 5). No-op when FSRS is off. Returns the count.
    pub(crate) fn reschedule_cards_on_change_inner(
        &mut self,
        preset: DeckConfigId,
        job: &JobContext,
    ) -> Result<u32> {
        if !self.get_bool(BoolKey::Fsrs)? {
            return Ok(0);
        }
        let config = self
            .get_deck_config(preset)?
            .ok_or_else(|| AppError::not_found(format!("preset {preset} not found")))?
            .inner;
        let fsrs = Fsrs::new(Fsrs::preset_params(&config))?;
        let timing = self.timing_today()?;
        let ids = self.fsrs_scope_card_ids(&FsrsScope::Preset(preset))?;
        let total = u32::try_from(ids.len()).unwrap_or(u32::MAX);
        let mut count = 0u32;
        for (done, id) in ids.into_iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                "fsrs.reschedule",
                u32::try_from(done).unwrap_or(u32::MAX),
                Some(total),
            );
            let Some(mut card) = self.get_card(id)? else {
                continue;
            };
            let Some(memory) = card.data.memory_state() else {
                continue;
            };
            // Anki: review cards only, and never suspended ones (buried cards are included).
            if card.ctype != CardType::Review || card.queue == CardQueue::Suspended {
                continue;
            }
            // Only cards with a usable revlog item are rescheduled (parity: a review card with a
            // state but no history keeps its interval), counted from the last graded review.
            let entries = self.get_revlog_for_card(card.id)?;
            let ignore_before = ignore_revlogs_before_ms(self, &config);
            if single_card_revlog_to_item(
                &fsrs,
                &entries,
                timing.next_day_at,
                config.historical_retention,
                ignore_before,
            )?
            .is_none()
            {
                continue;
            }
            let Some(last_review) = entries.iter().rev().find(|e| counts_as_last_review(e)) else {
                continue;
            };
            let desired_retention = self.card_desired_retention(&card, &config)?;
            let ideal = fsrs
                .inner()
                .next_interval(Some(memory.stability), desired_retention, 0);
            let fuzz = fuzz_factor(fuzz_seed(card.id, card.reps, self.fuzz_mode()));
            let max_interval = config.maximum_review_interval.max(1);
            // Anki fsrs/memory_state.rs:207-209: fuzz never goes below the previous interval.
            let min_interval =
                minimum_review_fuzz_interval(ideal, previous_interval(&entries), max_interval)
                    .max(1);
            let interval = with_review_fuzz(fuzz, ideal, min_interval, max_interval);
            let in_filtered = card.original_deck_id.0 != 0;
            let today = i64::from(timing.days_elapsed);
            let last_review_day = today - i64::from(days_elapsed(last_review, timing.next_day_at));
            let new_due = i32::try_from(last_review_day + i64::from(interval)).unwrap_or(i32::MAX);
            let original_interval = card.interval;
            card.interval = interval;
            if in_filtered && card.original_due != 0 {
                card.original_due = new_due;
            } else {
                card.due = new_due;
            }
            self.update_card(&card)?;
            let mut entry = RevlogEntry {
                card_id: card.id,
                button_chosen: 0,
                interval: i32::try_from(interval).unwrap_or(i32::MAX),
                last_interval: i32::try_from(original_interval).unwrap_or(i32::MAX),
                ease_factor: difficulty_revlog_factor(memory.difficulty),
                taken_millis: 0,
                review_kind: RevlogReviewKind::Rescheduled,
                ..RevlogEntry::default()
            };
            self.add_revlog_entry(&mut entry)?;
            count += 1;
        }
        Ok(count)
    }

    /// For each desired retention: average reviews and minutes per day, and cards memorised at
    /// the end, from the crate's simulator over the preset's cards (seeded).
    pub(crate) fn simulate_workload_inner(
        &mut self,
        request: &SimulateWorkloadRequest,
        job: &JobContext,
    ) -> Result<Vec<WorkloadPoint>> {
        let config = self
            .get_deck_config(request.preset_id)?
            .ok_or_else(|| AppError::not_found(format!("preset {} not found", request.preset_id)))?
            .inner;
        let params = fsrs::check_and_fill_parameters(if request.params.is_empty() {
            Fsrs::preset_params(&config)
        } else {
            &request.params
        })
        .map_err(|e| AppError::invalid_input(format!("FSRS: {e:?}")))?;
        let timing = self.timing_today()?;
        let today = i64::from(timing.days_elapsed);
        let ids = self.fsrs_scope_card_ids(&FsrsScope::Preset(request.preset_id))?;
        let deck_size = ids.len();
        let shared = Arc::new(params.clone());
        let mut existing = Vec::new();
        for id in ids {
            job.check_cancelled()?;
            let Some(card) = self.get_card(id)? else {
                continue;
            };
            let (Some(memory), CardType::Review) = (card.data.memory_state(), card.ctype) else {
                continue;
            };
            let due = (i64::from(card.due) - today) as f32;
            existing.push(fsrs::Card {
                id: card.id.0,
                difficulty: memory.difficulty,
                stability: memory.stability,
                last_date: due - card.interval as f32,
                due,
                interval: card.interval as f32,
                lapses: card.lapses,
                desired_retention: config.desired_retention,
                parameters: Arc::clone(&shared),
            });
        }
        let sim_config = SimulatorConfig {
            deck_size: deck_size.max(existing.len()),
            learn_span: usize::try_from(request.days_to_simulate.max(1)).unwrap_or(usize::MAX),
            max_ivl: config.maximum_review_interval as f32,
            learn_limit: usize::try_from(config.new_per_day).unwrap_or(usize::MAX),
            review_limit: usize::try_from(config.reviews_per_day).unwrap_or(usize::MAX),
            learning_step_count: config.learn_steps.len(),
            relearning_step_count: config.relearn_steps.len(),
            // Anki: from the collection setting (the crate default is `true`).
            new_cards_ignore_review_limit: self.get_bool(BoolKey::NewCardsIgnoreReviewLimit)?,
            // Anki: the UI passes the leech threshold when leeches are suspended.
            suspend_after_lapses: (config.leech_action == LeechAction::Suspend)
                .then_some(config.leech_threshold),
            ..SimulatorConfig::default()
        }
        .with_review_priority(review_priority_fn(config.review_order));
        let total = u32::try_from(request.desired_retentions.len()).unwrap_or(u32::MAX);
        let mut points = Vec::new();
        for (done, &desired_retention) in request.desired_retentions.iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                "fsrs.simulate",
                u32::try_from(done).unwrap_or(u32::MAX),
                Some(total),
            );
            let cards = existing
                .iter()
                .cloned()
                .map(|mut c| {
                    c.desired_retention = desired_retention;
                    c
                })
                .collect();
            let result = simulate(
                &sim_config,
                &params,
                desired_retention,
                Some(SIMULATOR_SEED),
                Some(cards),
            )
            .map_err(|e| AppError::invalid_input(format!("FSRS simulator: {e:?}")))?;
            let days = result.review_cnt_per_day.len().max(1) as f32;
            let reviews: usize = result
                .review_cnt_per_day
                .iter()
                .zip(&result.learn_cnt_per_day)
                .map(|(r, l)| r + l)
                .sum();
            points.push(WorkloadPoint {
                desired_retention,
                reviews_per_day: reviews as f32 / days,
                minutes_per_day: result.cost_per_day.iter().sum::<f32>() / days / 60.0,
                memorized: result.memorized_cnt_per_day.last().copied().unwrap_or(0.0),
            });
        }
        Ok(points)
    }
}

/// Anki's `review_order` → the simulator's review priority (lower is reviewed first; ties on
/// due day only). ANALYSIS §8.3, measured against Anki 26.09.4: Day / DayThenDeck / DeckThenDay
/// behave as lowest retrievability first; Ease / Interval / Retrievability orders map to the
/// matching card field; the other orders (Random, Added, ReverseAdded, RelativeOverdueness) give
/// the crate's own default (lowest difficulty first) in Anki's simulator, i.e. the same as
/// EaseDescending.
fn review_priority_fn(order: ReviewCardOrder) -> impl Fn(&fsrs::Card) -> i32 + Sync + Send {
    move |card: &fsrs::Card| match order {
        ReviewCardOrder::Day
        | ReviewCardOrder::DayThenDeck
        | ReviewCardOrder::DeckThenDay
        | ReviewCardOrder::RetrievabilityAscending => (card.retrievability() * 1000.0) as i32,
        ReviewCardOrder::RetrievabilityDescending => {
            ((card.retrievability() * 1000.0) as i32).saturating_neg()
        }
        ReviewCardOrder::IntervalsAscending => card.interval as i32,
        ReviewCardOrder::IntervalsDescending => (card.interval as i32).saturating_neg(),
        ReviewCardOrder::EaseAscending => ((card.difficulty * 100.0) as i32).saturating_neg(),
        ReviewCardOrder::EaseDescending
        | ReviewCardOrder::RelativeOverdueness
        | ReviewCardOrder::Random
        | ReviewCardOrder::Added
        | ReviewCardOrder::ReverseAdded => (card.difficulty * 100.0) as i32,
    }
}

#[cfg(test)]
mod tests;
