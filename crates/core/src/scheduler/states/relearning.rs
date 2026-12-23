//! Relearning-card answers (ANALYSIS §6.2, §6.4, §8.3 RULE). Port of Anki's
//! `scheduler/states/relearning.rs`, SM-2 and FSRS.
//!
//! Same step logic as learning, with `relearn_steps`, but graduation keeps the review data.
//! SM-2: Good after the last step → the interval stored at the lapse; Easy → that + 1 day.
//! FSRS: graduation uses FSRS's interval for the button, rounded and then fuzzed here (the lapse
//! interval was not), Easy at least the fuzzed Good + 1. Ease and lapses are never changed here (the lapse
//! was counted when the review failed).

use super::context::StateContext;
use super::interval_kind::IntervalKind;
use super::{
    CardState, LearnState, RelearnState, ReviewState, SchedulingStates, relearn_card_state,
    review_card_state,
};
use crate::cards::FsrsMemoryState;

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
            easy: review_card_state(self.answer_easy(ctx)),
        }
    }

    /// Again: back to the first relearning step. As in Anki, the review part's interval is
    /// recomputed with `failing_review_interval` (SM-2: the lapse rule applied to the stored
    /// interval; FSRS: its Again interval); no new lapse is counted and the ease is unchanged.
    /// Without relearn steps: SM-2 returns the stored review state as is; FSRS leaves
    /// relearning with its Again interval (or short-term relearning under half a day).
    fn answer_again(self, ctx: &StateContext<'_>) -> CardState {
        let scheduled_days = self.review.failing_review_interval(ctx);
        let memory_state = ctx.fsrs_memory(1);
        let review = ReviewState {
            // `as` saturates; the value is already in `1..=maximum (+1 fuzz overshoot)`.
            scheduled_days: scheduled_days.round().max(1.0) as u32,
            elapsed_days: 0,
            memory_state,
            ..self.review
        };
        match ctx.relearn_steps.again_delay_secs_learn() {
            Some(again_delay) => relearn_card_state(RelearnState {
                learning: LearnState {
                    remaining_steps: ctx.relearn_steps.remaining_for_failed(),
                    scheduled_secs: again_delay,
                    elapsed_secs: 0,
                    memory_state,
                },
                review,
            }),
            None if ctx.fsrs_next_states.is_some() => {
                let restarted = LearnState {
                    remaining_steps: ctx.relearn_steps.remaining_for_failed(),
                    elapsed_secs: 0,
                    ..self.learning
                };
                self.leave_or_short_term(ctx, 1, restarted)
            }
            None => review_card_state(self.review),
        }
    }

    /// Hard: repeat the current relearning step; without steps, back to Review.
    fn answer_hard(self, ctx: &StateContext<'_>) -> CardState {
        let memory_state = ctx.fsrs_memory(2);
        match ctx
            .relearn_steps
            .hard_delay_secs(self.learning.remaining_steps)
        {
            Some(hard_delay) => relearn_card_state(RelearnState {
                learning: LearnState {
                    scheduled_secs: hard_delay,
                    // Anki keeps the current `elapsed_secs` here (`..self.learning`); fixture P05.06a.
                    memory_state,
                    ..self.learning
                },
                review: self.review_restarted(memory_state),
            }),
            None => self.leave_or_short_term(ctx, 2, self.learning),
        }
    }

    /// Good: the next relearning step, or back to Review.
    fn answer_good(self, ctx: &StateContext<'_>) -> CardState {
        let memory_state = ctx.fsrs_memory(3);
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
                    memory_state,
                },
                review: self.review_restarted(memory_state),
            }),
            None => {
                let finished = LearnState {
                    remaining_steps: ctx
                        .relearn_steps
                        .remaining_for_good(self.learning.remaining_steps),
                    ..self.learning
                };
                self.leave_or_short_term(ctx, 3, finished)
            }
        }
    }

    /// Leaving the relearning steps with button `rating`. SM-2: the stored review state.
    /// FSRS: its interval for `rating`, fuzzed; under half a day the card stays relearning for
    /// `interval × 86 400` s (ANALYSIS §8.3 short-term rule), with `learning`'s step and elapsed
    /// seconds.
    fn leave_or_short_term(
        self,
        ctx: &StateContext<'_>,
        rating: u8,
        learning: LearnState,
    ) -> CardState {
        let memory_state = ctx.fsrs_memory(rating);
        // Both outcomes keep the stored review state, `elapsed_days` included (Anki
        // `..self.review`, states/relearning.rs:58-62, 107-111, 158-162).
        let kept = ReviewState {
            memory_state,
            ..self.review
        };
        let Some(item) = ctx.fsrs_item(rating) else {
            return review_card_state(kept);
        };
        let (minimum, maximum) = ctx.min_and_max_review_intervals(1);
        // The fuzz range is the rounded interval's (Anki states/relearning.rs:59, 108, 159).
        let interval = item.interval.round().max(1.0);
        let review = ReviewState {
            scheduled_days: ctx.review_fuzz(ctx.fuzz_factor, interval, minimum, maximum),
            ..kept
        };
        if ctx.fsrs_short_term(item.interval, ctx.relearn_steps) {
            return relearn_card_state(RelearnState {
                learning: LearnState {
                    // `as` saturates; interval < 0.5 so this is < 43 200.
                    scheduled_secs: (item.interval * 86_400.0) as u32,
                    memory_state,
                    ..learning
                },
                review,
            });
        }
        review_card_state(review)
    }

    /// Easy: back to Review. SM-2: the stored interval + 1 day (no fuzz, no clamp, as Anki).
    /// FSRS: its Easy interval, at least the fuzzed Good interval + 1.
    fn answer_easy(self, ctx: &StateContext<'_>) -> ReviewState {
        let memory_state = ctx.fsrs_memory(4);
        let scheduled_days = match ctx.fsrs_next_states {
            Some(states) => {
                let (minimum, maximum) = ctx.min_and_max_review_intervals(1);
                // Good is not rounded here, Easy is (Anki states/relearning.rs:190-193).
                let good = ctx.review_fuzz(ctx.fuzz_factor, states.good.interval, minimum, maximum);
                let minimum = good.saturating_add(1).min(maximum);
                let interval = states.easy.interval.round().max(1.0);
                ctx.review_fuzz(ctx.fuzz_factor, interval, minimum, maximum)
            }
            None => self.review.scheduled_days.saturating_add(1),
        };
        ReviewState {
            scheduled_days,
            ..self.review_restarted(memory_state)
        }
    }

    /// The stored review state with the elapsed days reset and the new memory state.
    fn review_restarted(self, memory_state: Option<FsrsMemoryState>) -> ReviewState {
        ReviewState {
            elapsed_days: 0,
            memory_state,
            ..self.review
        }
    }
}
