//! FSRS-6 via the pinned `fsrs =6.6.2` crate (ANALYSIS §8 RULE, ADR-0011).
//!
//! Owner: scheduler (P04.01–P04.05). Contract: master.

#[cfg(test)]
mod history_parity_tests;
pub(crate) mod inputs;
pub(crate) mod memory_state;
pub(crate) mod model;
pub(crate) mod params;
#[cfg(test)]
mod parity_tests;
#[cfg(test)]
mod progress_label_tests;
pub(crate) mod reschedule;
pub(crate) mod rescheduler;
pub(crate) mod retrievability;

use serde::{Deserialize, Serialize};

use std::collections::HashMap;
use std::collections::hash_map::Entry;

use model::Fsrs;

use crate::cards::{Card, CardType, FsrsMemoryState};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::deckconfig::DeckConfig;
use crate::decks::DeckKind;
use crate::error::Result;
use crate::ids::{CardId, DeckConfigId, DeckId};
use crate::ops::{Op, OpOutput};
use crate::progress::JobContext;
use crate::revlog::RevlogReviewKind;
use crate::scheduler::answering::round_to_places;
use crate::search::SearchOrder;
use crate::time::TimestampSecs;

/// Progress labels of the FSRS jobs: i18n keys the options UI resolves
/// (`app/src/features/options/fsrsStrings.ts` PROGRESS_KEYS, after the `progress.` prefix).
pub mod progress_label {
    /// Memory states being recomputed.
    pub const RECOMPUTING: &str = "progress.fsrsRecomputing";
    /// Parameters being trained.
    pub const OPTIMIZING: &str = "progress.fsrsOptimizing";
    /// Parameters being evaluated.
    pub const EVALUATING: &str = "progress.fsrsEvaluating";
    /// The review history being read into training items.
    pub const GATHERING: &str = "progress.fsrsGathering";
    /// The workload simulator running.
    pub const SIMULATING: &str = "progress.fsrsSimulating";
    /// Cards being rescheduled after a parameter or retention change.
    pub const RESCHEDULING: &str = "progress.fsrsRescheduling";
}

impl Collection {
    /// The preset that schedules `card`: its home deck's (filtered decks use `odid`).
    fn home_config(&self, card: &Card) -> Result<DeckConfig> {
        let deck = if card.original_deck_id.0 != 0 {
            card.original_deck_id
        } else {
            card.deck_id
        };
        self.config_for_deck(deck)
    }

    /// The scope's card ids: a preset's normal decks (and cards filtered out of them), or a
    /// search.
    fn fsrs_scope_card_ids(&mut self, scope: &FsrsScope) -> Result<Vec<CardId>> {
        match scope {
            FsrsScope::Search(search) => self.search_cards(search, SearchOrder::None),
            FsrsScope::Preset(preset) => {
                let ids: Vec<DeckId> = self
                    .get_all_decks()?
                    .into_iter()
                    .filter(|d| matches!(&d.kind, DeckKind::Normal(n) if n.config_id == *preset))
                    .map(|d| d.id)
                    .collect();
                if ids.is_empty() {
                    return Ok(Vec::new());
                }
                self.fsrs_scope_card_ids(&FsrsScope::of_decks(&ids))
            }
        }
    }

    /// Anki `update_memory_state`: with FSRS on, every card in scope gets its state from its
    /// history (SM-2 fallback; new cards none), plus `decay` and a missing `lrt`; with FSRS
    /// off, states are cleared. Returns the number of cards written.
    fn recompute_memory_states_inner(
        &mut self,
        scope: &FsrsScope,
        job: &JobContext,
    ) -> Result<u32> {
        let enabled = self.get_bool(BoolKey::Fsrs)?;
        let ids = self.fsrs_scope_card_ids(scope)?;
        let total = u32::try_from(ids.len()).unwrap_or(u32::MAX);
        let mut models: HashMap<DeckConfigId, (DeckConfig, Fsrs)> = HashMap::new();
        let mut written = 0u32;
        for (done, id) in ids.into_iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                progress_label::RECOMPUTING,
                u32::try_from(done).unwrap_or(u32::MAX),
                Some(total),
            );
            let Some(mut card) = self.get_card(id)? else {
                continue;
            };
            let before = card.data.clone();
            if enabled {
                let config = self.home_config(&card)?;
                let (config, fsrs) = match models.entry(config.id) {
                    Entry::Occupied(e) => e.into_mut(),
                    Entry::Vacant(e) => {
                        let fsrs = Fsrs::new(Fsrs::preset_params(&config.inner))?;
                        e.insert((config, fsrs))
                    }
                };
                // Anki's update path leaves new cards stateless, even with revlog history
                // (e.g. a forgotten card; parity-checked against 26.09.4).
                let state = if card.ctype == CardType::New {
                    None
                } else {
                    self.compute_memory_state(&card, &config.inner, fsrs)?
                };
                // Anki `update_memory_state_for_itemless_cards` (rslib scheduler/fsrs/
                // memory_state.rs:284-300, closure :166-176): a non-new card whose revlog
                // yields no FSRS item (e.g. Manual-only) keeps no state but gets `dr` and
                // `decay`; a card with no revlog rows is never touched.
                let itemless = state.is_none()
                    && card.ctype != CardType::New
                    && !self.get_revlog_for_card(card.id)?.is_empty();
                if state.is_none() && card.ctype != CardType::New && !itemless {
                    continue;
                }
                card.data.fsrs_stability = state.map(|m| round_to_places(m.stability, 4));
                card.data.fsrs_difficulty = state.map(|m| round_to_places(m.difficulty, 3));
                // Anki stores `dr` and `decay` together (rslib/src/scheduler/fsrs/
                // memory_state.rs:139-154, :396-402), rounded as written
                // (rslib/src/storage/card/data.rs:93-112) so an unchanged card isn't rewritten.
                let stores_dr = state.is_some() || itemless;
                card.data.fsrs_desired_retention = if stores_dr {
                    Some(round_to_places(
                        self.card_desired_retention(&card, &config.inner)?,
                        2,
                    ))
                } else {
                    None
                };
                card.data.fsrs_decay = stores_dr.then(|| round_to_places(fsrs.decay(), 3));
                if state.is_some() && card.data.last_review_time.is_none() {
                    card.data.last_review_time = self.last_answer_time(&card)?;
                }
            } else {
                card.data.fsrs_stability = None;
                card.data.fsrs_difficulty = None;
                // Anki `clear_fsrs_data` (rslib/src/card/mod.rs:194-198).
                card.data.fsrs_desired_retention = None;
                card.data.fsrs_decay = None;
            }
            if card.data != before {
                self.update_card(&card)?;
                written += 1;
            }
        }
        job.report(progress_label::RECOMPUTING, total, Some(total));
        Ok(written)
    }

    /// Time of the card's latest graded answer (not Manual/Rescheduled).
    fn last_answer_time(&self, card: &Card) -> Result<Option<TimestampSecs>> {
        Ok(self
            .get_revlog_for_card(card.id)?
            .iter()
            .filter(|e| {
                (1..=4).contains(&e.button_chosen)
                    && !matches!(
                        e.review_kind,
                        RevlogReviewKind::Manual | RevlogReviewKind::Rescheduled
                    )
            })
            .map(|e| TimestampSecs(e.id.0 / 1000))
            .max())
    }
}

/// FSRS-6 default parameters (ANALYSIS §8.2).
pub const DEFAULT_PARAMS: [f32; 21] = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835,
    0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];

/// Which cards to train on / recompute.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FsrsScope {
    /// Cards in decks using this preset.
    Preset(DeckConfigId),
    /// Cards matching a search.
    Search(String),
}

impl FsrsScope {
    /// The cards of these decks, not of their subdecks, wherever a filtered deck holds them now
    /// (Anki `DeckIdsWithoutChildren`, rslib/src/deckconfig/update.rs:305-307).
    pub(crate) fn of_decks(ids: &[DeckId]) -> Self {
        let ids: Vec<String> = ids.iter().map(|id| id.0.to_string()).collect();
        Self::Search(format!("did:{}", ids.join(",")))
    }
}

/// What FSRS reads for a normal deck's cards: Anki compares these before and after a Deck
/// Options save (rslib/src/deckconfig/update.rs:235-240, 254-262).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckFsrsInputs {
    pub deck_id: DeckId,
    /// The preset's parameters (its newest non-empty set).
    pub params: Vec<f32>,
    /// The deck's own desired retention, else its preset's.
    pub desired_retention: f32,
    /// The preset's Easy Days.
    pub easy_days_percentages: Vec<f32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ComputeParamsResponse {
    /// Trained parameters (defaults when there is not enough data).
    pub params: Vec<f32>,
    /// Review items used.
    pub fsrs_items: u32,
    /// True if defaults were returned for lack of data.
    pub not_enough_data: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FsrsEvaluation {
    pub log_loss: f32,
    pub rmse_bins: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SimulateWorkloadRequest {
    pub preset_id: DeckConfigId,
    pub params: Vec<f32>,
    /// Retentions to simulate (e.g. 0.70..0.97).
    pub desired_retentions: Vec<f32>,
    pub days_to_simulate: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct WorkloadPoint {
    pub desired_retention: f32,
    /// Average reviews per day.
    pub reviews_per_day: f32,
    /// Average minutes per day.
    pub minutes_per_day: f32,
    /// Cards memorised at the end.
    pub memorized: f32,
}

impl Collection {
    /// The card's memory state (stored, or derived from history/SM-2 when missing).
    ///
    /// A card without a stored state gets one from its revlog, else from its SM-2 ease and
    /// interval (ANALYSIS §8.3); new cards and cards with interval 0 have none. `None` when
    /// FSRS is off.
    pub fn memory_state_for_card(&mut self, card: &Card) -> Result<Option<FsrsMemoryState>> {
        if !self.get_bool(BoolKey::Fsrs)? {
            return Ok(None);
        }
        if let Some(state) = card.data.memory_state() {
            return Ok(Some(state));
        }
        let config = self.home_config(card)?;
        let fsrs = Fsrs::new(Fsrs::preset_params(&config.inner))?;
        self.memory_state_with_sm2_fallback(card, &config.inner, &fsrs)
    }

    /// Probability of recall now (FSRS cards only).
    pub fn current_retrievability(&self, card: &Card) -> Result<Option<f32>> {
        self.card_retrievability(card)
    }

    /// Recomputes memory states for the scope (after enabling FSRS or changing params).
    pub fn recompute_memory_states(
        &mut self,
        scope: FsrsScope,
        job: &JobContext,
    ) -> Result<OpOutput<u32>> {
        self.transact(Op::UpdateMemoryStates, |col| {
            col.recompute_memory_states_inner(&scope, job)
        })
    }

    /// Trains parameters on the scope's revlog; does not save them.
    pub fn compute_fsrs_params(
        &mut self,
        scope: FsrsScope,
        ignore_before: Option<String>,
        job: &JobContext,
    ) -> Result<ComputeParamsResponse> {
        self.compute_fsrs_params_inner(&scope, ignore_before.as_deref(), job)
    }

    /// Log loss and RMSE of `params` on the scope's history.
    pub fn evaluate_fsrs_params(
        &mut self,
        scope: FsrsScope,
        params: Vec<f32>,
        job: &JobContext,
    ) -> Result<FsrsEvaluation> {
        self.evaluate_fsrs_params_inner(&scope, &params, None, job)
    }

    /// Like [`Self::evaluate_fsrs_params`], with the request's `ignore_revlogs_before` date
    /// ("YYYY-MM-DD") overriding the preset's, as in Anki's evaluate request.
    pub fn evaluate_fsrs_params_with_cutoff(
        &mut self,
        scope: FsrsScope,
        params: Vec<f32>,
        ignore_before: Option<String>,
        job: &JobContext,
    ) -> Result<FsrsEvaluation> {
        self.evaluate_fsrs_params_inner(&scope, &params, ignore_before.as_deref(), job)
    }

    /// Reschedules the preset's cards after a parameter/retention change (revlog kind 5).
    pub fn reschedule_cards_on_change(
        &mut self,
        preset_id: DeckConfigId,
        job: &JobContext,
    ) -> Result<OpOutput<u32>> {
        self.transact(Op::RescheduleCards, |col| {
            col.reschedule_cards_on_change_inner(preset_id, job)
        })
    }

    /// What FSRS reads now for every normal deck, to hand to
    /// [`Self::reschedule_changed_decks`] after a save.
    pub fn deck_fsrs_inputs(&self) -> Result<Vec<DeckFsrsInputs>> {
        self.deck_fsrs_inputs_inner()
    }

    /// Reschedules the cards of the decks whose inputs are no longer as in `before` (subdecks
    /// only if their own changed), after finishing any pending recompute so the new parameters
    /// count (Anki rslib/src/deckconfig/update.rs:254-316). One op; no changed deck or FSRS off
    /// writes nothing. Returns the number of cards rescheduled.
    pub fn reschedule_changed_decks(
        &mut self,
        before: &[DeckFsrsInputs],
        job: &JobContext,
    ) -> Result<OpOutput<u32>> {
        self.reschedule_changed_decks_inner(before, job)
    }

    /// Workload simulation for the options screen.
    pub fn simulate_workload(
        &mut self,
        request: SimulateWorkloadRequest,
        job: &JobContext,
    ) -> Result<Vec<WorkloadPoint>> {
        self.simulate_workload_inner(&request, job)
    }
}
