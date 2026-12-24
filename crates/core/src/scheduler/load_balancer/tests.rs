//! Load balancer and Easy Days (P04.05). ANALYSIS §7, §3.6 (RULE); formulas per
//! `tools/parity/anki-ref/rslib/src/scheduler/states/load_balancer.rs`.

use std::collections::HashMap;

use super::*;
use crate::cards::{CardQueue, CardType};
use crate::ids::{CardId, DeckId, NoteId};
use crate::scheduler::answering::CardAnswer;
use crate::scheduler::fuzz::constrained_fuzz_bounds;
use crate::scheduler::queue::CardQueues;
use crate::scheduler::states::{CardState, NormalState, Rating};
use crate::time::{FixedClock, TimestampSecs};

/// 2024-03-10 15:30 UTC, a Sunday; the study day began at 04:00.
const NOW: i64 = 1_710_084_600;

const NORMAL: [EasyDay; 7] = [EasyDay::Normal; 7];

fn empty_days() -> Vec<usize> {
    vec![0; LOAD_BALANCE_DAYS]
}

fn classes(percentages: [f32; 7]) -> [EasyDay; 7] {
    easy_days_classes(&percentages).unwrap()
}

fn pick_counts(lb: &LoadBalancer, interval: f32, seeds: u64) -> HashMap<u32, u32> {
    let mut counts = HashMap::new();
    for seed in 0..seeds {
        let d = lb.find_interval(interval, 1, 36_500, Some(seed)).unwrap();
        *counts.entry(d).or_default() += 1;
    }
    counts
}

/// ANALYSIS §7: a day without reviews weighs exactly 1 (modifiers ignored); otherwise
/// `(1/n)^2.15 × (1/target)^3 × sibling × easy_days`.
/// (Round-1 expectations were `(1/n)² × 1/target` and a flat sibling ×0.001 applied to empty
/// days too; Anki's code differs, see the P04.05 report.)
#[test]
fn day_weights() {
    assert_eq!(day_weight(0, 10, 1.0, 1.0), 1.0);
    assert_eq!(day_weight(0, 4, 0.000_001, EASY_DAYS_MINIMUM), 1.0);
    let want = 0.5f32.powf(2.15) * 0.001;
    assert!((day_weight(2, 10, 1.0, 1.0) - want).abs() < 1e-9);
    let want = (1.0 / 64.0) * 0.2 * EASY_DAYS_MINIMUM;
    assert!((day_weight(1, 4, 0.2, EASY_DAYS_MINIMUM) - want).abs() < 1e-12);
}

/// Anki's sibling modifier table by distance −5..=5 (several siblings multiply).
#[test]
fn sibling_modifier_by_distance() {
    assert_eq!(sibling_modifier(20, &[]), 1.0);
    assert_eq!(sibling_modifier(20, &[20]), 0.000_001);
    for (target, want) in [(15u32, 1.0f32), (16, 0.8), (17, 0.6), (18, 0.4), (19, 0.2)] {
        assert_eq!(sibling_modifier(target, &[20]), want, "{target}");
        assert_eq!(
            sibling_modifier(40 - target, &[20]),
            want,
            "{}",
            40 - target
        );
    }
    assert_eq!(sibling_modifier(10, &[20]), 1.0);
    assert!((sibling_modifier(20, &[19, 21]) - 0.04).abs() < 1e-7);
}

/// Easy Days classes: 1.0 Normal, 0.0 Minimum, else Reduced; empty → all Normal; a length
/// other than 7 → none.
#[test]
fn easy_days_classes_parse() {
    assert_eq!(easy_days_classes(&[]), Some(NORMAL));
    let c = classes([1.0, 0.0, 0.5, 0.99, 0.01, 1.0, 1.0]);
    assert_eq!(c[0], EasyDay::Normal);
    assert_eq!(c[1], EasyDay::Minimum);
    assert!(c[2..5].iter().all(|&d| d == EasyDay::Reduced));
    assert_eq!(easy_days_classes(&[1.0; 3]), None);
}

/// ANALYSIS §3.6: Normal 1, Minimum 0.0001; a Reduced day is Minimum when
/// `reviews / 0.5 > other_reviews / (total_percents − 0.5)`.
/// (Round-1 expected 0.0 for 0 % and also discouraged Normal days over their share; Anki
/// never discourages Normal days.)
#[test]
fn easy_days_modifier_table() {
    let mut easy = [1.0; 7];
    easy[6] = 0.0; // Sunday: Minimum
    easy[5] = 0.5; // Saturday: Reduced
    let easy = classes(easy);
    // Saturday: 10 / 0.5 = 20 > 10 / (1.5001 − 0.5) ≈ 10 → Minimum.
    let m = easy_days_modifiers(&easy, &[4, 5, 6], &[10, 10, 0]);
    assert_eq!(m, vec![1.0, EASY_DAYS_MINIMUM, EASY_DAYS_MINIMUM]);
    // Saturday: 8 > 10 / 1.0? no → Normal; Friday is Normal regardless.
    let m = easy_days_modifiers(&easy, &[4, 5], &[10, 4]);
    assert_eq!(m, vec![1.0, 1.0]);
    // Saturday: 8 > 6 / 1.0 → Minimum.
    let m = easy_days_modifiers(&easy, &[4, 5], &[6, 4]);
    assert_eq!(m, vec![1.0, EASY_DAYS_MINIMUM]);
    // Only Saturday in range: 0.5 − 0.5 = 0 → x / 0 compares false → Normal (Anki's f32).
    assert_eq!(easy_days_modifiers(&easy, &[5], &[3]), vec![1.0]);
    // All normal and equal: neutral.
    assert_eq!(
        easy_days_modifiers(&NORMAL, &[0, 1, 2], &[3, 3, 3]),
        vec![1.0; 3]
    );
}

/// ANALYSIS §7: no fuzz seed, or an interval/minimum beyond 90 days → plain fuzz. The interval is
/// cut to whole days first (Anki `interval as usize > 90`, states/load_balancer.rs:220), so 90.5
/// days are still balanced.
/// (Round 1 also expected a fallback when every weekday is 0 %; in Anki empty days still weigh
/// 1 and busy ones 0.0001×, so a pick is always made. Malformed Easy Days now give no
/// balancer instead, see `load_balancer_is_opt_in`.)
#[test]
fn falls_back_without_seed_or_far_out() {
    let lb = LoadBalancer::new(empty_days(), Vec::new(), NORMAL, 0);
    assert_eq!(lb.find_interval(10.0, 1, 100, None), None);
    assert_eq!(lb.find_interval(91.0, 1, 1000, Some(1)), None);
    assert!(lb.find_interval(90.5, 1, 1000, Some(1)).is_some());
    assert_eq!(lb.find_interval(10.0, 91, 1000, Some(1)), None);
    let lb = LoadBalancer::new(vec![1; LOAD_BALANCE_DAYS], Vec::new(), classes([0.0; 7]), 0);
    assert!(lb.find_interval(10.0, 1, 100, Some(1)).is_some());
}

/// ANALYSIS §7: the pick stays in the fuzz range and is deterministic per seed.
#[test]
fn picks_within_fuzz_bounds_deterministically() {
    let lb = LoadBalancer::new(empty_days(), Vec::new(), NORMAL, 0);
    let (lower, upper) = constrained_fuzz_bounds(30.0, 1, 36_500);
    for seed in 0..200 {
        let a = lb.find_interval(30.0, 1, 36_500, Some(seed)).unwrap();
        assert!((lower..=upper).contains(&a));
        assert_eq!(lb.find_interval(30.0, 1, 36_500, Some(seed)), Some(a));
    }
}

/// ANALYSIS §3.6: with Sunday at 0 %, nothing lands on a Sunday when another day is in range.
/// (Changed setup: every day now has one review, because in Anki an empty day weighs 1 and
/// ignores Easy Days.)
#[test]
fn zero_percent_weekday_is_avoided() {
    let mut easy = [1.0; 7];
    easy[6] = 0.0;
    // Today is Monday (0): day d is weekday d % 7; Sundays are d = 6, 13, 20, ...
    let lb = LoadBalancer::new(vec![1; LOAD_BALANCE_DAYS], Vec::new(), classes(easy), 0);
    for interval in [6.0f32, 13.0, 20.0, 27.0] {
        for (day, _) in pick_counts(&lb, interval, 300) {
            assert_ne!(day % 7, 6, "interval {interval} landed on Sunday ({day})");
        }
    }
}

/// ANALYSIS §7: a synthetic spike is flattened: the busy day is picked far less than the
/// empty days around it; a sibling's (busy) day is avoided.
#[test]
fn spike_is_flattened_and_siblings_avoided() {
    let mut days = empty_days();
    days[20] = 50;
    let lb = LoadBalancer::new(days.clone(), Vec::new(), NORMAL, 0);
    let counts = pick_counts(&lb, 20.0, 1_000);
    let busy = counts.get(&20).copied().unwrap_or(0);
    assert!(busy < 5, "busy day picked {busy} times: {counts:?}");
    assert!(counts.len() >= 3);

    // Every day has one review; the sibling is due on day 21.
    let lb = LoadBalancer::new(vec![1; LOAD_BALANCE_DAYS], vec![21], NORMAL, 0);
    let counts = pick_counts(&lb, 20.0, 1_000);
    assert!(counts.get(&21).copied().unwrap_or(0) < 5, "{counts:?}");
}

// ---- Collection ----

fn col() -> Collection {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    col
}

/// The study day's local weekday: Sunday (6) here.
#[test]
fn today_weekday_is_local_study_day() {
    assert_eq!(col().today_weekday().unwrap(), 6);
}

/// ANALYSIS §7, §8.3; Anki `interval_to_weekday` / rescheduler.rs:152-162: the weekday of
/// study day `today + offset` is the local date of `next_day_at + (offset − 1)` days, with
/// the local offset in effect then.
#[test]
fn study_day_weekday_counts_from_today() {
    // 2024-03-11 04:00 UTC: the study day is Sunday 2024-03-10.
    let next_day_at = TimestampSecs(1_710_129_600);
    let utc = FixedClock::at_secs(NOW);
    assert_eq!(study_day_weekday(&utc, next_day_at, 0), 6);
    assert_eq!(study_day_weekday(&utc, next_day_at, 1), 0);
    assert_eq!(study_day_weekday(&utc, next_day_at, -1), 5);
    assert_eq!(study_day_weekday(&utc, next_day_at, 15), 0);
    // UTC−10: 2024-03-10 04:00 UTC is Saturday 18:00 local.
    let west = FixedClock::with_offset(TimestampSecs(NOW).as_millis(), 600);
    assert_eq!(study_day_weekday(&west, next_day_at, 0), 5);
}

/// Off → none; on → a balancer for the preset of the card's home deck, in a filtered deck too
/// (Anki answering/mod.rs:243-262, `ctx.original_deck`), once a card of that preset is due in
/// the tracked days (`self.days_by_preset.get(&deckconfig_id)?`, states/load_balancer.rs:228);
/// malformed Easy Days → none.
#[test]
fn load_balancer_is_opt_in() {
    let mut col = col();
    let card = review_card(&mut col, 0);
    assert_eq!(col.load_balancer_for(&card).unwrap(), None);
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    // Enabled but no session queues yet → plain fuzz, as Anki (PARITY-LB lifecycle).
    assert_eq!(col.load_balancer_for(&card).unwrap(), None);
    col.state.card_queues = Some(CardQueues::default());
    let lb = col.load_balancer_for(&card).unwrap().unwrap();
    assert_eq!(lb.today_weekday, 6);
    assert_eq!(lb.day_counts.iter().sum::<usize>(), 1);
    assert_eq!(lb.day_counts[0], 1);
    assert!(lb.sibling_days.is_empty());
    let filtered = Card {
        deck_id: DeckId(999),
        original_deck_id: DeckId(1),
        ..card.clone()
    };
    assert_eq!(col.load_balancer_for(&filtered).unwrap(), Some(lb));

    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.easy_days_percentages = vec![1.0; 3];
    col.update_deck_config(config).unwrap();
    assert_eq!(col.load_balancer_for(&card).unwrap(), None);
}

/// ANALYSIS §7: a preset without a due card in the tracked days isn't balanced, and an answer
/// never changes that until the queues are rebuilt (Anki `add_card` uses `get_mut`,
/// states/load_balancer.rs:267-273; real sessions in the parity fixture `load_balancer_session`).
#[test]
fn a_preset_without_a_due_card_stays_on_plain_fuzz_after_answers() {
    let mut col = col();
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    // Overdue: outside `[today, today + 99)`.
    let card = review_card(&mut col, -1);
    col.state.card_queues = Some(CardQueues::with_main_head(&card));
    assert_eq!(col.load_balancer_for(&card).unwrap(), None);
    answer(&mut col, card.id, Rating::Good);
    let after = col.get_card(card.id).unwrap().unwrap();
    assert!((22..=30).contains(&after.interval), "{}", after.interval);
    assert_eq!(col.load_balancer_for(&after).unwrap(), None);

    // Rebuilt queues find the card on its new day, so the preset is balanced from then on.
    col.state.card_queues = Some(CardQueues::default());
    let lb = col.load_balancer_for(&after).unwrap().unwrap();
    assert_eq!(lb.day_counts[after.interval as usize], 1);
}

/// Anki's `get_all_cards_due_in_range` quirk, kept for parity: every card whose `due` falls in
/// `[today, today + 99)` counts for its deck's preset — suspended, buried, even a new card
/// whose due is a queue position — while a filtered-deck card counts for nothing (its deck
/// maps to no preset). Siblings come from any preset, once per day, and only when the card's
/// preset buries review siblings (answering/mod.rs:249-256). The card's own entry counts as one:
/// `has_sibling` looks only at the note (states/load_balancer.rs:88-90).
#[test]
fn due_range_counting_matches_anki_quirks() {
    let mut col = col();
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    let filtered = col.add_deck("Filtered").unwrap().output;
    let kind = DeckKind::Filtered(crate::decks::FilteredDeck {
        reschedule: true,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    });
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&kind).unwrap(), filtered.0],
        )
        .unwrap();

    let mut add = |deck: DeckId, note: i64, ctype, queue, due: i32| {
        let mut card = Card {
            note_id: NoteId(note),
            deck_id: deck,
            ctype,
            queue,
            due,
            ..Card::default()
        };
        col.add_card(&mut card).unwrap();
        card
    };
    let target = add(DeckId(1), 1, CardType::Review, CardQueue::Review, today);
    add(
        DeckId(1),
        2,
        CardType::Review,
        CardQueue::Suspended,
        today + 5,
    );
    add(
        DeckId(1),
        3,
        CardType::Review,
        CardQueue::SchedBuried,
        today + 6,
    );
    add(DeckId(1), 4, CardType::New, CardQueue::New, today + 7); // due = position 7
    add(filtered, 5, CardType::Review, CardQueue::Review, today + 8); // filtered: dropped
    add(
        DeckId(1),
        6,
        CardType::Review,
        CardQueue::Review,
        today + 99,
    ); // upper bound excluded
    // Siblings: two on day 10 (one day), one in a filtered deck (dropped).
    add(
        DeckId(1),
        1,
        CardType::Review,
        CardQueue::Review,
        today + 10,
    );
    add(
        DeckId(1),
        1,
        CardType::Review,
        CardQueue::Review,
        today + 10,
    );
    add(filtered, 1, CardType::Review, CardQueue::Review, today + 12);

    // Ops clear the cached queues; the session builds them after the cards exist.
    col.state.card_queues = Some(CardQueues::default());
    let lb = col.load_balancer_for(&target).unwrap().unwrap();
    let counted: Vec<(usize, usize)> = lb
        .day_counts
        .iter()
        .copied()
        .enumerate()
        .filter(|&(_, n)| n > 0)
        .collect();
    // Day 0 is the target itself (due today).
    assert_eq!(counted, vec![(0, 1), (5, 1), (6, 1), (7, 1), (10, 2)]);
    assert_eq!(lb.sibling_days, Vec::<u32>::new());

    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.bury_reviews = true;
    col.update_deck_config(config).unwrap();
    col.state.card_queues = Some(CardQueues::default());
    let lb = col.load_balancer_for(&target).unwrap().unwrap();
    assert_eq!(lb.sibling_days, vec![0, 10]);
}

/// A review card in the default deck, due `days` from today, interval 10, ease 2.5.
fn review_card(col: &mut Collection, days: i32) -> Card {
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    let mut card = Card {
        deck_id: DeckId(1),
        ctype: CardType::Review,
        queue: CardQueue::Review,
        due: today + days,
        interval: 10,
        ease_factor: 2500,
        reps: 4,
        ..Card::default()
    };
    col.add_card(&mut card).unwrap();
    card
}

fn answer(col: &mut Collection, id: CardId, rating: Rating) {
    let states = col.get_scheduling_states(id).unwrap();
    let new_state = match rating {
        Rating::Again => states.again,
        Rating::Hard => states.hard,
        Rating::Good => states.good,
        Rating::Easy => states.easy,
    };
    col.answer_card(&CardAnswer {
        card_id: id,
        current_state: states.current,
        new_state,
        rating,
        answered_at: col.now_millis(),
        milliseconds_taken: 1_000,
        custom_data: None,
    })
    .unwrap();
}

/// The session balancer lives in the queues' scheduler slot: built on first use, then each
/// answer that leaves the card in the review queue adds it on day `interval`; the entry it was
/// built with stays (Anki answering/mod.rs:365-376; only an undo removes cards). No queues →
/// plain fuzz and nothing stored.
#[test]
fn session_balancer_is_kept_in_the_queue_slot_and_updated_after_answers() {
    let mut col = col();
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    let card = review_card(&mut col, 0);
    assert!(col.session_load_balancer().unwrap().is_none());

    // The card answered below is at the head of the queues (Anki `pop_entry` refuses any other,
    // A-ANSWER-NOT-QUEUED).
    col.state.card_queues = Some(CardQueues::with_main_head(&card));
    col.get_scheduling_states(card.id).unwrap();
    let slot = col
        .session_queues_mut()
        .unwrap()
        .scheduler_slot
        .get::<Mutex<SessionLoadBalancer>>()
        .unwrap();
    let preset = DeckConfigId::DEFAULT;
    let counts = |slot: &Mutex<SessionLoadBalancer>| {
        slot.lock().unwrap().days_by_preset[&preset]
            .iter()
            .map(Vec::len)
            .collect::<Vec<_>>()
    };
    assert_eq!(counts(&slot)[0], 1);

    answer(&mut col, card.id, Rating::Good);
    let interval = col.get_card(card.id).unwrap().unwrap().interval as usize;
    // Same slot (queues not rebuilt by the answer), card added on the day of its interval.
    let after = counts(&slot);
    assert_eq!((after[0], after[interval]), (1, 1));
    assert_eq!(after.iter().sum::<usize>(), 2);
}

/// A lapsed card is relearning, not in the review queue: it isn't counted (Anki
/// answering/mod.rs:365, `if card.queue == CardQueue::Review`).
#[test]
fn a_lapse_is_not_added_to_the_balancer() {
    let mut col = col();
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.lapse_multiplier = 0.5;
    col.update_deck_config(config).unwrap();
    let card = review_card(&mut col, 0);
    col.state.card_queues = Some(CardQueues::with_main_head(&card));
    let before = col.load_balancer_for(&card).unwrap().unwrap();
    answer(&mut col, card.id, Rating::Again);
    let after = col.get_card(card.id).unwrap().unwrap();
    assert_eq!(after.queue, CardQueue::Learn);
    assert!(after.interval > 1, "{}", after.interval);
    assert_eq!(col.load_balancer_for(&after).unwrap(), Some(before));
}

/// With the balancer on, `get_scheduling_states` uses it for review outcomes (and the result
/// stays inside the fuzz range); the card type is unaffected.
#[test]
fn scheduling_states_use_the_balancer() {
    let mut col = col();
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    col.state.card_queues = Some(CardQueues::default());
    let card = review_card(&mut col, 0);
    let states = col.get_scheduling_states(card.id).unwrap();
    let CardState::Normal(NormalState::Review(good)) = states.good else {
        panic!("{:?}", states.good);
    };
    let (lower, upper) = constrained_fuzz_bounds(25.0, 1, 36_500);
    assert!((lower..=upper).contains(&good.scheduled_days), "{good:?}");
}
