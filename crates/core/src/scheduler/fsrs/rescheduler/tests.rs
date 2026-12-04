//! The reschedule load balancer (FSRS-RESCHED-LOADBAL-a). ANALYSIS §8.3 (RULE), §7. Port of
//! Anki 26.09.4 `rslib/src/scheduler/fsrs/rescheduler.rs` (tools/parity/anki-ref).

use std::collections::HashMap;
use std::sync::Arc;

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::config::BoolKey;
use crate::decks::DeckKind;
use crate::ids::{NoteId, RevlogId};
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::scheduler::fuzz::{constrained_fuzz_bounds, fuzz_factor, with_review_fuzz};
use crate::time::FixedClock;

/// 2024-03-10 15:30 UTC, a Sunday.
const NOW: i64 = 1_710_084_600;
/// 2024-03-11 04:00 UTC: the next rollover, so the study day is Sunday 2024-03-10.
const NEXT_DAY_AT: i64 = 1_710_129_600;
const TODAY: i32 = 100;
const PRESET: DeckConfigId = DeckConfigId(1);
const NORMAL: [EasyDay; 7] = [EasyDay::Normal; 7];
const MAX: u32 = 36_500;

fn timing() -> SchedTimingToday {
    SchedTimingToday {
        now: TimestampSecs(NOW),
        days_elapsed: TODAY as u32,
        next_day_at: TimestampSecs(NEXT_DAY_AT),
    }
}

/// A rescheduler for deck 1 → `PRESET`, with `due` = (due day, review cards) and
/// `reviewed_today` cards studied today.
fn build(due: &[(i32, usize)], reviewed_today: usize, easy: [EasyDay; 7]) -> Rescheduler {
    let did_to_preset = HashMap::from([(DeckId(1), PRESET)]);
    Rescheduler::new(
        timing(),
        Arc::new(FixedClock::at_secs(NOW)),
        due.iter().map(|&(day, n)| (DeckId(1), day, n)).collect(),
        vec![(DeckId(1), reviewed_today)],
        &did_to_preset,
        HashMap::from([(PRESET, easy)]),
    )
}

/// Test (a). ANALYSIS §8.3, §7; Anki rescheduler.rs:115-182: a candidate interval `ivl` is
/// counted on day `today + ivl − days_elapsed`; when every candidate day but one is crowded,
/// the card lands on the free day, where plain fuzz would not.
#[test]
fn crowded_days_send_the_card_to_the_free_day() {
    let (ivl, days_elapsed, seed) = (10.0, 2u32, 1234u64);
    let (lower, upper) = constrained_fuzz_bounds(ivl, 1, MAX);
    assert!(lower > days_elapsed && upper > lower);
    let plain = with_review_fuzz(fuzz_factor(Some(seed)), ivl, 1, MAX);
    let free = if plain == lower { upper } else { lower };
    assert_ne!(plain, free, "precondition: plain fuzz lands elsewhere");
    let due: Vec<(i32, usize)> = (lower..=upper)
        .filter(|&d| d != free)
        .map(|d| (TODAY + d as i32 - days_elapsed as i32, 50))
        .collect();
    let r = build(&due, 0, NORMAL);
    assert_eq!(
        r.find_interval(ivl, 1, MAX, days_elapsed, PRESET, Some(seed)),
        Some(free)
    );
}

/// Test (b). ANALYSIS §8.3; Anki rescheduler.rs:126-131: a card overdue past the fuzz range is
/// not balanced (plain fuzz instead); at the edge it is, and never before `days_elapsed`.
#[test]
fn overdue_card_is_not_balanced_and_never_lands_in_the_past() {
    let (_, upper) = constrained_fuzz_bounds(10.0, 1, MAX);
    let r = build(&[], 0, NORMAL);
    assert_eq!(
        r.find_interval(10.0, 1, MAX, upper + 1, PRESET, Some(7)),
        None
    );
    for seed in 0..50 {
        assert_eq!(
            r.find_interval(10.0, 1, MAX, upper, PRESET, Some(seed)),
            Some(upper)
        );
    }
}

/// ANALYSIS §8.3; Anki rescheduler.rs:136-151: a candidate on or before today weighs today's
/// load, the backlog (every due day ≤ today) plus the cards reviewed today.
#[test]
fn days_up_to_today_weigh_backlog_plus_reviewed_today() {
    let (lower, upper) = constrained_fuzz_bounds(10.0, 1, MAX);
    let days_elapsed = lower + 1;
    let picks = |r: &Rescheduler| -> Vec<u32> {
        (0..200)
            .map(|seed| {
                r.find_interval(10.0, 1, MAX, days_elapsed, PRESET, Some(seed))
                    .unwrap()
            })
            .collect()
    };
    // Backlog only (overdue and due today), future days free → never today.
    let backlog = build(&[(TODAY - 3, 30), (TODAY, 20)], 0, NORMAL);
    assert!(picks(&backlog).iter().all(|&d| d > days_elapsed));
    // Reviewed today only → never today either.
    let reviewed = build(&[], 50, NORMAL);
    assert!(picks(&reviewed).iter().all(|&d| d > days_elapsed));
    // Today free, future days crowded → today, never before `days_elapsed`.
    let future: Vec<(i32, usize)> = (days_elapsed + 1..=upper)
        .map(|d| (TODAY + (d - days_elapsed) as i32, 50))
        .collect();
    let crowded = build(&future, 0, NORMAL);
    assert!(picks(&crowded).iter().all(|&d| d == days_elapsed));
}

/// Test (d). ANALYSIS §8.3; Anki `select_weighted_interval` (`fuzz_seed?`): fuzz off means no
/// balancing.
#[test]
fn fuzz_off_means_no_balancing() {
    let r = build(&[], 0, NORMAL);
    assert_eq!(r.find_interval(10.0, 1, MAX, 0, PRESET, None), None);
}

/// ANALYSIS §8.3; Anki rescheduler.rs:166: an unknown preset (or one whose Easy Days are
/// malformed, so missing from the map) is not balanced.
#[test]
fn unknown_or_malformed_preset_is_not_balanced() {
    let r = build(&[], 0, NORMAL);
    assert_eq!(
        r.find_interval(10.0, 1, MAX, 0, DeckConfigId(99), Some(1)),
        None
    );
    let malformed = Rescheduler::new(
        timing(),
        Arc::new(FixedClock::at_secs(NOW)),
        Vec::new(),
        Vec::new(),
        &HashMap::from([(DeckId(1), PRESET)]),
        HashMap::new(),
    );
    assert_eq!(
        malformed.find_interval(10.0, 1, MAX, 0, PRESET, Some(1)),
        None
    );
}

/// ANALYSIS §7, §8.3; Anki rescheduler.rs:152-167: Easy Days use the weekday of study day
/// `today + ivl − days_elapsed`. A 0 % weekday on the shortest candidate keeps it unpicked.
#[test]
fn easy_days_use_the_candidate_study_day_weekday() {
    let days_elapsed = 3u32;
    let (lower, upper) = constrained_fuzz_bounds(10.0, 1, MAX);
    // Today is Sunday (6); the shortest candidate's weekday:
    let weekday = (6 + (lower - days_elapsed) as usize) % 7;
    let mut percentages = [1.0f32; 7];
    percentages[weekday] = 0.0;
    let easy = crate::scheduler::load_balancer::easy_days_classes(&percentages).unwrap();
    let due: Vec<(i32, usize)> = (lower..=upper)
        .map(|d| (TODAY + (d - days_elapsed) as i32, 1))
        .collect();
    let r = build(&due, 0, easy);
    for seed in 0..200 {
        let d = r
            .find_interval(10.0, 1, MAX, days_elapsed, PRESET, Some(seed))
            .unwrap();
        assert_ne!(d, lower, "seed {seed} picked the 0 % weekday");
    }
}

/// ANALYSIS §8.3; Anki `update_due_cnt_per_day` (rescheduler.rs:80-100): the card leaves its
/// old day and joins the new one; today's load follows moves across today.
#[test]
fn update_due_moves_the_card_between_days() {
    let mut r = build(&[(TODAY - 1, 2), (TODAY + 4, 1)], 0, NORMAL);
    assert_eq!(r.due_today.get(&PRESET), Some(&2));
    r.update_due(TODAY - 1, TODAY + 4, PRESET);
    assert_eq!(
        r.due_by_preset[&PRESET],
        HashMap::from([(TODAY - 1, 1), (TODAY + 4, 2)])
    );
    assert_eq!(r.due_today.get(&PRESET), Some(&1));
    r.update_due(TODAY + 4, TODAY, PRESET);
    assert_eq!(
        r.due_by_preset[&PRESET],
        HashMap::from([(TODAY - 1, 1), (TODAY + 4, 1), (TODAY, 1)])
    );
    assert_eq!(r.due_today.get(&PRESET), Some(&2));
    // A day without a count is not decremented (and nothing underflows).
    r.update_due(TODAY + 30, TODAY + 31, PRESET);
    assert_eq!(r.due_by_preset[&PRESET].get(&(TODAY + 30)), None);
    assert_eq!(r.due_by_preset[&PRESET].get(&(TODAY + 31)), Some(&1));
}

// ---- Construction from the collection (Anki's two queries) ----

fn col() -> Collection {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    col
}

/// ANALYSIS §8.3; Anki `deck_due_counts.sql` (type 2, queue ≠ −1, home deck and `odue` for
/// filtered cards) and `studied_today_by_deck.sql` (rows since today's start, ease > 0, not
/// cram, distinct cards); malformed Easy Days drop the preset from balancing.
#[test]
fn counts_come_from_anki_queries() {
    let mut col = col();
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    let next_day_at = col.timing_today().unwrap().next_day_at.0;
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
    let mut add = |deck: DeckId, odid: DeckId, ctype, queue, due: i32, odue: i32| {
        let mut card = Card {
            note_id: NoteId(1),
            deck_id: deck,
            original_deck_id: odid,
            ctype,
            queue,
            due,
            original_due: odue,
            ..Card::default()
        };
        col.add_card(&mut card).unwrap();
        card.id
    };
    let none = DeckId(0);
    let a = add(
        DeckId(1),
        none,
        CardType::Review,
        CardQueue::Review,
        today + 3,
        0,
    );
    let b = add(
        DeckId(1),
        none,
        CardType::Review,
        CardQueue::Suspended,
        today + 3,
        0,
    );
    let c = add(
        DeckId(1),
        none,
        CardType::Review,
        CardQueue::SchedBuried,
        today + 3,
        0,
    );
    let d = add(DeckId(1), none, CardType::New, CardQueue::New, today + 3, 0);
    add(
        DeckId(1),
        none,
        CardType::Relearn,
        CardQueue::Learn,
        today + 3,
        0,
    );
    add(
        filtered,
        DeckId(1),
        CardType::Review,
        CardQueue::Review,
        -100_000,
        today + 5,
    );
    let e = add(
        DeckId(1),
        none,
        CardType::Review,
        CardQueue::Review,
        today - 2,
        0,
    );
    add(
        DeckId(1),
        none,
        CardType::Review,
        CardQueue::Review,
        today,
        0,
    );

    let today_ms = (next_day_at - 86_400) * 1000;
    let mut row = |card, ms: i64, button: u8, kind, factor: u32| {
        let mut entry = RevlogEntry {
            id: RevlogId(ms),
            card_id: card,
            button_chosen: button,
            ease_factor: factor,
            review_kind: kind,
            ..RevlogEntry::default()
        };
        col.add_revlog_entry(&mut entry).unwrap();
    };
    row(a, today_ms + 1_000, 3, RevlogReviewKind::Review, 2500);
    row(a, today_ms + 2_000, 3, RevlogReviewKind::Review, 2500); // same card: once
    row(b, today_ms + 3_000, 0, RevlogReviewKind::Manual, 0); // ease 0: no
    row(c, today_ms + 4_000, 3, RevlogReviewKind::Filtered, 0); // cram: no
    row(d, today_ms + 5_000, 3, RevlogReviewKind::Filtered, 2500); // early review: yes
    row(e, today_ms - 1_000, 3, RevlogReviewKind::Review, 2500); // yesterday: no

    let r = col.rescheduler().unwrap();
    assert_eq!(r.today, today);
    assert_eq!(
        r.due_by_preset[&PRESET],
        HashMap::from([(today - 2, 1), (today, 1), (today + 3, 2), (today + 5, 1)])
    );
    assert_eq!(r.due_by_preset.len(), 1);
    assert_eq!(r.due_today.get(&PRESET), Some(&2));
    assert_eq!(r.reviewed_today.get(&PRESET), Some(&2));
    assert_eq!(r.easy_days.get(&PRESET), Some(&NORMAL));

    let mut config = col.get_deck_config(PRESET).unwrap().unwrap();
    config.inner.easy_days_percentages = vec![1.0; 3];
    col.update_deck_config(config).unwrap();
    assert_eq!(col.rescheduler().unwrap().easy_days.get(&PRESET), None);
}
