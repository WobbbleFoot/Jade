//! Learning, relearning, new-card and filtered transitions (P03.06). ANALYSIS §5 (RULE),
//! §6.2, §6.4, §6.5, §18. Fuzz is off unless a test pins a factor.

use super::context::{FilteredContext, PreviewDelays, StateContext};
use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::deckconfig::DeckConfigInner;
use crate::decks::{DeckKind, NormalDeck};
use crate::error::AppErrorKind;
use crate::ids::{DeckConfigId, DeckId};
use crate::scheduler::fuzz::FuzzMode;
use crate::time::FixedClock;

const DAY: u32 = 86_400;

fn normal_deck() -> DeckKind {
    DeckKind::Normal(NormalDeck {
        config_id: DeckConfigId::DEFAULT,
        ..Default::default()
    })
}

fn ctx(config: &DeckConfigInner) -> StateContext<'_> {
    StateContext::new(config, &normal_deck(), &Card::default(), FuzzMode::Off)
}

fn learn(remaining_steps: u32, scheduled_secs: u32) -> CardState {
    learn_card_state(LearnState {
        remaining_steps,
        scheduled_secs,
        elapsed_secs: 0,
        memory_state: None,
    })
}

fn review(scheduled_days: u32, elapsed_days: u32, ease_factor: f32, lapses: u32) -> ReviewState {
    ReviewState {
        scheduled_days,
        elapsed_days,
        ease_factor,
        lapses,
        leeched: false,
        memory_state: None,
    }
}

fn relearn(remaining_steps: u32, scheduled_secs: u32, review: ReviewState) -> CardState {
    relearn_card_state(RelearnState {
        learning: LearnState {
            remaining_steps,
            scheduled_secs,
            elapsed_secs: 0,
            memory_state: None,
        },
        review,
    })
}

fn outcomes(states: &SchedulingStates) -> [CardState; 4] {
    [states.again, states.hard, states.good, states.easy]
}

/// Simulates the time until the card is next shown: a learning step fully elapsed, or a
/// review answered exactly on its due day.
fn after_waiting(state: CardState) -> CardState {
    match state {
        CardState::Normal(NormalState::Learning(l)) => learn_card_state(LearnState {
            elapsed_secs: l.scheduled_secs,
            ..l
        }),
        CardState::Normal(NormalState::Review(r)) => review_card_state(ReviewState {
            elapsed_days: r.scheduled_days,
            ..r
        }),
        CardState::Normal(NormalState::Relearning(r)) => relearn_card_state(RelearnState {
            learning: LearnState {
                elapsed_secs: r.learning.scheduled_secs,
                ..r.learning
            },
            ..r
        }),
        other => other,
    }
}

/// ANALYSIS §5, §6.2–§6.4: a card walks New → Learning → Review → Relearning → Review under
/// the default preset (steps 1m 10m, relearn 10m, graduating 1d/4d, lapse ×0, min lapse 1d),
/// fuzz off. Every intermediate state and all four outcomes are checked.
#[test]
fn full_walk_new_learning_review_relearning_review() {
    let config = DeckConfigInner::default();
    let ctx = ctx(&config);

    // New: answered like step 0 of [1m, 10m].
    let new = CardState::Normal(NormalState::New(NewState { position: 7 }));
    let s = new.next_states(&ctx);
    assert_eq!(s.current, new);
    assert_eq!(
        outcomes(&s),
        [
            learn(2, 60),
            learn(2, 330), // Hard on the first step: avg(1m, 10m)
            learn(1, 600),
            review_card_state(review(4, 0, 2.5, 0)), // graduating_interval_easy
        ]
    );

    // Good → step 2 (10m). On the last step Hard repeats it and Good graduates.
    let step2 = after_waiting(s.good);
    let s = step2.next_states(&ctx);
    assert_eq!(s.current, step2);
    assert_eq!(
        outcomes(&s),
        [
            learn(2, 60),
            learn(1, 600),
            review_card_state(review(1, 0, 2.5, 0)), // graduating_interval_good
            review_card_state(review(4, 0, 2.5, 0)),
        ]
    );

    // Graduated (1d, ease 2.5), reviewed on time: hard 2, good 3 (2.5 rounds up), easy 4.
    let review1 = after_waiting(s.good);
    let s = review1.next_states(&ctx);
    assert_eq!(s.current, review1);
    assert_eq!(
        outcomes(&s),
        [
            relearn(1, 600, review(1, 0, 2.3, 1)),
            review_card_state(review(2, 0, 2.35, 0)),
            review_card_state(review(3, 0, 2.5, 0)),
            review_card_state(review(4, 0, 2.65, 0)),
        ]
    );

    // Good → 3d. On time: hard 3.6→4, good 7.5→8, easy 9.75→10.
    let review3 = after_waiting(s.good);
    let s = review3.next_states(&ctx);
    assert_eq!(
        outcomes(&s),
        [
            relearn(1, 600, review(1, 0, 2.3, 1)), // lapse: 3 × 0 → min 1d, ease −0.2
            review_card_state(review(4, 0, 2.35, 0)),
            review_card_state(review(8, 0, 2.5, 0)),
            review_card_state(review(10, 0, 2.65, 0)),
        ]
    );

    // Again → relearning at 10m. Hard on the single step = 1.5 × 10m; Good returns to the
    // stored lapse interval, Easy to it + 1 day; ease and lapses stay.
    let relearning = after_waiting(s.again);
    let s = relearning.next_states(&ctx);
    assert_eq!(s.current, relearning);
    assert_eq!(
        outcomes(&s),
        [
            relearn(1, 600, review(1, 0, 2.3, 1)),
            // Hard keeps the current step's elapsed 600 s, as Anki 26.09.4 does (P05.06a
            // next_states fixture `sm2_default/relearning`).
            {
                let mut hard = relearn(1, 900, review(1, 0, 2.3, 1));
                if let CardState::Normal(NormalState::Relearning(r)) = &mut hard {
                    r.learning.elapsed_secs = 600;
                }
                hard
            },
            review_card_state(review(1, 0, 2.3, 1)),
            review_card_state(review(2, 0, 2.3, 1)),
        ]
    );

    // Back in review at 1d with ease 2.3: hard 2, good 2.3→2 raised to hard+1 = 3, easy 4.
    let back = after_waiting(s.good);
    let s = back.next_states(&ctx);
    assert_eq!(
        outcomes(&s),
        [
            relearn(1, 600, review(1, 0, 2.1, 2)),
            review_card_state(review(2, 0, 2.5 - 0.2 - 0.15, 1)), // f32 like the card
            review_card_state(review(3, 0, 2.3, 1)),
            review_card_state(review(4, 0, 2.45, 1)),
        ]
    );
}

/// ANALYSIS §6.2: graduation uses the preset's intervals (rounded, at least 1 day, clamped
/// to the maximum) and initial ease; fuzz picks within the range.
#[test]
fn graduation_uses_preset_intervals_and_initial_ease() {
    let config = DeckConfigInner {
        learn_steps: vec![10.0],
        graduating_interval_good: 3,
        graduating_interval_easy: 7,
        initial_ease: 2.2,
        ..Default::default()
    };
    let mut ctx = ctx(&config);
    let last_step = LearnState {
        remaining_steps: 1,
        scheduled_secs: 600,
        elapsed_secs: 600,
        memory_state: None,
    };
    let s = last_step.next_states(&ctx);
    assert_eq!(s.good, review_card_state(review(3, 0, 2.2, 0)));
    assert_eq!(s.easy, review_card_state(review(7, 0, 2.2, 0)));

    // ANALYSIS §7: 3d fuzzes in 2..=4 (factor 0 → 2), 7d in 5..=9 (factor 0.99 → 9).
    ctx.fuzz_factor = Some(0.0);
    assert_eq!(
        last_step.next_states(&ctx).good,
        review_card_state(review(2, 0, 2.2, 0))
    );
    ctx.fuzz_factor = Some(0.99);
    assert_eq!(
        last_step.next_states(&ctx).easy,
        review_card_state(review(9, 0, 2.2, 0))
    );

    // Zero graduating intervals still give at least a day; the maximum caps them.
    let config = DeckConfigInner {
        learn_steps: vec![10.0],
        graduating_interval_good: 0,
        graduating_interval_easy: 400,
        maximum_review_interval: 100,
        ..Default::default()
    };
    let s = last_step.next_states(&ctx_off(&config));
    assert_eq!(s.good, review_card_state(review(1, 0, 2.5, 0)));
    assert_eq!(s.easy, review_card_state(review(100, 0, 2.5, 0)));
}

fn ctx_off(config: &DeckConfigInner) -> StateContext<'_> {
    ctx(config)
}

/// ANALYSIS §6.2: with no learning steps every button graduates (Again/Hard/Good with the
/// Good interval, Easy with the Easy interval).
#[test]
fn no_learning_steps_graduates_immediately() {
    let config = DeckConfigInner {
        learn_steps: Vec::new(),
        ..Default::default()
    };
    let ctx = ctx(&config);
    let s = CardState::Normal(NormalState::New(NewState { position: 0 })).next_states(&ctx);
    let good = review_card_state(review(1, 0, 2.5, 0));
    assert_eq!(
        outcomes(&s),
        [good, good, good, review_card_state(review(4, 0, 2.5, 0))]
    );
}

/// ANALYSIS §6.2: three steps; Hard keeps `remaining`, Good counts it down; steps of a day
/// or more are interday (shown in days by `maybe_as_days`).
#[test]
fn multi_step_learning_and_interday_steps() {
    let config = DeckConfigInner {
        learn_steps: vec![10.0, 1440.0, 4320.0],
        ..Default::default()
    };
    let ctx = ctx(&config);
    let s = CardState::Normal(NormalState::New(NewState { position: 0 })).next_states(&ctx);
    assert_eq!(s.again, learn(3, 600));
    assert_eq!(s.hard, learn(3, 43_500)); // avg(10m, 1d)
    assert_eq!(s.good, learn(2, DAY));
    let s = s.good.next_states(&ctx);
    assert_eq!(s.hard, learn(2, DAY));
    assert_eq!(s.good, learn(1, 3 * DAY));
    let s = s.good.next_states(&ctx);
    assert_eq!(s.hard, learn(1, 3 * DAY));
    assert_eq!(s.good, review_card_state(review(1, 0, 2.5, 0)));

    // Interday display: a 1-day step from mid-day reaches the next rollover → 1 day.
    assert_eq!(
        learn(2, DAY).interval_kind().maybe_as_days(3_600),
        interval_kind::IntervalKind::InDays(1)
    );
    assert_eq!(
        learn(1, 3 * DAY).interval_kind().maybe_as_days(3_600),
        interval_kind::IntervalKind::InDays(3)
    );
}

/// ANALYSIS §6.2/§6.4: relearning with two steps; Again restarts the steps and re-applies the
/// lapse rule to the stored interval (Anki's `failing_review_interval`), without a new lapse
/// or ease change. Good after the last step → stored interval; Easy → stored + 1.
#[test]
fn relearning_steps_and_graduation() {
    let config = DeckConfigInner {
        relearn_steps: vec![10.0, 60.0],
        lapse_multiplier: 0.5,
        minimum_lapse_interval: 2,
        ..Default::default()
    };
    let ctx = ctx(&config);
    // Lapse from a 100-day review: 100 × 0.5 = 50.
    let s = review_card_state(review(100, 100, 2.5, 0)).next_states(&ctx);
    let stored = review(50, 0, 2.3, 1);
    assert_eq!(s.again, relearn(2, 600, stored));

    let s = s.again.next_states(&ctx);
    assert_eq!(s.again, relearn(2, 600, review(25, 0, 2.3, 1)));
    assert_eq!(s.hard, relearn(2, 2_100, stored)); // avg(10m, 60m)
    assert_eq!(s.good, relearn(1, 3_600, stored));
    assert_eq!(s.easy, review_card_state(review(51, 0, 2.3, 1)));

    let s = s.good.next_states(&ctx);
    assert_eq!(s.hard, relearn(1, 3_600, stored));
    assert_eq!(s.good, review_card_state(stored));
    assert_eq!(s.easy, review_card_state(review(51, 0, 2.3, 1)));

    // Repeated relearning failures respect the minimum lapse interval.
    let low = relearn(1, 3_600, review(3, 0, 2.3, 1));
    assert_eq!(
        low.next_states(&ctx).again,
        relearn(2, 600, review(2, 0, 2.3, 1))
    );
}

/// ANALYSIS §7 (RULE), §8.3: a card leaving relearning under FSRS is fuzzed around its rounded
/// interval, as in Anki (states/relearning.rs:59, 108, 159, 193; fixture `load_balancer`,
/// `fsrs_relearning/*`). 5.4 days: the range is 4–6, not 4–7; 3.6 days: 3–5, not 2–5.
#[test]
fn fsrs_relearning_exit_is_fuzzed_around_the_rounded_interval() {
    use crate::cards::FsrsMemoryState;
    use crate::scheduler::fsrs::model::{FsrsItemState, FsrsNextStates};
    let config = DeckConfigInner {
        relearn_steps: Vec::new(),
        ..DeckConfigInner::default()
    };
    let days = |interval: f32, easy: f32, factor: f32| {
        let item = |interval| FsrsItemState {
            memory: FsrsMemoryState {
                stability: interval,
                difficulty: 5.0,
            },
            interval,
        };
        let mut ctx = ctx(&config);
        ctx.fuzz_factor = Some(factor);
        ctx.fsrs_next_states = Some(FsrsNextStates {
            again: item(interval),
            hard: item(interval),
            good: item(interval),
            easy: item(easy),
        });
        let states = relearn(1, 600, review(1, 0, 2.3, 1)).next_states(&ctx);
        outcomes(&states).map(|state| match state {
            CardState::Normal(NormalState::Review(r)) => r.scheduled_days,
            other => panic!("{other:?}"),
        })
    };
    // Easy's minimum is one more than the fuzzed *unrounded* Good, as in Anki (:190-192): 5.4 at
    // 0.9 gives 7, so Easy is picked from 8–11.
    assert_eq!(days(5.4, 9.45, 0.9), [6, 6, 6, 11]);
    assert_eq!(days(3.6, 7.5, 0.0), [3, 3, 3, 6]);
    assert_eq!(days(3.6, 7.5, 0.99), [5, 5, 5, 10]);
}

/// ANALYSIS §6.2: relearning that lost its steps (preset changed) returns to Review.
#[test]
fn relearning_without_steps_returns_to_review() {
    let config = DeckConfigInner {
        relearn_steps: Vec::new(),
        ..Default::default()
    };
    let ctx = ctx(&config);
    let stored = review(5, 0, 2.3, 1);
    let s = relearn(1, 600, stored).next_states(&ctx);
    assert_eq!(
        outcomes(&s),
        [
            review_card_state(stored),
            review_card_state(stored),
            review_card_state(stored),
            review_card_state(review(6, 0, 2.3, 1)),
        ]
    );
}

fn filtered_ctx(config: &DeckConfigInner, reschedule: bool) -> StateContext<'_> {
    let mut ctx = ctx(config);
    ctx.filtered = Some(FilteredContext {
        reschedule,
        preview_delays: PreviewDelays {
            again: 60,
            hard: 600,
            good: 0,
        },
    });
    ctx
}

fn preview(scheduled_secs: u32, finished: bool) -> CardState {
    CardState::Filtered(FilteredState::Preview(PreviewState {
        scheduled_secs,
        finished,
    }))
}

fn rescheduling(original_state: CardState) -> CardState {
    match original_state {
        CardState::Normal(original_state) => {
            CardState::Filtered(FilteredState::Rescheduling(ReschedulingFilterState {
                original_state,
            }))
        }
        other => panic!("expected a normal state, got {other:?}"),
    }
}

/// ANALYSIS §18: preview decks use their delays (0 = return home); Easy always returns home.
#[test]
fn preview_uses_deck_delays() {
    let config = DeckConfigInner::default();
    let ctx = filtered_ctx(&config, false);
    let current = preview(60, false);
    let s = current.next_states(&ctx);
    assert_eq!(s.current, current);
    assert_eq!(
        outcomes(&s),
        [
            preview(60, false),
            preview(600, false),
            preview(0, true),
            preview(0, true),
        ]
    );
    assert_eq!(
        preview(600, false).interval_kind(),
        interval_kind::IntervalKind::InSecs(600)
    );
}

/// ANALYSIS §18, §6.5: rescheduling decks wrap the normal outcomes; an early review uses the
/// early-review intervals (no fuzz).
#[test]
fn rescheduling_wraps_normal_outcomes_and_reviews_early() {
    let config = DeckConfigInner::default();
    let ctx = filtered_ctx(&config, true);

    // Due in 8 days (2 of 10 elapsed): hard max(2×1.2, 10×0.6) = 6, good max(2×2.5, 10) = 10,
    // easy 10 × (1.3 − 0.15) = 11.5 → 12.
    let early = rescheduling(review_card_state(review(10, 2, 2.5, 0)));
    let s = early.next_states(&ctx);
    assert_eq!(s.current, early);
    assert_eq!(
        outcomes(&s),
        [
            rescheduling(relearn(1, 600, review(1, 0, 2.3, 1))),
            // Review outcomes take the card home: plain normal states, as Anki 26.09.4
            // (PARITY-LB `filtered_resched`; this test wrapped them before P04.05 r3).
            review_card_state(review(6, 0, 2.35, 0)),
            review_card_state(review(10, 0, 2.5, 0)),
            review_card_state(review(12, 0, 2.65, 0)),
        ]
    );

    // A new card in a rescheduling deck learns normally, still wrapped.
    let new = rescheduling(CardState::Normal(NormalState::New(NewState {
        position: 3,
    })));
    let s = new.next_states(&ctx);
    assert_eq!(s.current, new);
    assert_eq!(s.good, rescheduling(learn(1, 600)));
    // Easy graduates to Review: unwrapped, as Anki (changed in P04.05 r3, see above).
    assert_eq!(s.easy, review_card_state(review(4, 0, 2.5, 0)));
    assert_eq!(
        s.good.interval_kind(),
        interval_kind::IntervalKind::InSecs(600)
    );

    // Outside a filtered deck the wrapper is dropped.
    let s = early.next_states(&ctx_off(&config));
    assert_eq!(s.good, review_card_state(review(10, 0, 2.5, 0)));
}

// ---- Collection ----

const NOW: i64 = 1_710_084_600;

fn stored_card(col: &mut Collection, ctype: CardType, queue: CardQueue, due: i32) -> Card {
    let mut card = Card {
        deck_id: DeckId(1),
        ctype,
        queue,
        due,
        interval: if ctype == CardType::Review { 10 } else { 0 },
        ease_factor: if ctype == CardType::Review { 2500 } else { 0 },
        ..Default::default()
    };
    col.add_card(&mut card).unwrap();
    card
}

/// ANALYSIS §5: `get_scheduling_states` reads the stored card, its preset and today's timing.
#[test]
fn get_scheduling_states_for_stored_cards() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    // SM-2 fixture: FSRS defaults to on for new collections (Q10).
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();

    let new = stored_card(&mut col, CardType::New, CardQueue::New, 5);
    let s = col.get_scheduling_states(new.id).unwrap();
    assert_eq!(
        s.current,
        CardState::Normal(NormalState::New(NewState { position: 5 }))
    );
    assert_eq!(
        outcomes(&s),
        [
            learn(2, 60),
            learn(2, 330),
            learn(1, 600),
            review_card_state(review(4, 0, 2.5, 0)),
        ]
    );

    // A 10-day review due today: on time, so hard 12, good 25, easy 33 (fuzz off).
    let rev = stored_card(&mut col, CardType::Review, CardQueue::Review, today);
    let s = col.get_scheduling_states(rev.id).unwrap();
    assert_eq!(s.current, review_card_state(review(10, 10, 2.5, 0)));
    assert_eq!(s.good, review_card_state(review(25, 0, 2.5, 0)));
    assert_eq!(s.easy, review_card_state(review(33, 0, 2.65, 0)));

    let err = col.get_scheduling_states(CardId(42)).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}

/// ANALYSIS §4, §6.2: button seconds — intraday delays as seconds, delays reaching the
/// rollover and review days as whole days.
#[test]
fn answer_button_intervals_follow_study_day_rules() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    // SM-2 fixture: FSRS defaults to on for new collections (Q10).
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    let until_rollover = col.timing_today().unwrap().secs_until_rollover();
    assert!(
        until_rollover > 600,
        "fixture needs room before the rollover"
    );
    let new = stored_card(&mut col, CardType::New, CardQueue::New, 0);
    let s = col.get_scheduling_states(new.id).unwrap();
    assert_eq!(
        col.answer_button_intervals_secs(&s).unwrap(),
        [60, 330, 600, 4 * DAY]
    );

    let crossing = SchedulingStates {
        current: s.current,
        again: learn(1, until_rollover - 1),
        hard: learn(1, until_rollover),
        good: learn(1, until_rollover + DAY),
        easy: preview(0, true),
    };
    assert_eq!(
        col.answer_button_intervals_secs(&crossing).unwrap(),
        [until_rollover - 1, DAY, 2 * DAY, 0]
    );
}
