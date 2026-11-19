//! Learning-card answers (ANALYSIS §6.2 RULE). Port of Anki's `scheduler/states/learning.rs`;
//! the FSRS intervals and memory states arrive with P04.01.

use super::context::StateContext;
use super::interval_kind::IntervalKind;
use super::{
    CardState, LearnState, ReviewState, SchedulingStates, learn_card_state, review_card_state,
};
use crate::scheduler::fuzz::with_review_fuzz;

impl LearnState {
    /// The step delay in seconds (shown as days once it reaches the rollover).
    pub(crate) fn interval_kind(self) -> IntervalKind {
        IntervalKind::InSecs(self.scheduled_secs)
    }

    /// The current state and the outcome of each button.
    pub(crate) fn next_states(self, ctx: &StateContext<'_>) -> SchedulingStates {
        SchedulingStates {
            current: learn_card_state(self),
            again: self.answer_again(ctx),
            hard: self.answer_hard(ctx),
            good: self.answer_good(ctx),
            easy: review_card_state(self.answer_easy(ctx)),
        }
    }

    /// Again: back to the first step; without steps, graduate with the Good interval.
    fn answer_again(self, ctx: &StateContext<'_>) -> CardState {
        match ctx.steps.again_delay_secs_learn() {
            Some(again_delay) => learn_card_state(LearnState {
                remaining_steps: ctx.steps.remaining_for_failed(),
                scheduled_secs: again_delay,
                elapsed_secs: 0,
                memory_state: None,
            }),
            None => review_card_state(graduate(ctx, ctx.graduating_interval_good as f32)),
        }
    }

    /// Hard: repeat the current step (first step: between Again and Good); without steps,
    /// graduate with the Good interval.
    fn answer_hard(self, ctx: &StateContext<'_>) -> CardState {
        match ctx.steps.hard_delay_secs(self.remaining_steps) {
            Some(hard_delay) => learn_card_state(LearnState {
                scheduled_secs: hard_delay,
                elapsed_secs: 0,
                memory_state: None,
                ..self
            }),
            None => review_card_state(graduate(ctx, ctx.graduating_interval_good as f32)),
        }
    }

    /// Good: the next step, or graduate with `graduating_interval_good` after the last one.
    fn answer_good(self, ctx: &StateContext<'_>) -> CardState {
        match ctx.steps.good_delay_secs(self.remaining_steps) {
            Some(good_delay) => learn_card_state(LearnState {
                remaining_steps: ctx.steps.remaining_for_good(self.remaining_steps),
                scheduled_secs: good_delay,
                elapsed_secs: 0,
                memory_state: None,
            }),
            None => review_card_state(graduate(ctx, ctx.graduating_interval_good as f32)),
        }
    }

    /// Easy: graduate immediately with `graduating_interval_easy`, fuzzed (Anki doesn't round
    /// it first). P04.01 adds the FSRS "Easy ≥ fuzzed Good + 1" rule.
    fn answer_easy(self, ctx: &StateContext<'_>) -> ReviewState {
        let (minimum, maximum) = ctx.min_and_max_review_intervals(1);
        graduated_review_state(
            ctx,
            with_review_fuzz(
                ctx.fuzz_factor,
                ctx.graduating_interval_easy as f32,
                minimum,
                maximum,
            ),
        )
    }
}

/// Graduation to Review: `interval` rounded (at least 1 day), fuzzed and clamped to
/// `[1, maximum]`, with the preset's initial ease.
fn graduate(ctx: &StateContext<'_>, interval: f32) -> ReviewState {
    let (minimum, maximum) = ctx.min_and_max_review_intervals(1);
    graduated_review_state(
        ctx,
        with_review_fuzz(ctx.fuzz_factor, interval.round().max(1.0), minimum, maximum),
    )
}

/// Anki's `ReviewState { scheduled_days, ease_factor: initial, ..Default::default() }`:
/// no lapses, not leeched, elapsed 0.
fn graduated_review_state(ctx: &StateContext<'_>, scheduled_days: u32) -> ReviewState {
    ReviewState {
        scheduled_days,
        elapsed_days: 0,
        ease_factor: ctx.initial_ease_factor,
        lapses: 0,
        leeched: false,
        memory_state: None,
    }
}
