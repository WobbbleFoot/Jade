//! Card model tests (P01.07): exact enum integers and the tolerant `cards.data` JSON.

use super::*;
use crate::storage::{
    card_queue_from_i64, card_queue_to_i64, card_type_from_i64, card_type_to_i64,
};

#[test]
fn card_type_integers_match_anki() {
    let expected = [
        (CardType::New, 0),
        (CardType::Learn, 1),
        (CardType::Review, 2),
        (CardType::Relearn, 3),
    ];
    for (ctype, value) in expected {
        assert_eq!(card_type_to_i64(ctype), value);
        assert_eq!(card_type_from_i64(value), Some(ctype));
    }
    assert_eq!(card_type_from_i64(4), None);
    assert_eq!(card_type_from_i64(-1), None);
}

#[test]
fn card_queue_integers_match_anki() {
    let expected = [
        (CardQueue::New, 0),
        (CardQueue::Learn, 1),
        (CardQueue::Review, 2),
        (CardQueue::DayLearn, 3),
        (CardQueue::PreviewRepeat, 4),
        (CardQueue::Suspended, -1),
        (CardQueue::SchedBuried, -2),
        (CardQueue::UserBuried, -3),
    ];
    for (queue, value) in expected {
        assert_eq!(card_queue_to_i64(queue), value);
        assert_eq!(card_queue_from_i64(value), Some(queue));
    }
    assert_eq!(card_queue_from_i64(5), None);
    assert_eq!(card_queue_from_i64(-4), None);
}

#[test]
fn card_data_round_trips_every_key_in_order() {
    let data = CardData {
        original_position: Some(7),
        fsrs_stability: Some(3.25),
        fsrs_difficulty: Some(5.5),
        fsrs_desired_retention: Some(0.9),
        fsrs_decay: Some(0.1542),
        last_review_time: Some(TimestampSecs(1_710_084_600)),
        custom_data: Some(r#"{"c":1}"#.into()),
    };
    let json = data.to_json();
    // Parity correction, not a weakening: Anki rounds `decay` to 3 places on every write
    // (rslib/src/storage/card/data.rs:93-112); 26.09.4 probe: `"decay":0.154`.
    assert_eq!(
        json,
        r#"{"pos":7,"s":3.25,"d":5.5,"dr":0.9,"decay":0.154,"lrt":1710084600,"cd":"{\"c\":1}"}"#
    );
    let stored = CardData {
        fsrs_decay: Some(0.154),
        ..data
    };
    assert_eq!(CardData::from_json(&json), stored);
}

/// Anki's `convert_to_json` rounds in f32: `s` 4 places, `d` 3, `dr` 2, `decay` 3
/// (rslib/src/storage/card/data.rs:93-112). 26.09.4 probe of the same raw values re-saved:
/// `{"s":1.2346,"d":5.123,"dr":0.87,"decay":0.123}`.
#[test]
fn card_data_json_rounds_like_anki() {
    let data = CardData {
        fsrs_stability: Some(1.234_567),
        fsrs_difficulty: Some(5.123_456),
        fsrs_desired_retention: Some(0.873_456),
        fsrs_decay: Some(0.123_456_7),
        ..CardData::default()
    };
    assert_eq!(
        data.to_json(),
        r#"{"s":1.2346,"d":5.123,"dr":0.87,"decay":0.123}"#
    );
}

#[test]
fn card_data_omits_unset_keys() {
    assert_eq!(CardData::default().to_json(), "");
    let only_pos = CardData {
        original_position: Some(5),
        ..CardData::default()
    };
    assert_eq!(only_pos.to_json(), r#"{"pos":5}"#);
    let non_finite = CardData {
        fsrs_stability: Some(f32::NAN),
        fsrs_difficulty: Some(f32::INFINITY),
        ..CardData::default()
    };
    assert_eq!(non_finite.to_json(), "");
}

#[test]
fn card_data_parse_is_tolerant() {
    for text in ["", "{}", "not json", "[1,2]", "null", "5", "{\"pos\":"] {
        assert_eq!(CardData::from_json(text), CardData::default(), "{text:?}");
    }
    // Each invalid key is dropped on its own; valid ones survive.
    let data = CardData::from_json(
        r#"{"pos":-1,"s":"x","d":7,"dr":null,"decay":[1],"lrt":1.5,"cd":3,"unknown":true}"#,
    );
    assert_eq!(
        data,
        CardData {
            fsrs_difficulty: Some(7.0),
            ..CardData::default()
        }
    );
    let data = CardData::from_json(r#"{"pos":4294967296,"s":1e60,"lrt":-5,"cd":""}"#);
    assert_eq!(data.original_position, None);
    assert_eq!(data.fsrs_stability, None);
    assert_eq!(data.last_review_time, Some(TimestampSecs(-5)));
    assert_eq!(data.custom_data.as_deref(), Some(""));
    assert_eq!(
        CardData::from_json(r#"{"pos":2.0}"#).original_position,
        None,
        "pos must be an integer"
    );
}

#[test]
fn memory_state_needs_both_values() {
    let data = CardData::from_json(r#"{"s":2.5,"d":4}"#);
    assert_eq!(
        data.memory_state(),
        Some(FsrsMemoryState {
            stability: 2.5,
            difficulty: 4.0
        })
    );
    assert_eq!(CardData::from_json(r#"{"s":2.5}"#).memory_state(), None);
}
