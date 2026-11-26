//! Everything `next_states` needs besides the card's state (ANALYSIS §5, §6 RULE). Port of
//! Anki's `StateContext` plus the preset/deck lookup of its `CardStateUpdater`.

use super::steps::LearningSteps;
use crate::cards::{Card, FsrsMemoryState};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::deckconfig::{DeckConfig, DeckConfigInner};
use crate::decks::{Deck, DeckKind};
use crate::error::{AppError, Result};
use crate::ids::NoteId;
use crate::revlog::RevlogReviewKind;
use crate::scheduler::fsrs::model::Fsrs;
use crate::scheduler::fuzz::{FuzzMode, fuzz_factor, fuzz_seed, with_review_fuzz};
use crate::scheduler::load_balancer::LoadBalancer;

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

pub(crate) use crate::scheduler::fsrs::model::{FsrsItemState, FsrsNextStates};

/// Per-card scheduling inputs. Built once per card before computing the four outcomes.
#[derive(Debug, Clone)]
pub(crate) struct StateContext<'a> {
    /// Fuzz on/off; learning-step fuzz seeds derive from it (ANALYSIS §7).
    pub fuzz_mode: FuzzMode,
    /// In `0.0..1.0`, picks the final review interval in the fuzz range; `None` = no fuzz.
    pub fuzz_factor: Option<f32>,
    /// FSRS outcomes when FSRS is on (P04.01); `None` = SM-2.
    pub fsrs_next_states: Option<FsrsNextStates>,
    /// The parameters model same-day reviews (Anki `fsrs_allow_short_term`).
    pub fsrs_allow_short_term: bool,
    /// Config `fsrsShortTermWithStepsEnabled`: short-term handling even when steps exist.
    pub fsrs_short_term_with_steps_enabled: bool,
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
    /// The preset's load balancer when enabled (P04.05, ANALYSIS §7).
    pub load_balancer: Option<&'a LoadBalancer>,
    /// The card's note (sibling penalty) and fuzz seed (weighted pick), for the balancer.
    pub note_id: NoteId,
    pub fuzz_seed: Option<u64>,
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
            fsrs_allow_short_term: false,
            fsrs_short_term_with_steps_enabled: false,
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
            load_balancer: None,
            note_id: card.note_id,
            fuzz_seed: fuzz_seed(card.id, card.reps, fuzz_mode),
        }
    }

    /// Anki `StateContext::with_review_fuzz`: the load balancer's weighted pick when it is on
    /// and fuzz applies (`fuzz_factor` is `Some`), else plain fuzz (ANALYSIS §7).
    pub(crate) fn review_fuzz(
        &self,
        fuzz_factor: Option<f32>,
        interval: f32,
        minimum: u32,
        maximum: u32,
    ) -> u32 {
        fuzz_factor
            .and(self.load_balancer)
            .and_then(|lb| {
                lb.find_interval(interval, minimum, maximum, self.fuzz_seed, self.note_id)
            })
            .unwrap_or_else(|| with_review_fuzz(fuzz_factor, interval, minimum, maximum))
    }

    /// ANALYSIS §8.3 short-term rule: under FSRS a (re)learning outcome whose interval is
    /// under half a day stays in (re)learning when there are no `steps` (or the
    /// "short-term with steps" option is on) and the parameters model same-day reviews.
    pub(crate) fn fsrs_short_term(&self, interval: f32, steps: LearningSteps<'_>) -> bool {
        self.fsrs_next_states.is_some()
            && self.fsrs_allow_short_term
            && (self.fsrs_short_term_with_steps_enabled || steps.is_empty())
            && interval < 0.5
    }

    /// The FSRS outcome for button `rating` (1–4), when FSRS is on.
    pub(crate) fn fsrs_item(&self, rating: u8) -> Option<FsrsItemState> {
        self.fsrs_next_states.map(|s| match rating {
            1 => s.again,
            2 => s.hard,
            3 => s.good,
            _ => s.easy,
        })
    }

    /// The new memory state for button `rating`; `None` under SM-2.
    pub(crate) fn fsrs_memory(&self, rating: u8) -> Option<FsrsMemoryState> {
        self.fsrs_item(rating).map(|i| i.memory)
    }

    pub(crate) fn in_filtered_deck(&self) -> bool {
        self.filtered.is_some()
    }

    /// `(minimum, maximum)` review intervals: maximum is the preset's, at least 1; minimum is
    /// `minimum` clamped to `1..=maximum` (Anki `min_and_max_review_intervals`).
    pub(crate) fn min_and_max_review_intervals(&self, minimum: u32) -> (u32, u32) {
        let maximum = self.maximum_review_interval.max(1);
        (minimum.clamp(1, maximum), maximum)
    }
}

/// The card's current deck and governing preset, owned so a [`StateContext`] can borrow them.
#[derive(Debug, Clone)]
pub(crate) struct CardSchedulingInputs {
    pub deck: Deck,
    pub config: DeckConfig,
    pub fuzz_mode: FuzzMode,
    /// `Some` when FSRS is enabled for the collection.
    pub fsrs: Option<FsrsCardInputs>,
    /// `Some` when the load balancer is on (set by `get_scheduling_states`, P04.05).
    pub load_balancer: Option<LoadBalancer>,
}

/// FSRS inputs for one card (ANALYSIS §8.3).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct FsrsCardInputs {
    pub next_states: FsrsNextStates,
    pub allow_short_term: bool,
    pub short_term_with_steps_enabled: bool,
    /// Deck override or preset value; stored as `dr` on answer.
    pub desired_retention: f32,
    /// w20; stored as `decay` on answer.
    pub decay: f32,
}

impl CardSchedulingInputs {
    pub(crate) fn state_context(&self, card: &Card) -> StateContext<'_> {
        let mut ctx = StateContext::new(&self.config.inner, &self.deck.kind, card, self.fuzz_mode);
        if let Some(fsrs) = self.fsrs {
            ctx.fsrs_next_states = Some(fsrs.next_states);
            ctx.fsrs_allow_short_term = fsrs.allow_short_term;
            ctx.fsrs_short_term_with_steps_enabled = fsrs.short_term_with_steps_enabled;
        }
        ctx.load_balancer = self.load_balancer.as_ref();
        ctx
    }
}

impl Collection {
    /// The card's current deck and preset. A normal deck uses its own preset; a filtered deck
    /// uses the preset of the card's home deck (`odid`), as Anki's `home_deck_config` does.
    /// Missing current or home deck → `NotFound`.
    pub(crate) fn card_scheduling_inputs(&self, card: &Card) -> Result<CardSchedulingInputs> {
        let deck = self
            .get_deck(card.deck_id)?
            .ok_or_else(|| AppError::not_found(format!("deck {} not found", card.deck_id)))?;
        let config_deck = match deck.kind {
            DeckKind::Normal(_) => card.deck_id,
            DeckKind::Filtered(_) => card.original_deck_id,
        };
        let config = self.config_for_deck(config_deck)?;
        let fsrs = if self.get_bool(BoolKey::Fsrs)? {
            let home_deck = if config_deck == card.deck_id {
                Some(deck.clone())
            } else {
                self.get_deck(config_deck)?
            };
            Some(self.fsrs_card_inputs(card, &config.inner, home_deck.as_ref())?)
        } else {
            None
        };
        Ok(CardSchedulingInputs {
            deck,
            config,
            fuzz_mode: self.fuzz_mode(),
            fsrs,
            load_balancer: None,
        })
    }

    /// Anki's FSRS setup in `card_state_updater` (ANALYSIS §8.3): model from the preset's
    /// parameters, the stored memory state, desired retention (home-deck override first) and
    /// the whole days from the last review (`lrt`, else the last revlog answer) to the next
    /// rollover.
    fn fsrs_card_inputs(
        &self,
        card: &Card,
        config: &DeckConfigInner,
        home_deck: Option<&Deck>,
    ) -> Result<FsrsCardInputs> {
        let params = Fsrs::preset_params(config);
        let fsrs = Fsrs::new(params)?;
        let desired_retention = home_deck
            .and_then(|d| match &d.kind {
                DeckKind::Normal(n) => n.desired_retention,
                DeckKind::Filtered(_) => None,
            })
            .unwrap_or(config.desired_retention);
        let timing = self.timing_today()?;
        let last_review = match card.data.last_review_time {
            Some(t) => Some(t.0),
            None => self.last_answer_secs(card)?,
        };
        let days_elapsed = last_review.map_or(0, |t| {
            u32::try_from(timing.next_day_at.0.saturating_sub(t).max(0) / 86_400)
                .unwrap_or(u32::MAX)
        });
        // A card moved/imported into FSRS without a state gets one from its history (§8.3).
        let memory = match card.data.memory_state() {
            Some(state) => Some(state),
            None => self.compute_memory_state(card, config, &fsrs)?,
        };
        Ok(FsrsCardInputs {
            next_states: fsrs.next_states(memory, desired_retention, days_elapsed)?,
            allow_short_term: Fsrs::allows_short_term(params),
            short_term_with_steps_enabled: self.get_bool(BoolKey::FsrsShortTermWithStepsEnabled)?,
            desired_retention,
            decay: fsrs.decay(),
        })
    }

    /// Seconds of the card's latest real answer (button 1–4, not Manual/Rescheduled).
    fn last_answer_secs(&self, card: &Card) -> Result<Option<i64>> {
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
            .map(|e| e.id.0 / 1000)
            .max())
    }
}
