//! Custom scheduling script storage (P14.02, ANALYSIS §3.3 `cd`; Anki `cardStateCustomizer`).

use super::*;
use crate::error::AppErrorKind;
use crate::time::FixedClock;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::new(crate::time::TimestampMillis(
        1_710_084_600_000,
    )))
    .unwrap()
}

/// ANALYSIS §3.3: no script stored means custom scheduling is off (empty string).
#[test]
fn script_defaults_to_empty() {
    assert_eq!(col().custom_scheduling_script().unwrap(), "");
}

/// ANALYSIS §3.3: the script round-trips under Anki's `cardStateCustomizer` key.
#[test]
fn script_round_trips_under_anki_key() {
    let mut col = col();
    let script = "states.good.normal.review.scheduledDays = 3; customData.good.v = 1;";
    col.set_custom_scheduling_script(script).unwrap();
    assert_eq!(col.custom_scheduling_script().unwrap(), script);
    assert_eq!(
        col.get_config_json(CUSTOM_SCRIPT_KEY).unwrap(),
        Some(serde_json::Value::String(script.into()))
    );
    col.set_custom_scheduling_script("").unwrap();
    assert_eq!(col.custom_scheduling_script().unwrap(), "");
}

/// A non-string value (e.g. from a foreign collection) reads as "off".
#[test]
fn non_string_value_reads_as_empty() {
    let mut col = col();
    col.set_config_json(CUSTOM_SCRIPT_KEY, serde_json::json!(42))
        .unwrap();
    assert_eq!(col.custom_scheduling_script().unwrap(), "");
}

/// Saving is an undoable op.
#[test]
fn saving_is_undoable() {
    let mut col = col();
    col.set_custom_scheduling_script("a").unwrap();
    col.set_custom_scheduling_script("b").unwrap();
    col.undo().unwrap();
    assert_eq!(col.custom_scheduling_script().unwrap(), "a");
}

/// Oversized scripts are rejected and nothing is stored.
#[test]
fn oversized_script_is_rejected() {
    let mut col = col();
    let big = "x".repeat(MAX_CUSTOM_SCRIPT_BYTES + 1);
    let err = col.set_custom_scheduling_script(&big).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(col.custom_scheduling_script().unwrap(), "");
    col.set_custom_scheduling_script(&"x".repeat(MAX_CUSTOM_SCRIPT_BYTES))
        .unwrap();
}
