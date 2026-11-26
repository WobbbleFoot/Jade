//! Per-deck retention, rescheduling after a parameter/retention change and the workload
//! simulator (ANALYSIS §8.3 RULE). Port of Anki's `reschedule_cards_as_new_fsrs`-style
//! rescheduling (revlog kind 5) and `simulate_workload` over the crate's simulator.

use std::sync::Arc;

use fsrs::{SimulatorConfig, simulate};

use super::model::{Fsrs, difficulty_revlog_factor};
use super::{FsrsScope, SimulateWorkloadRequest, WorkloadPoint};
use crate::cards::{Card, CardType};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::deckconfig::DeckConfigInner;
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::DeckConfigId;
use crate::progress::JobContext;
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::scheduler::fuzz::{fuzz_factor, fuzz_seed, with_review_fuzz};

/// Fixed simulator seed: the options screen shows the same curve for the same inputs.
const SIMULATOR_SEED: u64 = 42;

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
            if card.ctype != CardType::Review {
                continue;
            }
            let desired_retention = self.card_desired_retention(&card, &config)?;
            let ideal = fsrs
                .inner()
                .next_interval(Some(memory.stability), desired_retention, 0);
            let fuzz = fuzz_factor(fuzz_seed(card.id, card.reps, self.fuzz_mode()));
            let interval = with_review_fuzz(fuzz, ideal, 1, config.maximum_review_interval.max(1));
            let in_filtered = card.original_deck_id.0 != 0;
            let due = if in_filtered && card.original_due != 0 {
                card.original_due
            } else {
                card.due
            };
            let today = i64::from(timing.days_elapsed);
            let last_review_day = match card.data.last_review_time {
                Some(lrt) => today - (timing.next_day_at.0 - lrt.0).max(0) / 86_400,
                None => i64::from(due) - i64::from(card.interval),
            };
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
            ..SimulatorConfig::default()
        };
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

#[cfg(test)]
mod tests;
