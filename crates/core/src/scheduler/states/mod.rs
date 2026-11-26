//! Card scheduling states (ANALYSIS §5 RULE). `next_states` is a pure function: all four
//! outcomes are computed before the user answers.
//!
//! Owner: scheduler (P03.02–P03.06; FSRS paths P04.01). Contract: master. Internal helpers
//! (`StateContext`, learning steps, `IntervalKind`) are the owner's to design.

use serde::{Deserialize, Serialize};

use crate::cards::FsrsMemoryState;
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::CardId;

pub(crate) mod card_state;
pub(crate) mod context;
pub(crate) mod filtered;
pub(crate) mod interval_kind;
pub(crate) mod learning;
pub(crate) mod new;
pub(crate) mod relearning;
pub(crate) mod review;
pub(crate) mod steps;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NewState {
    /// Position in the new-card order.
    pub position: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LearnState {
    pub remaining_steps: u32,
    pub scheduled_secs: u32,
    pub elapsed_secs: u32,
    pub memory_state: Option<FsrsMemoryState>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReviewState {
    pub scheduled_days: u32,
    pub elapsed_days: u32,
    pub ease_factor: f32,
    pub lapses: u32,
    pub leeched: bool,
    pub memory_state: Option<FsrsMemoryState>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RelearnState {
    pub learning: LearnState,
    pub review: ReviewState,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NormalState {
    New(NewState),
    Learning(LearnState),
    Review(ReviewState),
    Relearning(RelearnState),
}

/// Filtered deck without rescheduling (ANALYSIS §18).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PreviewState {
    pub scheduled_secs: u32,
    /// Return to the home deck when answered.
    pub finished: bool,
}

/// Filtered deck with rescheduling: wraps the normal state (early-review aware).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReschedulingFilterState {
    pub original_state: NormalState,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FilteredState {
    Preview(PreviewState),
    Rescheduling(ReschedulingFilterState),
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CardState {
    Normal(NormalState),
    Filtered(FilteredState),
}

/// The current state and the outcome of each button.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SchedulingStates {
    pub current: CardState,
    pub again: CardState,
    pub hard: CardState,
    pub good: CardState,
    pub easy: CardState,
}

/// Answer buttons.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Rating {
    Again = 1,
    Hard = 2,
    Good = 3,
    Easy = 4,
}

fn learn_card_state(state: LearnState) -> CardState {
    CardState::Normal(NormalState::Learning(state))
}

fn review_card_state(state: ReviewState) -> CardState {
    CardState::Normal(NormalState::Review(state))
}

fn relearn_card_state(state: RelearnState) -> CardState {
    CardState::Normal(NormalState::Relearning(state))
}

impl Collection {
    /// The card's current state and the four outcomes (fuzz seeded by card id + reps).
    ///
    /// Anki's `get_scheduling_states`: card → current deck + home preset → `StateContext` →
    /// current state at today's timing → `next_states`. Missing card or deck → `NotFound`.
    pub fn get_scheduling_states(&mut self, card_id: CardId) -> Result<SchedulingStates> {
        let card = self
            .get_card(card_id)?
            .ok_or_else(|| AppError::not_found(format!("card {card_id} not found")))?;
        let timing = self.timing_today()?;
        let mut inputs = self.card_scheduling_inputs(&card)?;
        inputs.load_balancer = self.load_balancer_for(&card)?;
        let ctx = inputs.state_context(&card);
        Ok(card_state::current_state(&card, &timing, &ctx).next_states(&ctx))
    }

    /// Seconds until each button's outcome is due again (Again, Hard, Good, Easy), for button
    /// labels. Days are converted with the study-day rules. The UI formats, never computes.
    ///
    /// A delay that reaches the next rollover counts as whole days (`maybe_as_days`); a day is
    /// 86 400 s (Anki's `describe_next_states`).
    pub fn answer_button_intervals_secs(&self, states: &SchedulingStates) -> Result<[u32; 4]> {
        let secs_until_rollover = self.timing_today()?.secs_until_rollover();
        Ok(
            [states.again, states.hard, states.good, states.easy].map(|state| {
                state
                    .interval_kind()
                    .maybe_as_days(secs_until_rollover)
                    .as_seconds()
            }),
        )
    }
}

#[cfg(test)]
mod tests;
