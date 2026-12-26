//! Deck options presets (ANALYSIS §3.6). Defaults must match `DEFAULT_DECK_CONFIG_INNER` exactly.
//!
//! Owner: core-storage (P01.05). Contract: master.

use serde::{Deserialize, Serialize};

pub(crate) mod fsrs_pending;
mod save;
mod update;

pub use save::{DeckOptionsSave, PresetSave};

pub(crate) use update::DESIRED_RETENTION_RANGE;

use crate::collection::Collection;
use crate::decks::DeckKind;
use crate::edits::apply_edits;
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId, Usn};
use crate::ops::{Op, OpChanges, OpOutput};
use crate::scheduler::fsrs::model::Fsrs;
use crate::scheduler::states::review::INITIAL_EASE_FACTOR;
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
            initial_ease: INITIAL_EASE_FACTOR,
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

impl DeckConfig {
    /// The preset for the UI: a name past the length limit is shortened (NAME-CAP), and FSRS-6
    /// parameters it doesn't have are the older set scheduling uses instead (Anki
    /// rslib/src/deckconfig/update.rs:96-106). Saving it back keeps the real name and the older set.
    pub fn shown(mut self) -> Self {
        let used = Fsrs::preset_params(&self.inner);
        if !used.is_empty() {
            self.inner.fsrs_params_6 = used.to_vec();
        }
        if let Some(cut) = crate::limits::cut_name(&self.name) {
            self.name = cut;
        }
        self
    }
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
        self.storage.get_deck_config(id)
    }

    /// All presets with use counts.
    ///
    /// Ordered by name (unicase). `use_count` = normal decks linked to the preset.
    pub fn get_deck_configs(&self) -> Result<Vec<DeckConfigWithUse>> {
        let counts = self.deck_config_use_counts()?;
        Ok(self
            .storage
            .get_all_deck_configs()?
            .into_iter()
            .map(|config| DeckConfigWithUse {
                use_count: counts.get(&config.id).copied().unwrap_or(0),
                config,
            })
            .collect())
    }

    /// Adds a preset (defaults if `inner` is `None`).
    ///
    /// The name is trimmed and must not be empty; names need not be unique (as in Anki).
    pub fn add_deck_config(
        &mut self,
        name: &str,
        inner: Option<DeckConfigInner>,
    ) -> Result<OpOutput<DeckConfigId>> {
        let name = update::validated_name(name, None)?;
        let inner = inner.unwrap_or_default();
        update::validate_inner(&inner)?;
        self.transact_reporting(Op::AddDeckConfig, |col| {
            let id = col.add_deck_config_inner(name, inner)?;
            Ok((id, update::preset_changes(false)))
        })
    }

    /// Saves a preset.
    ///
    /// `mtime`/`usn` are stamped here; an unchanged name and options is a no-op. Unknown id →
    /// `NotFound`; empty name or non-finite numbers → `InvalidInput`.
    pub fn update_deck_config(&mut self, config: DeckConfig) -> Result<OpOutput<()>> {
        let original = self.require_deck_config(config.id)?;
        let name = update::validated_name(&config.name, Some(&original.name))?;
        update::validate_inner(&config.inner)?;
        self.transact_reporting(Op::UpdateDeckConfig, |col| {
            let changed = col.update_deck_config_inner(&original, name, config.inner)?;
            let changes = if changed {
                update::preset_changes(true)
            } else {
                OpChanges::none()
            };
            Ok(((), changes))
        })
    }

    /// [`Self::update_deck_config`] for a screen that read the preset as `base` a while ago: only
    /// what `config` changed from `base` is saved. An option undone, synced or changed in another
    /// window meanwhile stays. Anki has no such case: its Deck Options block every other window.
    pub fn save_deck_config_edits(
        &mut self,
        config: DeckConfig,
        base: &DeckConfig,
    ) -> Result<OpOutput<()>> {
        let current = self.with_deck_config_edits(config, base)?;
        self.update_deck_config(current)
    }

    /// The stored preset with what `config` changed from `base`.
    fn with_deck_config_edits(
        &self,
        mut config: DeckConfig,
        base: &DeckConfig,
    ) -> Result<DeckConfig> {
        if config.id != base.id {
            return Err(AppError::invalid_input(
                "the two versions are not one preset",
            ));
        }
        // An emptied FSRS-6 list means the defaults. The older sets aren't on the screen, so
        // falling back on them would surprise (Anki rslib/src/deckconfig/update.rs:186-192).
        let (inner, was) = (&mut config.inner, &base.inner);
        if inner.fsrs_params_6.is_empty()
            && (!was.fsrs_params_6.is_empty()
                || inner.fsrs_params_5 != was.fsrs_params_5
                || inner.fsrs_params_4 != was.fsrs_params_4)
        {
            inner.fsrs_params_5.clear();
            inner.fsrs_params_4.clear();
        }
        let mut current = self.require_deck_config(config.id)?;
        if config.name != base.name {
            current.name = config.name;
        }
        apply_edits!(
            DeckConfigInner {
                learn_steps,
                relearn_steps,
                new_per_day,
                reviews_per_day,
                new_per_day_minimum,
                initial_ease,
                easy_multiplier,
                hard_multiplier,
                lapse_multiplier,
                interval_multiplier,
                maximum_review_interval,
                minimum_lapse_interval,
                graduating_interval_good,
                graduating_interval_easy,
                new_card_insert_order,
                new_card_gather_priority,
                new_card_sort_order,
                review_order,
                new_mix,
                interday_learning_mix,
                leech_action,
                leech_threshold,
                cap_answer_time_to_secs,
                show_timer,
                stop_timer_on_answer,
                seconds_to_show_question,
                seconds_to_show_answer,
                question_action,
                answer_action,
                disable_autoplay,
                wait_for_audio,
                skip_question_when_replaying_answer,
                bury_new,
                bury_reviews,
                bury_interday_learning,
                desired_retention,
                fsrs_params_4,
                fsrs_params_5,
                fsrs_params_6,
                historical_retention,
                ignore_revlogs_before_date,
                param_search,
                easy_days_percentages,
            },
            config.inner, base.inner => current.inner
        );
        Ok(current)
    }

    /// Removes a preset; its decks fall back to preset 1. Preset 1 → `InvalidInput`.
    ///
    /// Like Anki (`remove_deck_config_inner`), this bumps `col.scm`: sync has no preset graves,
    /// so only a full sync can propagate the deletion.
    pub fn remove_deck_config(&mut self, id: DeckConfigId) -> Result<OpOutput<()>> {
        if id == DeckConfigId::DEFAULT {
            return Err(AppError::invalid_input(update::DEFAULT_PRESET_STAYS));
        }
        self.require_deck_config(id)?;
        self.transact_reporting(Op::RemoveDeckConfig, |col| {
            let moved = col.remove_deck_config_inner(id)?;
            Ok((
                (),
                OpChanges {
                    decks: moved > 0,
                    ..update::preset_changes(moved > 0)
                },
            ))
        })
    }

    /// The preset governing `deck_id` (filtered decks resolve via the card's home deck → pass it).
    ///
    /// A filtered deck id yields the Default preset (filtered decks have no preset; callers
    /// scheduling a card in one pass its home deck `odid`). A normal deck whose preset is missing
    /// also falls back to Default, and a missing Default row to the §3.6 defaults (Anki
    /// `get_deck_config(.., fallback = true)`). Unknown deck → `NotFound`.
    pub fn config_for_deck(&self, deck_id: DeckId) -> Result<DeckConfig> {
        let deck = self
            .storage
            .get_deck(deck_id)?
            .ok_or_else(|| AppError::not_found(format!("deck {deck_id} not found")))?
            .1;
        if let DeckKind::Normal(normal) = &deck.kind
            && let Some(config) = self.storage.get_deck_config(normal.config_id)?
        {
            return Ok(config);
        }
        Ok(self
            .storage
            .get_deck_config(DeckConfigId::DEFAULT)?
            .unwrap_or_else(update::fallback_default_preset))
    }
}

// Keep tests last: the public-API snapshot stops reading a file at its first test attribute.
#[cfg(test)]
mod fsrs_hook_tests;
#[cfg(test)]
mod save_tests;
#[cfg(test)]
mod steps_change_tests;
#[cfg(test)]
mod tests;
