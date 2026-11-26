//! Load balancer and Easy Days (P04.05). ANALYSIS §7, §3.6 (RULE).

use std::collections::HashMap;

use super::*;
use crate::cards::CardType;
use crate::ids::DeckId;
use crate::scheduler::fuzz::constrained_fuzz_bounds;
use crate::scheduler::states::{CardState, NormalState};
use crate::time::FixedClock;

/// 2024-03-10 15:30 UTC, a Sunday; the study day began at 04:00.
const NOW: i64 = 1_710_084_600;

fn empty_days() -> Vec<Vec<NoteId>> {
    vec![Vec::new(); LOAD_BALANCE_DAYS]
}

fn pick_counts(lb: &LoadBalancer, interval: f32, seeds: u64) -> HashMap<u32, u32> {
    let mut counts = HashMap::new();
    for seed in 0..seeds {
        let d = lb
            .find_interval(interval, 1, 36_500, Some(seed), NoteId(1))
            .unwrap();
        *counts.entry(d).or_default() += 1;
    }
    counts
}

/// ANALYSIS §7: a free day weighs 1; a busy one `(1/n)² × 1/interval`; siblings ×0.001.
#[test]
fn day_weights() {
    assert_eq!(day_weight(0, 10, false), 1.0);
    assert!((day_weight(2, 10, false) - 0.025).abs() < 1e-7);
    assert!((day_weight(1, 4, true) - 0.25 * SIBLING_PENALTY).abs() < 1e-9);
    assert!((day_weight(0, 4, true) - SIBLING_PENALTY).abs() < 1e-9);
}

/// ANALYSIS §3.6: 0 % excludes a weekday; a day above its share of reviews is discouraged.
#[test]
fn easy_days_modifier_table() {
    let mut easy = [1.0; 7];
    easy[6] = 0.0; // Sunday off
    easy[5] = 0.5; // Saturday half
    let m = easy_days_modifiers(&easy, &[4, 5, 6], &[10, 10, 0]);
    // Saturday: 10 / 0.5 = 20 per unit vs others 10 / 1 = 10 → over its share.
    assert_eq!(m, vec![1.0, EASY_DAYS_OVER_SHARE, 0.0]);
    // Friday 10 per unit vs Saturday 4 / 0.5 = 8: Friday is over its share.
    let m = easy_days_modifiers(&easy, &[4, 5], &[10, 4]);
    assert_eq!(m, vec![EASY_DAYS_OVER_SHARE, 1.0]);
    // Friday 6 vs Saturday 8 per unit: Saturday is over its share.
    let m = easy_days_modifiers(&easy, &[4, 5], &[6, 4]);
    assert_eq!(m, vec![1.0, EASY_DAYS_OVER_SHARE]);
    // All normal and equal: neutral.
    assert_eq!(
        easy_days_modifiers(&[1.0; 7], &[0, 1, 2], &[3, 3, 3]),
        vec![1.0; 3]
    );
}

/// ANALYSIS §7: no fuzz seed, or an interval/minimum beyond 90 days → plain fuzz.
#[test]
fn falls_back_without_seed_or_far_out() {
    let lb = LoadBalancer::new(empty_days(), [1.0; 7], 0);
    assert_eq!(lb.find_interval(10.0, 1, 100, None, NoteId(1)), None);
    assert_eq!(lb.find_interval(91.0, 1, 1000, Some(1), NoteId(1)), None);
    assert_eq!(lb.find_interval(10.0, 91, 1000, Some(1), NoteId(1)), None);
    // All candidates excluded by Easy Days → fall back.
    let lb = LoadBalancer::new(empty_days(), [0.0; 7], 0);
    assert_eq!(lb.find_interval(10.0, 1, 100, Some(1), NoteId(1)), None);
}

/// ANALYSIS §7: the pick stays in the fuzz range and is deterministic per seed.
#[test]
fn picks_within_fuzz_bounds_deterministically() {
    let lb = LoadBalancer::new(empty_days(), [1.0; 7], 0);
    let (lower, upper) = constrained_fuzz_bounds(30.0, 1, 36_500);
    for seed in 0..200 {
        let a = lb
            .find_interval(30.0, 1, 36_500, Some(seed), NoteId(1))
            .unwrap();
        assert!((lower..=upper).contains(&a));
        assert_eq!(
            lb.find_interval(30.0, 1, 36_500, Some(seed), NoteId(1)),
            Some(a)
        );
    }
}

/// ANALYSIS §3.6: with Sunday at 0 %, nothing lands on a Sunday when another day is in range.
#[test]
fn zero_percent_weekday_is_avoided() {
    let mut easy = [1.0; 7];
    easy[6] = 0.0;
    // Today is Monday (0): day d is weekday d % 7; Sundays are d = 6, 13, 20, ...
    let lb = LoadBalancer::new(empty_days(), easy, 0);
    for interval in [6.0f32, 13.0, 20.0, 27.0] {
        for (day, _) in pick_counts(&lb, interval, 300) {
            assert_ne!(day % 7, 6, "interval {interval} landed on Sunday ({day})");
        }
    }
}

/// ANALYSIS §7: a synthetic spike is flattened: the busy day is picked far less than the
/// empty days around it; a sibling's day is avoided.
#[test]
fn spike_is_flattened_and_siblings_avoided() {
    let mut days = empty_days();
    days[20] = vec![NoteId(99); 50];
    let lb = LoadBalancer::new(days.clone(), [1.0; 7], 0);
    let counts = pick_counts(&lb, 20.0, 1_000);
    let busy = counts.get(&20).copied().unwrap_or(0);
    assert!(busy < 5, "busy day picked {busy} times: {counts:?}");
    assert!(counts.len() >= 3);

    days[20] = Vec::new();
    days[21] = vec![NoteId(1)];
    let lb = LoadBalancer::new(days, [1.0; 7], 0);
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

/// Off by default (parity); on → a balancer for the card's preset; never in filtered decks.
#[test]
fn load_balancer_is_opt_in() {
    let mut col = col();
    let card = Card {
        deck_id: DeckId(1),
        ..Card::default()
    };
    assert_eq!(col.load_balancer_for(&card).unwrap(), None);
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    let lb = col.load_balancer_for(&card).unwrap().unwrap();
    assert_eq!(lb.today_weekday, 6);
    assert!(lb.days.iter().all(Vec::is_empty));
    let filtered = Card {
        original_deck_id: DeckId(1),
        ..card
    };
    assert_eq!(col.load_balancer_for(&filtered).unwrap(), None);
}

/// With the balancer on, `get_scheduling_states` uses it for review outcomes (and the result
/// stays inside the fuzz range); the card type is unaffected.
#[test]
fn scheduling_states_use_the_balancer() {
    let mut col = col();
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    let mut card = Card {
        deck_id: DeckId(1),
        ctype: CardType::Review,
        queue: CardQueue::Review,
        due: today,
        interval: 10,
        ease_factor: 2500,
        reps: 4,
        ..Card::default()
    };
    col.add_card(&mut card).unwrap();
    let states = col.get_scheduling_states(card.id).unwrap();
    let CardState::Normal(NormalState::Review(good)) = states.good else {
        panic!("{:?}", states.good);
    };
    let (lower, upper) = constrained_fuzz_bounds(25.0, 1, 36_500);
    assert!((lower..=upper).contains(&good.scheduled_days), "{good:?}");
}
