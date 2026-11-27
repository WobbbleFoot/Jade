//! Deck-options scheduler queries (CCR-8/9). ANALYSIS §4 (study day), §6.1–§6.2 (steps).

use super::*;
use crate::time::FixedClock;

/// 2024-03-10 15:30 UTC: 12.5 h before the 04:00 rollover.
const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn label(seconds: u32, unit: TimeUnit, amount: f32, less_than: bool) -> IntervalLabel {
    IntervalLabel {
        seconds,
        unit,
        amount,
        less_than,
        end: seconds == 0,
    }
}

/// ANALYSIS §4: today's number is `timing_today().days_elapsed` and moves at the rollover.
#[test]
fn scheduler_today_follows_the_rollover() {
    let clock = FixedClock::at_secs(NOW);
    let col = Collection::new_in_memory(clock.clone()).unwrap();
    let today = col.scheduler_today().unwrap();
    assert_eq!(today, col.timing_today().unwrap().days_elapsed);
    let until = i64::from(col.timing_today().unwrap().secs_until_rollover());
    clock.advance_secs(until - 1);
    assert_eq!(col.scheduler_today().unwrap(), today);
    clock.advance_secs(1);
    assert_eq!(col.scheduler_today().unwrap(), today + 1);
}

/// Anki `answer_button_time_collapsible`: natural unit, decimals only for months/years, "<"
/// under the learn-ahead limit, "(end)" at 0.
#[test]
fn labels_follow_answer_button_time_collapsible() {
    assert_eq!(
        interval_label(0, 1200),
        label(0, TimeUnit::Seconds, 0.0, false)
    );
    assert_eq!(
        interval_label(45, 1200),
        label(45, TimeUnit::Seconds, 45.0, true)
    );
    assert_eq!(
        interval_label(60, 1200),
        label(60, TimeUnit::Minutes, 1.0, true)
    );
    assert_eq!(
        interval_label(330, 1200),
        label(330, TimeUnit::Minutes, 6.0, true)
    );
    assert_eq!(
        interval_label(1200, 1200),
        label(1200, TimeUnit::Minutes, 20.0, false)
    );
    assert_eq!(
        interval_label(5_400, 0),
        label(5_400, TimeUnit::Hours, 2.0, false)
    );
    assert_eq!(
        interval_label(4 * 86_400, 0),
        label(345_600, TimeUnit::Days, 4.0, false)
    );
    let m = interval_label(45 * 86_400, 0);
    assert_eq!((m.unit, m.amount), (TimeUnit::Months, 1.5));
    let y = interval_label(400 * 86_400, 0);
    assert_eq!((y.unit, y.amount), (TimeUnit::Years, 1.1));
}

/// ANALYSIS §6.1–§6.2 defaults (1m 10m, graduating 1d, easy 4d): Again 1m, Hard 5.5m → 6m
/// (average of the first two steps), Good 10m, Easy 4d; Good through the steps graduates to 1d.
#[test]
fn steps_preview_default_preset() {
    let col = col();
    let p = col.steps_preview(&DeckConfigInner::default()).unwrap();
    assert_eq!(p.again, label(60, TimeUnit::Minutes, 1.0, true));
    assert_eq!(p.hard, label(330, TimeUnit::Minutes, 6.0, true));
    assert_eq!(p.good, label(600, TimeUnit::Minutes, 10.0, true));
    assert_eq!(p.easy, label(4 * 86_400, TimeUnit::Days, 4.0, false));
    assert_eq!(p.graduating, label(86_400, TimeUnit::Days, 1.0, false));
}

/// ANALYSIS §6.2: a step reaching the rollover shows as days; graduation uses the preset;
/// no steps → Good graduates at once.
#[test]
fn steps_preview_custom_presets() {
    let col = col();
    let config = DeckConfigInner {
        learn_steps: vec![2.0, 1440.0],
        graduating_interval_good: 3,
        graduating_interval_easy: 6,
        ..DeckConfigInner::default()
    };
    let p = col.steps_preview(&config).unwrap();
    assert_eq!(p.again, label(120, TimeUnit::Minutes, 2.0, true));
    assert_eq!(p.good, label(86_400, TimeUnit::Days, 1.0, false));
    assert_eq!(p.easy, label(6 * 86_400, TimeUnit::Days, 6.0, false));
    assert_eq!(p.graduating, label(3 * 86_400, TimeUnit::Days, 3.0, false));

    let none = DeckConfigInner {
        learn_steps: Vec::new(),
        ..DeckConfigInner::default()
    };
    let p = col.steps_preview(&none).unwrap();
    assert_eq!(p.good, label(86_400, TimeUnit::Days, 1.0, false));
    assert_eq!(p.graduating, p.good);
}
