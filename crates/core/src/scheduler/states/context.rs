//! Everything `next_states` needs besides the card's state (ANALYSIS §5, §6 RULE). Port of
//! Anki's `StateContext` plus the preset/deck lookup of its `CardStateUpdater`.

use super::steps::LearningSteps;
use crate::cards::Card;
use crate::collection::Collection;
use crate::deckconfig::{DeckConfig, DeckConfigInner};
use crate::decks::{Deck, DeckKind};
use crate::error::{AppError, Result};
use crate::scheduler::fuzz::{FuzzMode, fuzz_factor, fuzz_seed};

/// Filtered-deck preview delays in seconds (0 = return home), ANALYSIS §18.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct PreviewDelays {
    pub again: u32,
    pub hard: u32,
    pub good: u32,
}

/// The filtered deck a card is studied in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct FilteredContext {
    /// Answers reschedule the card (Rescheduling) or only preview it (Preview).
    pub reschedule: bool,
    pub preview_delays: PreviewDelays,
}

/// Placeholder for the FSRS outcomes; P04.01 replaces it with `fsrs::NextStates`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct FsrsNextStates;

/// Per-card scheduling inputs. Built once per card before computing the four outcomes.
#[derive(Debug, Clone)]
#[allow(dead_code)] // Fields consumed by P03.05/P03.06 (next states) and P04.01 (FSRS).
pub(crate) struct StateContext<'a> {
    /// Fuzz on/off; learning-step fuzz seeds derive from it (ANALYSIS §7).
    pub fuzz_mode: FuzzMode,
    /// In `0.0..1.0`, picks the final review interval in the fuzz range; `None` = no fuzz.
    pub fuzz_factor: Option<f32>,
    /// FSRS outcomes when FSRS is on (P04.01); `None` = SM-2.
    pub fsrs_next_states: Option<FsrsNextStates>,
    // learning
    pub steps: LearningSteps<'a>,
    pub graduating_interval_good: u32,
    pub graduating_interval_easy: u32,
    pub initial_ease_factor: f32,
    // reviewing
    pub hard_multiplier: f32,
    pub easy_multiplier: f32,
    pub interval_multiplier: f32,
    pub maximum_review_interval: u32,
    pub leech_threshold: u32,
    // relearning
    pub relearn_steps: LearningSteps<'a>,
    pub lapse_multiplier: f32,
    pub minimum_lapse_interval: u32,
    /// `Some` while the card is in a filtered deck.
    pub filtered: Option<FilteredContext>,
}

impl<'a> StateContext<'a> {
    /// Context for `card` (current deck `deck`) under preset `config`. The fuzz seed is
    /// `card.id + card.reps` (ANALYSIS §7), i.e. the reps before this answer.
    pub(crate) fn new(
        config: &'a DeckConfigInner,
        deck: &DeckKind,
        card: &Card,
        fuzz_mode: FuzzMode,
    ) -> Self {
        Self {
            fuzz_mode,
            fuzz_factor: fuzz_factor(fuzz_seed(card.id, card.reps, fuzz_mode)),
            fsrs_next_states: None,
            steps: LearningSteps::new(&config.learn_steps),
            graduating_interval_good: config.graduating_interval_good,
            graduating_interval_easy: config.graduating_interval_easy,
            initial_ease_factor: config.initial_ease,
            hard_multiplier: config.hard_multiplier,
            easy_multiplier: config.easy_multiplier,
            interval_multiplier: config.interval_multiplier,
            maximum_review_interval: config.maximum_review_interval,
            leech_threshold: config.leech_threshold,
            relearn_steps: LearningSteps::new(&config.relearn_steps),
            lapse_multiplier: config.lapse_multiplier,
            minimum_lapse_interval: config.minimum_lapse_interval,
            filtered: match deck {
                DeckKind::Normal(_) => None,
                DeckKind::Filtered(f) => Some(FilteredContext {
                    reschedule: f.reschedule,
                    preview_delays: PreviewDelays {
                        again: f.preview_again_secs,
                        hard: f.preview_hard_secs,
                        good: f.preview_good_secs,
                    },
                }),
            },
        }
    }

    #[allow(dead_code)] // Consumed by P03.06 (filtered transitions).
    pub(crate) fn in_filtered_deck(&self) -> bool {
        self.filtered.is_some()
    }

    /// `(minimum, maximum)` review intervals: maximum is the preset's, at least 1; minimum is
    /// `minimum` clamped to `1..=maximum` (Anki `min_and_max_review_intervals`).
    #[allow(dead_code)] // Consumed by P03.05 (review arithmetic).
    pub(crate) fn min_and_max_review_intervals(&self, minimum: u32) -> (u32, u32) {
        let maximum = self.maximum_review_interval.max(1);
        (minimum.clamp(1, maximum), maximum)
    }
}

/// The card's current deck and governing preset, owned so a [`StateContext`] can borrow them.
#[derive(Debug, Clone)]
#[allow(dead_code)] // Consumed by P03.06 (`get_scheduling_states`) / P03.07 (answering).
pub(crate) struct CardSchedulingInputs {
    pub deck: Deck,
    pub config: DeckConfig,
    pub fuzz_mode: FuzzMode,
}

#[allow(dead_code)] // Consumed by P03.06 (`get_scheduling_states`) / P03.07 (answering).
impl CardSchedulingInputs {
    pub(crate) fn state_context(&self, card: &Card) -> StateContext<'_> {
        StateContext::new(&self.config.inner, &self.deck.kind, card, self.fuzz_mode)
    }
}

impl Collection {
    /// The card's current deck and preset. A normal deck uses its own preset; a filtered deck
    /// uses the preset of the card's home deck (`odid`), as Anki's `home_deck_config` does.
    /// Missing current or home deck → `NotFound`.
    #[allow(dead_code)] // Consumed by P03.06 (`get_scheduling_states`) / P03.07 (answering).
    pub(crate) fn card_scheduling_inputs(&self, card: &Card) -> Result<CardSchedulingInputs> {
        let deck = self
            .get_deck(card.deck_id)?
            .ok_or_else(|| AppError::not_found(format!("deck {} not found", card.deck_id)))?;
        let config_deck = match deck.kind {
            DeckKind::Normal(_) => card.deck_id,
            DeckKind::Filtered(_) => card.original_deck_id,
        };
        let config = self.config_for_deck(config_deck)?;
        Ok(CardSchedulingInputs {
            deck,
            config,
            fuzz_mode: self.fuzz_mode(),
        })
    }
}
