//! Deck options presets (ANALYSIS §3.6). Defaults must match `DEFAULT_DECK_CONFIG_INNER` exactly.
//!
//! Owner: core-storage (P01.05). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{DeckConfigId, DeckId, Usn};
use crate::ops::OpOutput;
use crate::time::TimestampSecs;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NewCardInsertOrder {
    Due,
    Random,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NewCardGatherPriority {
    Deck,
    DeckThenRandomNotes,
    LowestPosition,
    HighestPosition,
    RandomNotes,
    RandomCards,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NewCardSortOrder {
    Template,
    NoSort,
    TemplateThenRandom,
    RandomNoteThenTemplate,
    RandomCard,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ReviewCardOrder {
    Day,
    DayThenDeck,
    DeckThenDay,
    IntervalsAscending,
    IntervalsDescending,
    EaseAscending,
    EaseDescending,
    RetrievabilityAscending,
    RetrievabilityDescending,
    RelativeOverdueness,
    Random,
    Added,
    ReverseAdded,
}

/// How new or interday-learning cards mix with reviews.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ReviewMix {
    MixWithReviews,
    AfterReviews,
    BeforeReviews,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum LeechAction {
    Suspend,
    TagOnly,
}

/// Auto-advance action after the question timeout.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum QuestionAction {
    ShowAnswer,
    ShowReminder,
}

/// Auto-advance action after the answer timeout.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum AnswerAction {
    BuryCard,
    AnswerAgain,
    AnswerGood,
    AnswerHard,
    ShowReminder,
}

/// Every preset option (ANALYSIS §3.6). Steps are minutes; multipliers are factors.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckConfigInner {
    pub learn_steps: Vec<f32>,
    pub relearn_steps: Vec<f32>,
    pub new_per_day: u32,
    pub reviews_per_day: u32,
    pub new_per_day_minimum: u32,
    pub initial_ease: f32,
    pub easy_multiplier: f32,
    pub hard_multiplier: f32,
    pub lapse_multiplier: f32,
    pub interval_multiplier: f32,
    pub maximum_review_interval: u32,
    pub minimum_lapse_interval: u32,
    pub graduating_interval_good: u32,
    pub graduating_interval_easy: u32,
    pub new_card_insert_order: NewCardInsertOrder,
    pub new_card_gather_priority: NewCardGatherPriority,
    pub new_card_sort_order: NewCardSortOrder,
    pub review_order: ReviewCardOrder,
    pub new_mix: ReviewMix,
    pub interday_learning_mix: ReviewMix,
    pub leech_action: LeechAction,
    pub leech_threshold: u32,
    pub cap_answer_time_to_secs: u32,
    pub show_timer: bool,
    pub stop_timer_on_answer: bool,
    pub seconds_to_show_question: f32,
    pub seconds_to_show_answer: f32,
    pub question_action: QuestionAction,
    pub answer_action: AnswerAction,
    pub disable_autoplay: bool,
    pub wait_for_audio: bool,
    pub skip_question_when_replaying_answer: bool,
    pub bury_new: bool,
    pub bury_reviews: bool,
    pub bury_interday_learning: bool,
    pub desired_retention: f32,
    pub fsrs_params_4: Vec<f32>,
    pub fsrs_params_5: Vec<f32>,
    pub fsrs_params_6: Vec<f32>,
    pub historical_retention: f32,
    /// FSRS training cut-off date (`YYYY-MM-DD`), empty = none.
    pub ignore_revlogs_before_date: String,
    /// Search limiting the cards used for FSRS optimisation, empty = preset's decks.
    pub param_search: String,
    /// Per weekday (Mon..Sun) review load factor, 0.0–1.0.
    pub easy_days_percentages: Vec<f32>,
}

impl Default for DeckConfigInner {
    /// The exact defaults of ANALYSIS §3.6.
    fn default() -> Self {
        Self {
            learn_steps: vec![1.0, 10.0],
            relearn_steps: vec![10.0],
            new_per_day: 20,
            reviews_per_day: 200,
            new_per_day_minimum: 0,
            initial_ease: 2.5,
            easy_multiplier: 1.3,
            hard_multiplier: 1.2,
            lapse_multiplier: 0.0,
            interval_multiplier: 1.0,
            maximum_review_interval: 36_500,
            minimum_lapse_interval: 1,
            graduating_interval_good: 1,
            graduating_interval_easy: 4,
            new_card_insert_order: NewCardInsertOrder::Due,
            new_card_gather_priority: NewCardGatherPriority::Deck,
            new_card_sort_order: NewCardSortOrder::Template,
            review_order: ReviewCardOrder::Day,
            new_mix: ReviewMix::MixWithReviews,
            interday_learning_mix: ReviewMix::MixWithReviews,
            leech_action: LeechAction::TagOnly,
            leech_threshold: 8,
            cap_answer_time_to_secs: 60,
            show_timer: false,
            stop_timer_on_answer: false,
            seconds_to_show_question: 0.0,
            seconds_to_show_answer: 0.0,
            question_action: QuestionAction::ShowAnswer,
            answer_action: AnswerAction::BuryCard,
            disable_autoplay: false,
            wait_for_audio: true,
            skip_question_when_replaying_answer: false,
            bury_new: false,
            bury_reviews: false,
            bury_interday_learning: false,
            desired_retention: 0.9,
            fsrs_params_4: Vec::new(),
            fsrs_params_5: Vec::new(),
            fsrs_params_6: Vec::new(),
            historical_retention: 0.9,
            ignore_revlogs_before_date: String::new(),
            param_search: String::new(),
            easy_days_percentages: vec![1.0; 7],
        }
    }
}

/// A preset row.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckConfig {
    pub id: DeckConfigId,
    pub name: String,
    pub mtime: TimestampSecs,
    pub usn: Usn,
    pub inner: DeckConfigInner,
}

/// A preset plus how many decks use it (deck options screen).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckConfigWithUse {
    pub config: DeckConfig,
    pub use_count: u32,
}

impl Collection {
    /// A preset by id.
    pub fn get_deck_config(&self, id: DeckConfigId) -> Result<Option<DeckConfig>> {
        crate::stub!("P01.05", id)
    }

    /// All presets with use counts.
    pub fn get_deck_configs(&self) -> Result<Vec<DeckConfigWithUse>> {
        crate::stub!("P01.05")
    }

    /// Adds a preset (defaults if `inner` is `None`).
    pub fn add_deck_config(
        &mut self,
        name: &str,
        inner: Option<DeckConfigInner>,
    ) -> Result<OpOutput<DeckConfigId>> {
        crate::stub!("P01.05", name, inner)
    }

    /// Saves a preset.
    pub fn update_deck_config(&mut self, config: DeckConfig) -> Result<OpOutput<()>> {
        crate::stub!("P01.05", config)
    }

    /// Removes a preset; its decks fall back to preset 1. Preset 1 → `InvalidInput`.
    pub fn remove_deck_config(&mut self, id: DeckConfigId) -> Result<OpOutput<()>> {
        crate::stub!("P01.05", id)
    }

    /// The preset governing `deck_id` (filtered decks resolve via the card's home deck → pass it).
    pub fn config_for_deck(&self, deck_id: DeckId) -> Result<DeckConfig> {
        crate::stub!("P01.05", deck_id)
    }
}
