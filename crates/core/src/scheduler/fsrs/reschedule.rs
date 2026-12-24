//! Per-deck retention, rescheduling after a parameter/retention change and the workload
//! simulator (ANALYSIS §8.3 RULE). Port of Anki's `reschedule_cards_as_new_fsrs`-style
//! rescheduling (revlog kind 5) and `simulate_workload` over the crate's simulator.

use std::sync::Arc;

use fsrs::{SimulatorConfig, simulate};

use super::memory_state::{days_elapsed, ignore_revlogs_before_ms, single_card_revlog_to_item};
use super::model::Fsrs;
use super::{FsrsScope, SimulateWorkloadRequest, WorkloadPoint, progress_label};
use crate::cards::{Card, CardQueue, CardType};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::deckconfig::{DeckConfig, DeckConfigInner, LeechAction, ReviewCardOrder};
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

/// What rescheduling needs from a card's revlog: port of Anki's `LastRevlogInfo` /
/// `get_last_revlog_info` (fsrs/memory_state.rs:465-510), one pass over the rows in order.
#[derive(Debug, Default, Clone, Copy)]
struct LastRevlogInfo<'a> {
    /// The last graded review (Anki keeps its time): the new due counts from its day. A reset
    /// clears it.
    last_review: Option<&'a RevlogEntry>,
    /// The interval before that review (its `lastIvl` when above Again and ≥ 0): the reschedule
    /// fuzz minimum. A reset or an Again answer clears it.
    previous_interval: Option<u32>,
}

/// Port of Anki's `get_last_revlog_info` for one card's rows (ANALYSIS §8.3). Anki uses one
/// predicate, `has_rating_and_affects_scheduling` (button > 0, not cram), for both fields. We
/// keep our stricter last-review rule (button 1-4, not Manual / Rescheduled), as
/// `reviews_for_fsrs` does: the two only differ on malformed rows (FSRS-MALFORMED-ROWS), and a
/// card with such a row after its last real review has no FSRS item, so it is never rescheduled.
fn last_revlog_info(entries: &[RevlogEntry]) -> LastRevlogInfo<'_> {
    let mut info = LastRevlogInfo::default();
    for e in entries {
        let cram = e.review_kind == RevlogReviewKind::Filtered && e.ease_factor == 0;
        if e.button_chosen > 0 && !cram {
            if (1..=4).contains(&e.button_chosen)
                && !matches!(
                    e.review_kind,
                    RevlogReviewKind::Manual | RevlogReviewKind::Rescheduled
                )
            {
                info.last_review = Some(e);
            }
            info.previous_interval = (e.last_interval >= 0 && e.button_chosen > 1)
                .then(|| u32::try_from(e.last_interval).unwrap_or(0));
        } else if e.review_kind == RevlogReviewKind::Manual && e.ease_factor == 0 {
            info = LastRevlogInfo::default();
        }
    }
    info
}

/// The reschedule fuzz minimum's previous interval (`None` reads as 0); see `last_revlog_info`.
#[cfg(test)]
fn previous_interval(entries: &[RevlogEntry]) -> u32 {
    last_revlog_info(entries).previous_interval.unwrap_or(0)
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
    /// and a Rescheduled revlog row (kind 5). With the load balancer on, the interval is the
    /// reschedule balancer's pick inside the fuzz range (Anki fsrs/memory_state.rs:157-162,
    /// 212-237), card by card in ascending card id order. No-op when FSRS is off. Returns the
    /// count.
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
            .ok_or_else(|| AppError::not_found(format!("preset {preset} not found")))?;
        self.reschedule_scope(config, &FsrsScope::Preset(preset), job)
    }

    /// [`Self::reschedule_cards_on_change_inner`] for cards of `scope`, all in decks of preset
    /// `config`. FSRS must be on.
    pub(super) fn reschedule_scope(
        &mut self,
        config: DeckConfig,
        scope: &FsrsScope,
        job: &JobContext,
    ) -> Result<u32> {
        let preset = config.id;
        let config = config.inner;
        let fsrs = Fsrs::new(Fsrs::preset_params(&config))?;
        let timing = self.timing_today()?;
        let mut ids = self.fsrs_scope_card_ids(scope)?;
        // Anki walks the cards in card id order (its revlog query is grouped by card id), and
        // with the load balancer each card sees the earlier cards' new dues.
        ids.sort_unstable();
        let mut rescheduler = if self.get_bool(BoolKey::LoadBalancerEnabled)? {
            Some(self.rescheduler()?)
        } else {
            None
        };
        let total = u32::try_from(ids.len()).unwrap_or(u32::MAX);
        let mut count = 0u32;
        for (done, id) in ids.into_iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                progress_label::RESCHEDULING,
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
            let ignore_before = ignore_revlogs_before_ms(self, &config.ignore_revlogs_before_date);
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
            let info = last_revlog_info(&entries);
            let Some(last_review) = info.last_review else {
                continue;
            };
            let desired_retention = self.card_desired_retention(&card, &config)?;
            let ideal = fsrs
                .inner()
                .next_interval(Some(memory.stability), desired_retention, 0);
            // Anki `get_fuzz_seed(card, true)` (answering/mod.rs:672-682): the seed of the answer
            // that set the current interval, `reps − 1`. Computed once for the whole card.
            let seed = fuzz_seed(card.id, card.reps.saturating_sub(1), self.fuzz_mode());
            let fuzz = fuzz_factor(seed);
            let max_interval = config.maximum_review_interval.max(1);
            // Anki fsrs/memory_state.rs:207-209: fuzz never goes below the previous interval.
            let min_interval = minimum_review_fuzz_interval(
                ideal,
                info.previous_interval.unwrap_or(0),
                max_interval,
            )
            .max(1);
            let elapsed = days_elapsed(last_review, timing.next_day_at);
            // Anki: the balancer's pick, else plain fuzz (overdue past the range, fuzz off, ...).
            let interval = rescheduler
                .as_ref()
                .and_then(|r| {
                    r.find_interval(ideal, min_interval, max_interval, elapsed, preset, seed)
                })
                .unwrap_or_else(|| with_review_fuzz(fuzz, ideal, min_interval, max_interval));
            let today = i64::from(timing.days_elapsed);
            let last_review_day = today - i64::from(elapsed);
            let new_due = i32::try_from(last_review_day + i64::from(interval)).unwrap_or(i32::MAX);
            let original_interval = card.interval;
            card.interval = interval;
            // Anki memory_state.rs:231-235: a set original due takes the new due, with no
            // original-deck check.
            let due = if card.original_due != 0 {
                &mut card.original_due
            } else {
                &mut card.due
            };
            // Anki `update_due_cnt_per_day`: later cards see this card's move.
            if let Some(r) = rescheduler.as_mut() {
                r.update_due(*due, new_due, preset);
            }
            *due = new_due;
            self.update_card(&card)?;
            // Anki `log_rescheduled_review` (rslib/src/revlog/mod.rs:145-153): kind Rescheduled.
            self.log_scheduled_review(&card, original_interval, RevlogReviewKind::Rescheduled)?;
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
        let params = Fsrs::new(if request.params.is_empty() {
            Fsrs::preset_params(&config)
        } else {
            &request.params
        })?
        .clipped_params();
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
                // The model's own ranges (fsrs-6.6.2 simulation.rs `S_MIN`, `S_MAX`, `D_MIN`,
                // `D_MAX`): the simulator divides by the stability.
                difficulty: memory.difficulty.clamp(1.0, 10.0),
                stability: memory.stability.clamp(0.001, 36_500.0),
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
            max_ivl: config.maximum_review_interval.max(1) as f32,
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
                progress_label::SIMULATING,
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
