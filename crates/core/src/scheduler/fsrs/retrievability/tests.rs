//! Retrievability (P04.04). ANALYSIS §8.2 (RULE).

use rusqlite::Connection;

use super::*;
use crate::cards::{CardQueue, CardType};
use crate::ids::DeckId;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

fn mem(stability: f32) -> FsrsMemoryState {
    FsrsMemoryState {
        stability,
        difficulty: 5.0,
    }
}

/// §8.2: `R = (1 + factor·t/S)^(−decay)`, `factor = 0.9^(−1/decay) − 1`; R(S) = 0.9.
fn reference(t_days: f64, s: f64, decay: f64) -> f64 {
    let factor = 0.9f64.powf(-1.0 / decay) - 1.0;
    (1.0 + factor * t_days / s).powf(-decay)
}

/// ANALYSIS §8.2: matches the formula; R(0) = 1 and R(S) = 0.9 for any decay.
#[test]
fn retrievability_matches_the_formula() {
    for decay in [0.1542f32, 0.5] {
        for (secs, s) in [
            (0u32, 5.0f32),
            (86_400, 1.0),
            (10 * 86_400, 10.0),
            (3_600, 0.5),
        ] {
            let r = retrievability_at(mem(s), secs, decay);
            let want = reference(f64::from(secs) / 86_400.0, f64::from(s), f64::from(decay));
            assert!(
                (f64::from(r) - want).abs() < 1e-5,
                "{secs}s S={s}: {r} vs {want}"
            );
        }
        assert!((retrievability_at(mem(7.0), 7 * 86_400, decay) - 0.9).abs() < 1e-5);
    }
}

/// Anki `extract_fsrs_retrievability`: `lrt` when stored, else `due − ivl` (days), else for a
/// timestamp due `due − ivl days` (seconds).
#[test]
fn elapsed_time_sources() {
    let now = TimestampSecs(NOW);
    let nda = TimestampSecs(NOW + 3_600);
    let mut data = CardData {
        last_review_time: Some(TimestampSecs(NOW - 2 * DAY)),
        ..CardData::default()
    };
    assert_eq!(
        elapsed_secs_since_review(&data, 0, 0, 0, nda, now),
        2 * 86_400
    );
    data.last_review_time = None;
    // Review card due on day 105 with a 10-day interval, today 100 → reviewed day 95.
    assert_eq!(
        elapsed_secs_since_review(&data, 105, 10, 100, nda, now),
        5 * 86_400
    );
    // Learning card due in 10 min with interval 0 → reviewed "at due".
    assert_eq!(
        elapsed_secs_since_review(&data, NOW + 600, 0, 100, nda, now),
        0
    );
    assert_eq!(
        elapsed_secs_since_review(&data, NOW - 600, 0, 100, nda, now),
        600
    );
    // No memory state → no retrievability; missing decay → legacy 0.5.
    assert_eq!(data_retrievability(&data, 105, 10, 100, nda, now), None);
    data.fsrs_stability = Some(5.0);
    data.fsrs_difficulty = Some(5.0);
    let r = data_retrievability(&data, 105, 10, 100, nda, now).unwrap();
    assert!((f64::from(r) - reference(5.0, 5.0, 0.5)).abs() < 1e-5);
}

/// The SQL function used by `prop:r` returns the same value, and NULL without a state.
#[test]
fn sql_function_matches() {
    let db = Connection::open_in_memory().unwrap();
    register_sql_functions(&db).unwrap();
    let data = r#"{"s":10.0,"d":5.0,"decay":0.1542,"lrt":1710000000}"#;
    let now = 1_710_000_000 + 10 * DAY;
    let r: Option<f64> = db
        .query_row(
            "SELECT extract_fsrs_retrievability(?1, 0, 0, 0, 0, ?2)",
            rusqlite::params![data, now],
            |row| row.get(0),
        )
        .unwrap();
    assert!((r.unwrap() - 0.9).abs() < 1e-5);
    let none: Option<f64> = db
        .query_row(
            "SELECT extract_fsrs_retrievability('{}', 5, 1, 10, 0, 0)",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(none, None);
}

/// `current_retrievability` reads the stored card at the collection's clock.
#[test]
fn current_retrievability_for_a_card() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    let mut card = Card {
        deck_id: DeckId(1),
        ctype: CardType::Review,
        queue: CardQueue::Review,
        interval: 4,
        ..Card::default()
    };
    card.data.fsrs_stability = Some(4.0);
    card.data.fsrs_difficulty = Some(5.0);
    card.data.fsrs_decay = Some(0.1542);
    card.data.last_review_time = Some(TimestampSecs(NOW));
    col.add_card(&mut card).unwrap();
    assert!((col.current_retrievability(&card).unwrap().unwrap() - 1.0).abs() < 1e-6);
    clock.advance_secs(4 * DAY);
    assert!((col.current_retrievability(&card).unwrap().unwrap() - 0.9).abs() < 1e-5);
    card.data.fsrs_stability = None;
    assert_eq!(col.current_retrievability(&card).unwrap(), None);
}
