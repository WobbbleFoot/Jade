//! Learning-card answers (ANALYSIS §6.2, §8.3 RULE). Port of Anki's
//! `scheduler/states/learning.rs`, SM-2 and FSRS.

use super::context::StateContext;
use super::interval_kind::IntervalKind;
use super::{
    CardState, LearnState, ReviewState, SchedulingStates, learn_card_state, review_card_state,
};
use crate::cards::FsrsMemoryState;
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

    /// Again: back to the first step; without steps, graduate (SM-2: Good interval; FSRS:
    /// its Again interval, or short-term learning under half a day).
    fn answer_again(self, ctx: &StateContext<'_>) -> CardState {
        match ctx.steps.again_delay_secs_learn() {
            Some(again_delay) => learn_card_state(LearnState {
                remaining_steps: ctx.steps.remaining_for_failed(),
                scheduled_secs: again_delay,
                elapsed_secs: 0,
                memory_state: ctx.fsrs_memory(1),
            }),
            None => self.graduate_or_short_term(ctx, 1, ctx.steps.remaining_for_failed()),
        }
    }

    /// Hard: repeat the current step (first step: between Again and Good); without steps,
    /// graduate (SM-2: Good interval; FSRS: its Hard interval).
    fn answer_hard(self, ctx: &StateContext<'_>) -> CardState {
        match ctx.steps.hard_delay_secs(self.remaining_steps) {
            Some(hard_delay) => learn_card_state(LearnState {
                scheduled_secs: hard_delay,
                elapsed_secs: 0,
                memory_state: ctx.fsrs_memory(2),
                ..self
            }),
            None => self.graduate_or_short_term(ctx, 2, self.remaining_steps),
        }
    }

    /// Good: the next step, or graduate after the last one (SM-2: `graduating_interval_good`;
    /// FSRS: its Good interval).
    fn answer_good(self, ctx: &StateContext<'_>) -> CardState {
        match ctx.steps.good_delay_secs(self.remaining_steps) {
            Some(good_delay) => learn_card_state(LearnState {
                remaining_steps: ctx.steps.remaining_for_good(self.remaining_steps),
                scheduled_secs: good_delay,
                elapsed_secs: 0,
                memory_state: ctx.fsrs_memory(3),
            }),
            None => self.graduate_or_short_term(ctx, 3, self.remaining_steps),
        }
    }

    /// Leaving the steps with button `rating`. Under FSRS an interval under half a day keeps
    /// the card learning for `interval × 86 400` s (ANALYSIS §8.3 short-term rule).
    fn graduate_or_short_term(
        self,
        ctx: &StateContext<'_>,
        rating: u8,
        remaining_steps: u32,
    ) -> CardState {
        let memory_state = ctx.fsrs_memory(rating);
        let interval = ctx
            .fsrs_item(rating)
            .map_or(ctx.graduating_interval_good as f32, |item| item.interval);
        if ctx.fsrs_short_term(interval, ctx.steps) {
            // `as` saturates; interval < 0.5 so this is < 43 200.
            return learn_card_state(LearnState {
                remaining_steps,
                scheduled_secs: (interval * 86_400.0) as u32,
                elapsed_secs: 0,
                memory_state,
            });
        }
        review_card_state(graduate(ctx, interval, memory_state))
    }

    /// Easy: graduate immediately. SM-2: `graduating_interval_easy`, fuzzed (Anki doesn't round
    /// it first). FSRS: its Easy interval, at least the fuzzed Good interval + 1.
    fn answer_easy(self, ctx: &StateContext<'_>) -> ReviewState {
        let (mut minimum, maximum) = ctx.min_and_max_review_intervals(1);
        let interval = match ctx.fsrs_next_states {
            Some(states) => {
                let good =
                    with_review_fuzz(ctx.fuzz_factor, states.good.interval, minimum, maximum);
                minimum = good.saturating_add(1).min(maximum);
                states.easy.interval.round().max(1.0)
            }
            None => ctx.graduating_interval_easy as f32,
        };
        graduated_review_state(
            ctx,
            with_review_fuzz(ctx.fuzz_factor, interval, minimum, maximum),
            ctx.fsrs_memory(4),
        )
    }
}

/// Graduation to Review: `interval` rounded (at least 1 day), fuzzed and clamped to
/// `[1, maximum]`, with the preset's initial ease.
fn graduate(
    ctx: &StateContext<'_>,
    interval: f32,
    memory_state: Option<FsrsMemoryState>,
) -> ReviewState {
    let (minimum, maximum) = ctx.min_and_max_review_intervals(1);
    graduated_review_state(
        ctx,
        with_review_fuzz(ctx.fuzz_factor, interval.round().max(1.0), minimum, maximum),
        memory_state,
    )
}

/// Anki's `ReviewState { scheduled_days, ease_factor: initial, ..Default::default() }`:
/// no lapses, not leeched, elapsed 0.
fn graduated_review_state(
    ctx: &StateContext<'_>,
    scheduled_days: u32,
    memory_state: Option<FsrsMemoryState>,
) -> ReviewState {
    ReviewState {
        scheduled_days,
        elapsed_days: 0,
        ease_factor: ctx.initial_ease_factor,
        lapses: 0,
        leeched: false,
        memory_state,
    }
}
