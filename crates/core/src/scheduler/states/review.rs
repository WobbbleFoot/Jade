//! Review-card answers under SM-2 (ANALYSIS §6.1, §6.3–§6.5 RULE). Port of Anki's
//! `scheduler/states/review.rs`; the FSRS branches arrive with P04.01.

use super::context::StateContext;
use super::interval_kind::IntervalKind;
use super::{
    CardState, LearnState, RelearnState, ReviewState, SchedulingStates, relearn_card_state,
    review_card_state,
};
use crate::cards::FsrsMemoryState;
use crate::revlog::RevlogReviewKind;
use crate::scheduler::fuzz::minimum_review_fuzz_interval;

/// ANALYSIS §6.1 constants.
#[allow(dead_code)] // Consumed by P03.06 (graduation, `ReviewState` defaults).
pub(crate) const INITIAL_EASE_FACTOR: f32 = 2.5;
pub(crate) const MINIMUM_EASE_FACTOR: f32 = 1.3;
pub(crate) const EASE_FACTOR_AGAIN_DELTA: f32 = -0.2;
pub(crate) const EASE_FACTOR_HARD_DELTA: f32 = -0.15;
pub(crate) const EASE_FACTOR_EASY_DELTA: f32 = 0.15;

impl ReviewState {
    /// Days past due; negative for an early review (filtered decks).
    pub(crate) fn days_late(self) -> i64 {
        i64::from(self.elapsed_days) - i64::from(self.scheduled_days)
    }

    pub(crate) fn interval_kind(self) -> IntervalKind {
        IntervalKind::InDays(self.scheduled_days)
    }

    /// Early reviews log as Filtered (type 3), others as Review (ANALYSIS §6.5).
    pub(crate) fn revlog_kind(self) -> RevlogReviewKind {
        if self.days_late() < 0 {
            RevlogReviewKind::Filtered
        } else {
            RevlogReviewKind::Review
        }
    }

    /// The current state and the outcome of each button.
    pub(crate) fn next_states(self, ctx: &StateContext<'_>) -> SchedulingStates {
        let (hard, good, easy) = self.passing_review_intervals(ctx);
        SchedulingStates {
            current: review_card_state(self),
            again: self.answer_again(ctx),
            hard: review_card_state(self.answer_hard(hard, ctx.fsrs_memory(2))),
            good: review_card_state(self.answer_good(good, ctx.fsrs_memory(3))),
            easy: review_card_state(self.answer_easy(easy, ctx.fsrs_memory(4))),
        }
    }

    /// The lapse interval in days (ANALYSIS §6.4): `max(ivl, 1) × lapse_multiplier`, fuzzed,
    /// clamped to `[minimum_lapse_interval, maximum]`. FSRS supplies its own (P04.01).
    pub(crate) fn failing_review_interval(self, ctx: &StateContext<'_>) -> f32 {
        if let Some(again) = ctx.fsrs_item(1) {
            // ANALYSIS §8.3: FSRS's own lapse interval; fuzz is applied when the card leaves
            // relearning.
            return again.interval;
        }
        let (minimum, maximum) = ctx.min_and_max_review_intervals(ctx.minimum_lapse_interval);
        let interval = ctx.review_fuzz(
            ctx.fuzz_factor,
            (self.scheduled_days as f32).max(1.0) * ctx.lapse_multiplier,
            minimum,
            maximum,
        );
        interval as f32
    }

    /// Again: one more lapse, leech check, ease −0.20 (floor 1.3); into relearning at the
    /// first relearn step, or straight back to review when there are none (ANALYSIS §6.4).
    pub(crate) fn answer_again(self, ctx: &StateContext<'_>) -> CardState {
        let lapses = self.lapses.saturating_add(1);
        let scheduled_days = self.failing_review_interval(ctx);
        let memory_state = ctx.fsrs_memory(1);
        let again_review = ReviewState {
            // `as` saturates; the value is already in `1..=maximum`.
            scheduled_days: scheduled_days.round().max(1.0) as u32,
            elapsed_days: 0,
            ease_factor: (self.ease_factor + EASE_FACTOR_AGAIN_DELTA).max(MINIMUM_EASE_FACTOR),
            lapses,
            leeched: leech_threshold_met(lapses, ctx.leech_threshold),
            memory_state,
        };
        let relearn = |scheduled_secs: u32| {
            relearn_card_state(RelearnState {
                learning: LearnState {
                    remaining_steps: ctx.relearn_steps.remaining_for_failed(),
                    scheduled_secs,
                    elapsed_secs: 0,
                    memory_state,
                },
                review: again_review,
            })
        };
        match ctx.relearn_steps.again_delay_secs_learn() {
            Some(again_delay) => relearn(again_delay),
            // ANALYSIS §8.3 FSRS short-term: under half a day → relearn for that many seconds.
            None if ctx.fsrs_short_term(scheduled_days, ctx.relearn_steps) => {
                relearn((scheduled_days * 86_400.0) as u32)
            }
            None => review_card_state(again_review),
        }
    }

    fn answer_hard(
        self,
        scheduled_days: u32,
        memory_state: Option<FsrsMemoryState>,
    ) -> ReviewState {
        ReviewState {
            scheduled_days,
            elapsed_days: 0,
            ease_factor: (self.ease_factor + EASE_FACTOR_HARD_DELTA).max(MINIMUM_EASE_FACTOR),
            memory_state,
            ..self
        }
    }

    fn answer_good(
        self,
        scheduled_days: u32,
        memory_state: Option<FsrsMemoryState>,
    ) -> ReviewState {
        ReviewState {
            scheduled_days,
            elapsed_days: 0,
            memory_state,
            ..self
        }
    }

    fn answer_easy(
        self,
        scheduled_days: u32,
        memory_state: Option<FsrsMemoryState>,
    ) -> ReviewState {
        ReviewState {
            scheduled_days,
            elapsed_days: 0,
            ease_factor: self.ease_factor + EASE_FACTOR_EASY_DELTA,
            memory_state,
            ..self
        }
    }

    /// Hard, Good and Easy intervals in days; each depends on the previous one.
    pub(crate) fn passing_review_intervals(self, ctx: &StateContext<'_>) -> (u32, u32, u32) {
        if let Some(states) = ctx.fsrs_next_states {
            // ANALYSIS §8.3: FSRS intervals (elapsed time is already in the model, so early
            // and late reviews share this path), fuzz, no interval modifier. Each minimum keeps
            // fuzz from going below the previous interval, then chains 1 / hard+1 / good+1
            // (Anki `passing_fsrs_review_intervals`, states/review.rs:179-218).
            let minimum = |interval: f32| {
                minimum_review_fuzz_interval(
                    interval,
                    self.scheduled_days,
                    ctx.maximum_review_interval,
                )
            };
            let hard = constrain_passing_interval(
                ctx,
                states.hard.interval,
                minimum(states.hard.interval).max(1),
                true,
            );
            let good = constrain_passing_interval(
                ctx,
                states.good.interval,
                minimum(states.good.interval).max(hard.saturating_add(1)),
                true,
            );
            let easy = constrain_passing_interval(
                ctx,
                states.easy.interval,
                minimum(states.easy.interval).max(good.saturating_add(1)),
                true,
            );
            (hard, good, easy)
        } else if self.days_late() < 0 {
            self.passing_early_review_intervals(ctx)
        } else {
            self.passing_nonearly_review_intervals(ctx)
        }
    }

    /// ANALYSIS §6.3: on-time or late review.
    fn passing_nonearly_review_intervals(self, ctx: &StateContext<'_>) -> (u32, u32, u32) {
        let current_interval = (self.scheduled_days as f32).max(1.0);
        let days_late = self.days_late().max(0) as f32;
        let next_day = self.scheduled_days.saturating_add(1);

        let hard_factor = ctx.hard_multiplier;
        let hard_minimum = if hard_factor <= 1.0 { 0 } else { next_day };
        let hard =
            constrain_passing_interval(ctx, current_interval * hard_factor, hard_minimum, true);

        let good_minimum = if hard_factor <= 1.0 {
            next_day
        } else {
            hard.saturating_add(1)
        };
        let good = constrain_passing_interval(
            ctx,
            (current_interval + days_late / 2.0) * self.ease_factor,
            good_minimum,
            true,
        );

        let easy = constrain_passing_interval(
            ctx,
            (current_interval + days_late) * self.ease_factor * ctx.easy_multiplier,
            good.saturating_add(1),
            true,
        );
        (hard, good, easy)
    }

    /// ANALYSIS §6.5: early review (filtered deck with rescheduling). No fuzz, no minimums.
    fn passing_early_review_intervals(self, ctx: &StateContext<'_>) -> (u32, u32, u32) {
        let scheduled = (self.scheduled_days as f32).max(1.0);
        let elapsed = self.elapsed_days as f32;

        let hard_factor = ctx.hard_multiplier;
        let hard = constrain_passing_interval(
            ctx,
            (elapsed * hard_factor).max(scheduled * (hard_factor / 2.0)),
            0,
            false,
        );
        let good_base = (elapsed * self.ease_factor).max(scheduled);
        let good = constrain_passing_interval(ctx, good_base, 0, false);
        let reduced_bonus = ctx.easy_multiplier - (ctx.easy_multiplier - 1.0) / 2.0;
        let easy = constrain_passing_interval(ctx, good_base * reduced_bonus, 0, false);
        (hard, good, easy)
    }
}

/// ANALYSIS §6.4 leech rule: at `threshold` lapses and every `ceil(threshold / 2)` after;
/// threshold 0 disables.
pub(crate) fn leech_threshold_met(lapses: u32, threshold: u32) -> bool {
    if threshold == 0 {
        return false;
    }
    let half_threshold = threshold.div_ceil(2).max(1);
    lapses >= threshold && (lapses - threshold).is_multiple_of(half_threshold)
}

/// Interval multiplier (SM-2 only), fuzz, then clamp to `[max(minimum, 1), maximum]`.
fn constrain_passing_interval(
    ctx: &StateContext<'_>,
    interval: f32,
    minimum: u32,
    fuzz: bool,
) -> u32 {
    let interval = if ctx.fsrs_next_states.is_some() {
        interval
    } else {
        interval * ctx.interval_multiplier
    };
    let (minimum, maximum) = ctx.min_and_max_review_intervals(minimum);
    let fuzz_factor = if fuzz { ctx.fuzz_factor } else { None };
    ctx.review_fuzz(fuzz_factor, interval, minimum, maximum)
}

#[cfg(test)]
mod tests;
