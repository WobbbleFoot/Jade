//! FSRS-6 via the pinned `fsrs =6.6.2` crate (ANALYSIS §8 RULE, ADR-0011).
//!
//! Owner: scheduler (P04.01–P04.05). Contract: master.

pub(crate) mod model;

use serde::{Deserialize, Serialize};

use crate::cards::{Card, FsrsMemoryState};
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::DeckConfigId;
use crate::ops::OpOutput;
use crate::progress::JobContext;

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
    /// P04.01: the stored `s`/`d`; P04.02 adds the history / SM-2 fallback.
    pub fn memory_state_for_card(&mut self, card: &Card) -> Result<Option<FsrsMemoryState>> {
        Ok(card.data.memory_state())
    }

    /// Probability of recall now (FSRS cards only).
    pub fn current_retrievability(&self, card: &Card) -> Result<Option<f32>> {
        crate::stub!("P04.04", card)
    }

    /// Recomputes memory states for the scope (after enabling FSRS or changing params).
    pub fn recompute_memory_states(
        &mut self,
        scope: FsrsScope,
        job: &JobContext,
    ) -> Result<OpOutput<u32>> {
        crate::stub!("P04.02", scope, job)
    }

    /// Trains parameters on the scope's revlog; does not save them.
    pub fn compute_fsrs_params(
        &mut self,
        scope: FsrsScope,
        ignore_before: Option<String>,
        job: &JobContext,
    ) -> Result<ComputeParamsResponse> {
        crate::stub!("P04.03", scope, ignore_before, job)
    }

    /// Log loss and RMSE of `params` on the scope's history.
    pub fn evaluate_fsrs_params(
        &mut self,
        scope: FsrsScope,
        params: Vec<f32>,
        job: &JobContext,
    ) -> Result<FsrsEvaluation> {
        crate::stub!("P04.03", scope, params, job)
    }

    /// Reschedules the preset's cards after a parameter/retention change (revlog kind 5).
    pub fn reschedule_cards_on_change(
        &mut self,
        preset_id: DeckConfigId,
        job: &JobContext,
    ) -> Result<OpOutput<u32>> {
        crate::stub!("P04.04", preset_id, job)
    }

    /// Workload simulation for the options screen.
    pub fn simulate_workload(
        &mut self,
        request: SimulateWorkloadRequest,
        job: &JobContext,
    ) -> Result<Vec<WorkloadPoint>> {
        crate::stub!("P04.04", request, job)
    }
}
