//! Filtered-deck states (ANALYSIS §18 RULE). Port of Anki's `scheduler/states/filtered.rs`,
//! `preview_filter.rs` and `rescheduling_filter.rs`, plus the `NormalState`/`CardState`
//! dispatch of `normal.rs` and `mod.rs`.

use super::context::StateContext;
use super::interval_kind::IntervalKind;
use super::{
    CardState, FilteredState, NormalState, PreviewState, ReschedulingFilterState, SchedulingStates,
};

impl NormalState {
    pub(crate) fn interval_kind(self) -> IntervalKind {
        match self {
            NormalState::New(state) => state.interval_kind(),
            NormalState::Learning(state) => state.interval_kind(),
            NormalState::Review(state) => state.interval_kind(),
            NormalState::Relearning(state) => state.interval_kind(),
        }
    }

    pub(crate) fn next_states(self, ctx: &StateContext<'_>) -> SchedulingStates {
        match self {
            NormalState::New(state) => state.next_states(ctx),
            NormalState::Learning(state) => state.next_states(ctx),
            NormalState::Review(state) => state.next_states(ctx),
            NormalState::Relearning(state) => state.next_states(ctx),
        }
    }
}

impl CardState {
    /// Seconds or days until the card is due again after entering this state.
    pub(crate) fn interval_kind(self) -> IntervalKind {
        match self {
            CardState::Normal(state) => state.interval_kind(),
            CardState::Filtered(FilteredState::Preview(state)) => state.interval_kind(),
            CardState::Filtered(FilteredState::Rescheduling(state)) => state.interval_kind(),
        }
    }

    /// The current state and the outcome of each button (ANALYSIS §5).
    pub(crate) fn next_states(self, ctx: &StateContext<'_>) -> SchedulingStates {
        match self {
            CardState::Normal(state) => state.next_states(ctx),
            CardState::Filtered(FilteredState::Preview(state)) => state.next_states(ctx),
            CardState::Filtered(FilteredState::Rescheduling(state)) => state.next_states(ctx),
        }
    }

    /// The underlying normal state: a rescheduling wrapper is removed. `None` for Preview.
    fn normal(self) -> Option<NormalState> {
        match self {
            CardState::Normal(state) => Some(state),
            CardState::Filtered(FilteredState::Rescheduling(state)) => Some(state.original_state),
            CardState::Filtered(FilteredState::Preview(_)) => None,
        }
    }
}

fn preview_card_state(state: PreviewState) -> CardState {
    CardState::Filtered(FilteredState::Preview(state))
}

/// A preview delay; 0 means the card goes back to its home deck (`finished`).
fn delay_or_return(scheduled_secs: u32) -> CardState {
    preview_card_state(PreviewState {
        scheduled_secs,
        finished: scheduled_secs == 0,
    })
}

impl PreviewState {
    pub(crate) fn interval_kind(self) -> IntervalKind {
        IntervalKind::InSecs(self.scheduled_secs)
    }

    /// Again/Hard/Good use the deck's preview delays (0 = return home); Easy always returns
    /// the card home. Scheduling is never changed.
    pub(crate) fn next_states(self, ctx: &StateContext<'_>) -> SchedulingStates {
        let delays = ctx.filtered.map(|f| f.preview_delays).unwrap_or_default();
        SchedulingStates {
            current: preview_card_state(self),
            again: delay_or_return(delays.again),
            hard: delay_or_return(delays.hard),
            good: delay_or_return(delays.good),
            easy: preview_card_state(PreviewState {
                scheduled_secs: 0,
                finished: true,
            }),
        }
    }
}

impl ReschedulingFilterState {
    pub(crate) fn interval_kind(self) -> IntervalKind {
        self.original_state.interval_kind()
    }

    /// The normal outcomes, each wrapped again while the card is in a filtered deck. Early
    /// reviews are handled by the review state itself (`elapsed < scheduled`, ANALYSIS §6.5).
    /// A card marked as rescheduling outside a filtered deck gets plain normal outcomes.
    pub(crate) fn next_states(self, ctx: &StateContext<'_>) -> SchedulingStates {
        let normal = self.original_state.next_states(ctx);
        if !ctx.in_filtered_deck() {
            return normal;
        }
        // Only outcomes that stay in (re)learning keep the filtered wrapper; a Review outcome
        // takes the card home and is a plain normal state (Anki, PARITY-LB `filtered_resched`).
        let wrap = |state: CardState| match state.normal() {
            Some(original_state @ (NormalState::Learning(_) | NormalState::Relearning(_))) => {
                CardState::Filtered(FilteredState::Rescheduling(ReschedulingFilterState {
                    original_state,
                }))
            }
            _ => state,
        };
        SchedulingStates {
            current: CardState::Filtered(FilteredState::Rescheduling(self)),
            again: wrap(normal.again),
            hard: wrap(normal.hard),
            good: wrap(normal.good),
            easy: wrap(normal.easy),
        }
    }
}
