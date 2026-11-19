//! Card scheduling states (ANALYSIS §5 RULE). `next_states` is a pure function: all four
//! outcomes are computed before the user answers.
//!
//! Owner: scheduler (P03.02–P03.06; FSRS paths P04.01). Contract: master. Internal helpers
//! (`StateContext`, learning steps, `IntervalKind`) are the owner's to design.

use serde::{Deserialize, Serialize};

use crate::cards::FsrsMemoryState;
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::CardId;

pub(crate) mod card_state;
pub(crate) mod context;
pub(crate) mod interval_kind;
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

impl Collection {
    /// The card's current state and the four outcomes (fuzz seeded by card id + reps).
    pub fn get_scheduling_states(&mut self, card_id: CardId) -> Result<SchedulingStates> {
        crate::stub!("P03.06", card_id)
    }

    /// Seconds until each button's outcome is due again (Again, Hard, Good, Easy), for button
    /// labels. Days are converted with the study-day rules. The UI formats, never computes.
    pub fn answer_button_intervals_secs(&self, states: &SchedulingStates) -> Result<[u32; 4]> {
        crate::stub!("P03.06", states)
    }
}
