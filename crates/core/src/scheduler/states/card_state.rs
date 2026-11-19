//! Deriving a card's current [`CardState`] from its row (ANALYSIS §5 RULE). Port of Anki's
//! `CardStateUpdater::current_card_state` (`scheduler/answering/current.rs`).

use super::context::StateContext;
use super::steps::LearningSteps;
use super::{
    CardState, FilteredState, LearnState, NewState, NormalState, PreviewState, RelearnState,
    ReschedulingFilterState, ReviewState,
};
use crate::cards::{Card, CardQueue, CardType};
use crate::scheduler::fuzz::{fuzz_seed, learning_ivl_with_fuzz};
use crate::scheduler::timing::SchedTimingToday;

const DAY_SECS: i64 = 86_400;

/// The card's current state. The type decides the variant (the queue only affects elapsed
/// time), so suspended and buried cards keep their underlying state. In a filtered deck the
/// normal state is wrapped (`Rescheduling`) or replaced by `Preview`.
#[allow(dead_code)] // Consumed by P03.06 (`get_scheduling_states`) / P03.07 (answering).
pub(crate) fn current_state(
    card: &Card,
    timing: &SchedTimingToday,
    ctx: &StateContext<'_>,
) -> CardState {
    let due = match ctx.filtered {
        // Outside filtered decks a review card is never treated as due after today, so a card
        // shown early counts its full interval as elapsed (Anki, for `test_nextIvl`).
        None if card.ctype == CardType::Review => card.due.min(days_elapsed(timing)),
        None => card.due,
        Some(_) if card.original_due != 0 => card.original_due,
        Some(_) => card.due,
    };
    let normal = normal_state(card, due, timing, ctx);
    match ctx.filtered {
        None => CardState::Normal(normal),
        Some(filtered) if filtered.reschedule => {
            CardState::Filtered(FilteredState::Rescheduling(ReschedulingFilterState {
                original_state: normal,
            }))
        }
        Some(filtered) => CardState::Filtered(FilteredState::Preview(PreviewState {
            scheduled_secs: filtered.preview_delays.again,
            finished: false,
        })),
    }
}

fn days_elapsed(timing: &SchedTimingToday) -> i32 {
    i32::try_from(timing.days_elapsed).unwrap_or(i32::MAX)
}

fn clamp_u32(value: i64) -> u32 {
    u32::try_from(value.max(0)).unwrap_or(u32::MAX)
}

fn normal_state(
    card: &Card,
    due: i32,
    timing: &SchedTimingToday,
    ctx: &StateContext<'_>,
) -> NormalState {
    let remaining_steps = card.remaining_steps % 1000;
    let ease_factor = f32::from(card.ease_factor) / 1000.0;
    let memory_state = card.data.memory_state();
    let review = |elapsed_days| ReviewState {
        scheduled_days: card.interval,
        elapsed_days,
        ease_factor,
        lapses: card.lapses,
        leeched: false,
        memory_state,
    };
    let learning = |steps: LearningSteps<'_>| {
        let scheduled_secs = steps.current_delay_secs(remaining_steps);
        LearnState {
            remaining_steps,
            scheduled_secs,
            elapsed_secs: learning_elapsed_secs(card, due, scheduled_secs, timing, ctx),
            memory_state,
        }
    };
    match card.ctype {
        CardType::New => NormalState::New(NewState {
            position: clamp_u32(due.into()),
        }),
        CardType::Learn => NormalState::Learning(learning(ctx.steps)),
        CardType::Review => {
            let days_until_due = i64::from(due) - i64::from(timing.days_elapsed);
            NormalState::Review(review(clamp_u32(i64::from(card.interval) - days_until_due)))
        }
        CardType::Relearn => NormalState::Relearning(RelearnState {
            learning: learning(ctx.relearn_steps),
            review: review(card.interval),
        }),
    }
}

/// Seconds since the last learning answer. Intraday: `now − (due − fuzzed step)`, replaying
/// the step fuzz with the previous answer's seed (`reps − 1`, wrapping like Anki). Interday:
/// whole days since the answer (a same-day step pushed past the rollover counts as 1 day).
/// Other queues (suspended, buried, preview) → 0. Anki casts a negative result (clock moved
/// back, card due further out than its step) with `as u32`; we clamp to 0 instead.
fn learning_elapsed_secs(
    card: &Card,
    due: i32,
    step_secs: u32,
    timing: &SchedTimingToday,
    ctx: &StateContext<'_>,
) -> u32 {
    match card.queue {
        CardQueue::Learn => {
            let seed = fuzz_seed(card.id, card.reps.wrapping_sub(1), ctx.fuzz_mode);
            let fuzzed_step = learning_ivl_with_fuzz(seed, step_secs);
            let answered_at = i64::from(due) - i64::from(fuzzed_step);
            clamp_u32(timing.now.0 - answered_at)
        }
        CardQueue::DayLearn => {
            let step_days = i64::from((step_secs / 86_400).max(1));
            let elapsed_days = i64::from(timing.days_elapsed) - i64::from(due) + step_days;
            clamp_u32(elapsed_days * DAY_SECS)
        }
        _ => 0,
    }
}

#[cfg(test)]
mod tests;
