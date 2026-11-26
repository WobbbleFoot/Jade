//! Relearning-card answers (ANALYSIS §6.2, §6.4 RULE). Port of Anki's
//! `scheduler/states/relearning.rs`; the FSRS intervals and memory states arrive with P04.01.
//!
//! Same step logic as learning, with `relearn_steps`, but graduation keeps the review data:
//! Good after the last step → the interval stored at the lapse; Easy → that interval + 1 day.
//! Ease and lapses are never changed here (the lapse was counted when the review failed).

use super::context::StateContext;
use super::interval_kind::IntervalKind;
use super::{
    CardState, LearnState, RelearnState, ReviewState, SchedulingStates, relearn_card_state,
    review_card_state,
};

impl RelearnState {
    /// The relearning step delay in seconds.
    pub(crate) fn interval_kind(self) -> IntervalKind {
        self.learning.interval_kind()
    }

    /// The current state and the outcome of each button.
    pub(crate) fn next_states(self, ctx: &StateContext<'_>) -> SchedulingStates {
        SchedulingStates {
            current: relearn_card_state(self),
            again: self.answer_again(ctx),
            hard: self.answer_hard(ctx),
            good: self.answer_good(ctx),
            easy: review_card_state(self.answer_easy()),
        }
    }

    /// Again: back to the first relearning step. As in Anki, the review part's interval is
    /// recomputed with `failing_review_interval` (the lapse rule applied to the stored
    /// interval); no new lapse is counted and the ease is unchanged. Without relearn steps the
    /// stored review state is returned as is.
    fn answer_again(self, ctx: &StateContext<'_>) -> CardState {
        let scheduled_days = self.review.failing_review_interval(ctx);
        match ctx.relearn_steps.again_delay_secs_learn() {
            Some(again_delay) => relearn_card_state(RelearnState {
                learning: LearnState {
                    remaining_steps: ctx.relearn_steps.remaining_for_failed(),
                    scheduled_secs: again_delay,
                    elapsed_secs: 0,
                    memory_state: None,
                },
                review: ReviewState {
                    // `as` saturates; the value is already in `1..=maximum (+1 fuzz overshoot)`.
                    scheduled_days: scheduled_days.round().max(1.0) as u32,
                    elapsed_days: 0,
                    memory_state: None,
                    ..self.review
                },
            }),
            None => review_card_state(self.review),
        }
    }

    /// Hard: repeat the current relearning step; without steps, back to Review with the
    /// stored interval.
    fn answer_hard(self, ctx: &StateContext<'_>) -> CardState {
        match ctx
            .relearn_steps
            .hard_delay_secs(self.learning.remaining_steps)
        {
            Some(hard_delay) => relearn_card_state(RelearnState {
                learning: LearnState {
                    scheduled_secs: hard_delay,
                    elapsed_secs: 0,
                    memory_state: None,
                    ..self.learning
                },
                review: self.review_restarted(),
            }),
            None => review_card_state(self.review_restarted()),
        }
    }

    /// Good: the next relearning step, or back to Review with the stored lapse interval.
    fn answer_good(self, ctx: &StateContext<'_>) -> CardState {
        match ctx
            .relearn_steps
            .good_delay_secs(self.learning.remaining_steps)
        {
            Some(good_delay) => relearn_card_state(RelearnState {
                learning: LearnState {
                    remaining_steps: ctx
                        .relearn_steps
                        .remaining_for_good(self.learning.remaining_steps),
                    scheduled_secs: good_delay,
                    elapsed_secs: 0,
                    memory_state: None,
                },
                review: self.review_restarted(),
            }),
            None => review_card_state(self.review_restarted()),
        }
    }

    /// Easy: back to Review with the stored interval + 1 day (no fuzz, no clamp, as Anki).
    fn answer_easy(self) -> ReviewState {
        ReviewState {
            scheduled_days: self.review.scheduled_days.saturating_add(1),
            ..self.review_restarted()
        }
    }

    /// The stored review state with the elapsed days reset.
    fn review_restarted(self) -> ReviewState {
        ReviewState {
            elapsed_days: 0,
            memory_state: None,
            ..self.review
        }
    }
}
