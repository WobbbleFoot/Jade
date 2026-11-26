//! New-card answers (ANALYSIS §5, §6.2 RULE). Port of Anki's `scheduler/states/new.rs`: a new
//! card is answered like a learning card on its first step.

use super::context::StateContext;
use super::interval_kind::IntervalKind;
use super::{CardState, LearnState, NewState, NormalState, SchedulingStates};

impl NewState {
    /// A new card has no interval yet.
    pub(crate) fn interval_kind(self) -> IntervalKind {
        IntervalKind::InDays(0)
    }

    /// The outcomes of a learning card at step 0 (`remaining = len`), current = this state.
    pub(crate) fn next_states(self, ctx: &StateContext<'_>) -> SchedulingStates {
        let next = LearnState {
            remaining_steps: ctx.steps.remaining_for_failed(),
            scheduled_secs: 0,
            elapsed_secs: 0,
            memory_state: None,
        }
        .next_states(ctx);
        SchedulingStates {
            current: CardState::Normal(NormalState::New(self)),
            ..next
        }
    }
}
