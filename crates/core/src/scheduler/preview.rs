//! Scheduler queries for the deck-options screen (CCR-8/9, requested by P11.11): today's day
//! number and a preview of a new card's answer-button intervals under a preset.
//!
//! The preview runs the real state machine (fuzz off); labels follow Anki's
//! `answer_button_time_collapsible`. The UI turns `unit` + `amount` into i18n text.

use serde::{Deserialize, Serialize};

use super::fuzz::FuzzMode;
use super::states::context::StateContext;
use super::states::{CardState, NewState, NormalState};
use crate::cards::Card;
use crate::collection::Collection;
use crate::deckconfig::DeckConfigInner;
use crate::decks::{DeckKind, NormalDeck};
use crate::error::Result;

/// The unit Anki picks for an answer-button time (`Timespan::natural_span`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum TimeUnit {
    Seconds,
    Minutes,
    Hours,
    Days,
    Months,
    Years,
}

/// An answer-button label: `less_than` → "<" prefix, `end` → the "(end)" label (0 s).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct IntervalLabel {
    /// The interval in seconds (days × 86 400).
    pub seconds: u32,
    pub unit: TimeUnit,
    /// Whole for s/min/h/d; one decimal for months and years.
    pub amount: f32,
    pub less_than: bool,
    pub end: bool,
}

/// What a new card's buttons show under a preset, plus the interval Good graduates to.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct StepsPreview {
    pub again: IntervalLabel,
    pub hard: IntervalLabel,
    pub good: IntervalLabel,
    pub easy: IntervalLabel,
    /// Pressing Good through every learning step until the card is a review card.
    pub graduating: IntervalLabel,
}

const MINUTE: f32 = 60.0;
const HOUR: f32 = 3_600.0;
const DAY: f32 = 86_400.0;
/// Anki's month and year lengths in `Timespan`.
const MONTH: f32 = 30.417 * DAY;
const YEAR: f32 = 365.0 * DAY;

/// Anki `answer_button_time_collapsible(seconds, collapse_secs)`.
pub(crate) fn interval_label(seconds: u32, collapse_secs: u32) -> IntervalLabel {
    let secs = seconds as f32;
    let (unit, size) = if secs < MINUTE {
        (TimeUnit::Seconds, 1.0)
    } else if secs < HOUR {
        (TimeUnit::Minutes, MINUTE)
    } else if secs < DAY {
        (TimeUnit::Hours, HOUR)
    } else if secs < MONTH {
        (TimeUnit::Days, DAY)
    } else if secs < YEAR {
        (TimeUnit::Months, MONTH)
    } else {
        (TimeUnit::Years, YEAR)
    };
    let value = secs / size;
    let amount = match unit {
        TimeUnit::Months | TimeUnit::Years => (value * 10.0).round() / 10.0,
        _ => value.round(),
    };
    IntervalLabel {
        seconds,
        unit,
        amount,
        less_than: seconds != 0 && seconds < collapse_secs,
        end: seconds == 0,
    }
}

/// A state's interval as the reviewer shows it (`describe_next_states`).
fn state_secs(state: CardState, secs_until_rollover: u32) -> u32 {
    state
        .interval_kind()
        .maybe_as_days(secs_until_rollover)
        .as_seconds()
}

/// A state as it is when next shown: its learning step fully elapsed.
fn after_waiting(state: CardState) -> CardState {
    match state {
        CardState::Normal(NormalState::Learning(mut l)) => {
            l.elapsed_secs = l.scheduled_secs;
            CardState::Normal(NormalState::Learning(l))
        }
        other => other,
    }
}

impl Collection {
    /// Today's day number (days since collection creation), from the clock and rollover hour.
    pub fn scheduler_today(&self) -> Result<u32> {
        Ok(self.timing_today()?.days_elapsed)
    }

    /// The four button labels for a new card under `config`, and where repeated Good ends
    /// (SM-2 state machine, fuzz off, today's rollover and learn-ahead limit).
    pub fn steps_preview(&self, config: &DeckConfigInner) -> Result<StepsPreview> {
        let timing = self.timing_today()?;
        let until_rollover = timing.secs_until_rollover();
        let collapse = self.learn_ahead_secs()?;
        let card = Card::default();
        let deck = DeckKind::Normal(NormalDeck::default());
        let ctx = StateContext::new(config, &deck, &card, FuzzMode::Off);
        let new = CardState::Normal(NormalState::New(NewState { position: 0 }));
        let states = new.next_states(&ctx);
        let label = |state: CardState| interval_label(state_secs(state, until_rollover), collapse);
        // Each Good moves at least one step on; the step count bounds the walk.
        let mut state = states.good;
        for _ in 0..=config.learn_steps.len() {
            if !matches!(state, CardState::Normal(NormalState::Learning(_))) {
                break;
            }
            state = after_waiting(state).next_states(&ctx).good;
        }
        Ok(StepsPreview {
            again: label(states.again),
            hard: label(states.hard),
            good: label(states.good),
            easy: label(states.easy),
            graduating: label(state),
        })
    }
}

#[cfg(test)]
mod tests;
