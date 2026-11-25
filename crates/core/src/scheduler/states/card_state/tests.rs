//! State derivation and context tests (P03.02). ANALYSIS §5 (RULE), §6.2, §7, §18.

use super::current_state;
use crate::cards::{Card, CardData, CardQueue, CardType, FsrsMemoryState};
use crate::collection::Collection;
use crate::deckconfig::DeckConfigInner;
use crate::decks::{DeckKind, FilteredDeck, NormalDeck};
use crate::error::AppErrorKind;
use crate::ids::{CardId, DeckConfigId, DeckId};
use crate::scheduler::fuzz::{FuzzMode, fuzz_seed, learning_ivl_with_fuzz};
use crate::scheduler::states::context::{FilteredContext, PreviewDelays, StateContext};
use crate::scheduler::states::{
    CardState, FilteredState, LearnState, NewState, NormalState, PreviewState, RelearnState,
    ReschedulingFilterState, ReviewState,
};
use crate::scheduler::timing::SchedTimingToday;
use crate::time::{FixedClock, TimestampSecs};

const NOW: i64 = 1_710_084_600;
const TODAY: u32 = 100;

fn timing() -> SchedTimingToday {
    SchedTimingToday {
        now: TimestampSecs(NOW),
        days_elapsed: TODAY,
        next_day_at: TimestampSecs(NOW + 3_600),
    }
}

fn normal() -> DeckKind {
    DeckKind::Normal(NormalDeck {
        config_id: DeckConfigId::DEFAULT,
        ..Default::default()
    })
}

fn filtered(reschedule: bool) -> DeckKind {
    DeckKind::Filtered(FilteredDeck {
        reschedule,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    })
}

fn card(ctype: CardType, queue: CardQueue, due: i32) -> Card {
    Card {
        id: CardId(1_700_000_000_000),
        deck_id: DeckId(1),
        ctype,
        queue,
        due,
        interval: 10,
        ease_factor: 2500,
        reps: 5,
        lapses: 1,
        remaining_steps: 0,
        ..Default::default()
    }
}

fn state_in(card: &Card, config: &DeckConfigInner, deck: &DeckKind, fuzz: FuzzMode) -> CardState {
    let ctx = StateContext::new(config, deck, card, fuzz);
    current_state(card, &timing(), &ctx)
}

fn state(card: &Card) -> CardState {
    state_in(card, &DeckConfigInner::default(), &normal(), FuzzMode::Off)
}

fn learn(remaining_steps: u32, scheduled_secs: u32, elapsed_secs: u32) -> LearnState {
    LearnState {
        remaining_steps,
        scheduled_secs,
        elapsed_secs,
        memory_state: None,
    }
}

fn review(scheduled_days: u32, elapsed_days: u32) -> ReviewState {
    ReviewState {
        scheduled_days,
        elapsed_days,
        ease_factor: 2.5,
        lapses: 1,
        leeched: false,
        memory_state: None,
    }
}

fn normal_state(state: CardState) -> NormalState {
    match state {
        CardState::Normal(n) => n,
        other => panic!("expected a normal state, got {other:?}"),
    }
}

// ---- New (type 0) ----

/// ANALYSIS §5: a new card's state is its position (= `due`, never negative).
#[test]
fn new_card_position_is_due() {
    let c = card(CardType::New, CardQueue::New, 42);
    assert_eq!(
        state(&c),
        CardState::Normal(NormalState::New(NewState { position: 42 }))
    );
    let c = card(CardType::New, CardQueue::New, -5);
    assert_eq!(
        normal_state(state(&c)),
        NormalState::New(NewState { position: 0 })
    );
}

// ---- Learning (type 1) ----

/// ANALYSIS §5/§6.2: intraday learning (queue 1): `due` is a timestamp; elapsed = now − (due −
/// step); the step comes from `left % 1000`.
#[test]
fn intraday_learning_state() {
    // Steps [1, 10]; 2 left → on the 1 min step, answered 30 s ago.
    let mut c = card(CardType::Learn, CardQueue::Learn, (NOW + 30) as i32);
    c.remaining_steps = 2;
    assert_eq!(
        normal_state(state(&c)),
        NormalState::Learning(learn(2, 60, 30))
    );
    // Legacy "today" thousands are ignored; 1 left → 10 min step.
    c.remaining_steps = 1001;
    c.due = (NOW + 600 - 125) as i32;
    assert_eq!(
        normal_state(state(&c)),
        NormalState::Learning(learn(1, 600, 125))
    );
}

/// ANALYSIS §7: the due time of an intraday step included learning fuzz seeded with the
/// reps before that answer (`reps − 1`), so elapsed time replays it.
#[test]
fn intraday_learning_replays_the_step_fuzz() {
    let mut c = card(CardType::Learn, CardQueue::Learn, 0);
    c.remaining_steps = 1;
    let fuzzed = learning_ivl_with_fuzz(fuzz_seed(c.id, c.reps - 1, FuzzMode::On), 600);
    assert!((600..750).contains(&fuzzed));
    let answered_at = NOW - 200;
    c.due = (answered_at + i64::from(fuzzed)) as i32;
    let s = state_in(&c, &DeckConfigInner::default(), &normal(), FuzzMode::On);
    assert_eq!(normal_state(s), NormalState::Learning(learn(1, 600, 200)));
    // Fuzz off: the plain step is assumed.
    let s = state_in(&c, &DeckConfigInner::default(), &normal(), FuzzMode::Off);
    let naive = NOW - (c.due as i64 - 600);
    assert_eq!(
        normal_state(s),
        NormalState::Learning(learn(1, 600, naive as u32))
    );
}

/// ANALYSIS §5/§6.2: interday learning (queue 3): `due` is a day number; elapsed is whole days
/// since the answer, at least one day for a short step pushed past the rollover.
#[test]
fn interday_learning_state() {
    let config = DeckConfigInner {
        learn_steps: vec![10.0, 2880.0],
        ..Default::default()
    };
    // On the 2-day step, due tomorrow → answered yesterday.
    let mut c = card(CardType::Learn, CardQueue::DayLearn, TODAY as i32 + 1);
    c.remaining_steps = 1;
    let s = state_in(&c, &config, &normal(), FuzzMode::Off);
    assert_eq!(
        normal_state(s),
        NormalState::Learning(learn(1, 172_800, 86_400))
    );
    // Overdue by 3 days → 5 days elapsed.
    c.due = TODAY as i32 - 3;
    let s = state_in(&c, &config, &normal(), FuzzMode::Off);
    assert_eq!(
        normal_state(s),
        NormalState::Learning(learn(1, 172_800, 5 * 86_400))
    );
    // A 10 min step that crossed the rollover counts as one day.
    c.remaining_steps = 2;
    c.due = TODAY as i32;
    let s = state_in(&c, &config, &normal(), FuzzMode::Off);
    assert_eq!(
        normal_state(s),
        NormalState::Learning(learn(2, 600, 86_400))
    );
    // Due further out than the step (shouldn't happen): clamped to 0, not wrapped.
    c.due = TODAY as i32 + 5;
    let s = state_in(&c, &config, &normal(), FuzzMode::Off);
    assert_eq!(normal_state(s), NormalState::Learning(learn(2, 600, 0)));
}

/// ANALYSIS §6.2: a learning card in a preset without steps has a 0 s current step.
#[test]
fn learning_without_steps() {
    let config = DeckConfigInner {
        learn_steps: Vec::new(),
        ..Default::default()
    };
    let mut c = card(CardType::Learn, CardQueue::Learn, NOW as i32);
    c.remaining_steps = 1;
    let s = state_in(&c, &config, &normal(), FuzzMode::Off);
    assert_eq!(normal_state(s), NormalState::Learning(learn(1, 0, 0)));
}

// ---- Review (type 2) ----

/// ANALYSIS §5/§6.1: elapsed days = interval − (due − today); outside filtered decks `due` is
/// capped at today, so a card shown early counts its full interval.
#[test]
fn review_state_elapsed_days() {
    let mut c = card(CardType::Review, CardQueue::Review, TODAY as i32);
    assert_eq!(normal_state(state(&c)), NormalState::Review(review(10, 10)));
    c.due = TODAY as i32 - 5;
    assert_eq!(normal_state(state(&c)), NormalState::Review(review(10, 15)));
    c.due = TODAY as i32 + 3;
    assert_eq!(normal_state(state(&c)), NormalState::Review(review(10, 10)));
}

/// ANALYSIS §3.3/§5: ease is stored in permille; FSRS memory comes from `cards.data`.
#[test]
fn review_state_carries_ease_lapses_and_memory() {
    let mut c = card(CardType::Review, CardQueue::Review, TODAY as i32);
    c.ease_factor = 1300;
    c.lapses = 4;
    c.data = CardData {
        fsrs_stability: Some(12.5),
        fsrs_difficulty: Some(6.0),
        ..Default::default()
    };
    let memory = Some(FsrsMemoryState {
        stability: 12.5,
        difficulty: 6.0,
    });
    assert_eq!(
        normal_state(state(&c)),
        NormalState::Review(ReviewState {
            ease_factor: 1.3,
            lapses: 4,
            memory_state: memory,
            ..review(10, 10)
        })
    );
    // Only one of s/d set → no memory state.
    c.data.fsrs_difficulty = None;
    match normal_state(state(&c)) {
        NormalState::Review(r) => assert_eq!(r.memory_state, None),
        other => panic!("{other:?}"),
    }
}

// ---- Relearning (type 3) ----

/// ANALYSIS §5/§6.4: relearning = relearn-step learning state + the review state with
/// elapsed = scheduled = interval.
#[test]
fn relearning_state_intraday_and_interday() {
    let mut c = card(
        CardType::Relearn,
        CardQueue::Learn,
        (NOW + 600 - 120) as i32,
    );
    c.remaining_steps = 1;
    c.interval = 3;
    assert_eq!(
        normal_state(state(&c)),
        NormalState::Relearning(RelearnState {
            learning: learn(1, 600, 120),
            review: review(3, 3),
        })
    );
    // Interday relearning step (2 days), due tomorrow.
    let config = DeckConfigInner {
        relearn_steps: vec![2880.0],
        ..Default::default()
    };
    c.queue = CardQueue::DayLearn;
    c.due = TODAY as i32 + 1;
    let s = state_in(&c, &config, &normal(), FuzzMode::Off);
    assert_eq!(
        normal_state(s),
        NormalState::Relearning(RelearnState {
            learning: learn(1, 172_800, 86_400),
            review: review(3, 3),
        })
    );
}

// ---- Suspended / buried: the type decides ----

/// ANALYSIS §3.3/§5: suspended and buried cards keep their type's state; learning elapsed
/// time is only computed for queues 1 and 3.
#[test]
fn suspended_and_buried_cards_keep_their_type_state() {
    let c = card(CardType::Review, CardQueue::Suspended, TODAY as i32 - 2);
    assert_eq!(normal_state(state(&c)), NormalState::Review(review(10, 12)));
    let c = card(CardType::New, CardQueue::SchedBuried, 7);
    assert_eq!(
        normal_state(state(&c)),
        NormalState::New(NewState { position: 7 })
    );
    let mut c = card(CardType::Learn, CardQueue::UserBuried, (NOW - 999) as i32);
    c.remaining_steps = 2;
    assert_eq!(
        normal_state(state(&c)),
        NormalState::Learning(learn(2, 60, 0))
    );
    let mut c = card(CardType::Relearn, CardQueue::Suspended, TODAY as i32);
    c.remaining_steps = 1;
    assert_eq!(
        normal_state(state(&c)),
        NormalState::Relearning(RelearnState {
            learning: learn(1, 600, 0),
            review: review(10, 10),
        })
    );
}

// ---- Filtered decks ----

fn in_filtered(mut c: Card, original_due: i32) -> Card {
    c.original_deck_id = c.deck_id;
    c.deck_id = DeckId(99);
    c.original_due = original_due;
    c
}

fn rescheduling(state: CardState) -> NormalState {
    match state {
        CardState::Filtered(FilteredState::Rescheduling(ReschedulingFilterState {
            original_state,
        })) => original_state,
        other => panic!("expected Rescheduling, got {other:?}"),
    }
}

/// ANALYSIS §18: a rescheduling filtered deck wraps the normal state, using `odue`, so early
/// reviews see the real elapsed days.
#[test]
fn rescheduling_filtered_deck_wraps_the_normal_state() {
    let deck = filtered(true);
    let config = DeckConfigInner::default();
    let c = in_filtered(
        card(CardType::Review, CardQueue::Review, -100_000),
        TODAY as i32 + 3,
    );
    let s = state_in(&c, &config, &deck, FuzzMode::Off);
    assert_eq!(rescheduling(s), NormalState::Review(review(10, 7)));
    // Overdue review in a filtered deck.
    let c = in_filtered(
        card(CardType::Review, CardQueue::Review, -100_000),
        TODAY as i32 - 2,
    );
    let s = state_in(&c, &config, &deck, FuzzMode::Off);
    assert_eq!(rescheduling(s), NormalState::Review(review(10, 12)));
    // New card: position from `odue`.
    let c = in_filtered(card(CardType::New, CardQueue::New, -100_000), 17);
    let s = state_in(&c, &config, &deck, FuzzMode::Off);
    assert_eq!(rescheduling(s), NormalState::New(NewState { position: 17 }));
    // Intraday learning card: `odue` 0 → its own `due`.
    let mut c = in_filtered(
        card(CardType::Learn, CardQueue::Learn, (NOW + 15) as i32),
        0,
    );
    c.remaining_steps = 2;
    let s = state_in(&c, &config, &deck, FuzzMode::Off);
    assert_eq!(rescheduling(s), NormalState::Learning(learn(2, 60, 45)));
    // Interday relearning card with `odue`.
    let mut c = in_filtered(
        card(CardType::Relearn, CardQueue::DayLearn, -100_000),
        TODAY as i32,
    );
    c.remaining_steps = 1;
    let s = state_in(&c, &config, &deck, FuzzMode::Off);
    assert_eq!(
        rescheduling(s),
        NormalState::Relearning(RelearnState {
            learning: learn(1, 600, 86_400),
            review: review(10, 10),
        })
    );
}

/// ANALYSIS §18: a non-rescheduling filtered deck previews every card type with the Again
/// preview delay as the current step.
#[test]
fn preview_filtered_deck_yields_preview_state() {
    let deck = filtered(false);
    let config = DeckConfigInner::default();
    let preview = CardState::Filtered(FilteredState::Preview(PreviewState {
        scheduled_secs: 60,
        finished: false,
    }));
    for (ctype, queue) in [
        (CardType::New, CardQueue::New),
        (CardType::Learn, CardQueue::Learn),
        (CardType::Learn, CardQueue::DayLearn),
        (CardType::Review, CardQueue::Review),
        (CardType::Review, CardQueue::PreviewRepeat),
        (CardType::Relearn, CardQueue::Learn),
    ] {
        let c = in_filtered(card(ctype, queue, 5), TODAY as i32);
        assert_eq!(
            state_in(&c, &config, &deck, FuzzMode::Off),
            preview,
            "{ctype:?}/{queue:?}"
        );
    }
}

// ---- StateContext ----

/// ANALYSIS §3.6/§6: the context mirrors the preset; fuzz factor = factor(seed id + reps).
#[test]
fn context_mirrors_the_preset() {
    let config = DeckConfigInner {
        graduating_interval_good: 2,
        graduating_interval_easy: 5,
        initial_ease: 2.3,
        hard_multiplier: 1.1,
        easy_multiplier: 1.4,
        interval_multiplier: 0.9,
        maximum_review_interval: 365,
        leech_threshold: 6,
        lapse_multiplier: 0.5,
        minimum_lapse_interval: 2,
        ..Default::default()
    };
    let mut c = card(CardType::Review, CardQueue::Review, 0);
    let ctx = StateContext::new(&config, &normal(), &c, FuzzMode::Off);
    assert_eq!(ctx.fuzz_factor, None);
    assert_eq!(ctx.fsrs_next_states, None);
    assert_eq!(ctx.steps.current_delay_secs(2), 60);
    assert_eq!(ctx.relearn_steps.current_delay_secs(1), 600);
    assert_eq!(
        (ctx.graduating_interval_good, ctx.graduating_interval_easy),
        (2, 5)
    );
    assert_eq!(ctx.initial_ease_factor, 2.3);
    assert_eq!(
        (
            ctx.hard_multiplier,
            ctx.easy_multiplier,
            ctx.interval_multiplier
        ),
        (1.1, 1.4, 0.9)
    );
    assert_eq!((ctx.maximum_review_interval, ctx.leech_threshold), (365, 6));
    assert_eq!((ctx.lapse_multiplier, ctx.minimum_lapse_interval), (0.5, 2));
    assert_eq!(ctx.filtered, None);
    assert!(!ctx.in_filtered_deck());

    // ANALYSIS §7 golden: seed 42 → 0.13340974.
    c.id = CardId(40);
    c.reps = 2;
    let ctx = StateContext::new(&config, &normal(), &c, FuzzMode::On);
    assert_eq!(ctx.fuzz_factor, Some(0.133_409_74));
}

/// ANALYSIS §18: in a filtered deck the context carries reschedule + preview delays.
#[test]
fn context_in_filtered_deck() {
    let config = DeckConfigInner::default();
    let c = card(CardType::New, CardQueue::New, 0);
    let ctx = StateContext::new(&config, &filtered(false), &c, FuzzMode::Off);
    assert_eq!(
        ctx.filtered,
        Some(FilteredContext {
            reschedule: false,
            preview_delays: PreviewDelays {
                again: 60,
                hard: 600,
                good: 0,
            },
        })
    );
    assert!(ctx.in_filtered_deck());
}

/// ANALYSIS §6.1: maximum ≥ 1; minimum clamped into `1..=maximum`.
#[test]
fn min_and_max_review_intervals() {
    let mut config = DeckConfigInner::default();
    let c = card(CardType::Review, CardQueue::Review, 0);
    let ctx = StateContext::new(&config, &normal(), &c, FuzzMode::Off);
    assert_eq!(ctx.min_and_max_review_intervals(0), (1, 36_500));
    assert_eq!(ctx.min_and_max_review_intervals(7), (7, 36_500));
    config.maximum_review_interval = 0;
    let ctx = StateContext::new(&config, &normal(), &c, FuzzMode::Off);
    assert_eq!(ctx.min_and_max_review_intervals(7), (1, 1));
    config.maximum_review_interval = 5;
    let ctx = StateContext::new(&config, &normal(), &c, FuzzMode::Off);
    assert_eq!(ctx.min_and_max_review_intervals(9), (5, 5));
}

// ---- Collection lookup ----

fn link(col: &mut Collection, id: DeckId, config: DeckConfigId) {
    let mut deck = col.get_deck(id).unwrap().unwrap();
    match &mut deck.kind {
        DeckKind::Normal(normal) => normal.config_id = config,
        DeckKind::Filtered(_) => panic!("filtered"),
    }
    col.update_deck(deck).unwrap();
}

/// ANALYSIS §3.6/§18: the preset is the current deck's, or the home deck's in a filtered
/// deck; the collection's fuzz mode is used.
#[test]
fn card_scheduling_inputs_resolve_deck_and_preset() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let inner = DeckConfigInner {
        learn_steps: vec![3.0],
        ..Default::default()
    };
    let preset = col.add_deck_config("Fast", Some(inner)).unwrap().output;
    let home = col.add_deck("Home").unwrap().output;
    link(&mut col, home, preset);
    let filtered_id = col.add_deck("Filtered").unwrap().output;
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![
                serde_json::to_string(&filtered(true)).unwrap(),
                filtered_id.0
            ],
        )
        .unwrap();

    let mut c = card(CardType::New, CardQueue::New, 1);
    c.deck_id = home;
    let inputs = col.card_scheduling_inputs(&c).unwrap();
    assert_eq!(inputs.config.id, preset);
    assert_eq!(inputs.fuzz_mode, FuzzMode::Off);
    let ctx = inputs.state_context(&c);
    assert_eq!(ctx.steps.current_delay_secs(1), 180);
    assert!(!ctx.in_filtered_deck());

    c.original_deck_id = home;
    c.deck_id = filtered_id;
    let inputs = col.card_scheduling_inputs(&c).unwrap();
    assert_eq!(inputs.config.id, preset);
    let ctx = inputs.state_context(&c);
    assert_eq!(ctx.steps.current_delay_secs(1), 180);
    assert!(ctx.in_filtered_deck());

    c.deck_id = DeckId(12_345);
    let err = col.card_scheduling_inputs(&c).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}
