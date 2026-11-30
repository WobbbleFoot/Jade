//! 200k-card performance test for the study streak and session summary (CCR-STUDY-SUMMARY b,
//! STREAK-JOIN). Ignored by default (needs a quiet machine); run:
//! `cargo test -p athena-core --release study_summary_200k -- --ignored --nocapture`.
//! Data: 2,000,000 revlog rows for 200,000 real `cards` rows (the streak joins `cards` by
//! `EXISTS`, A-STREAK-ORPHANS). Three shapes: a 365-day streak, a 1,234-day streak, and an
//! orphan-heavy log whose newest ~500k rows (92 days) belong to cards that no longer exist, so
//! the walk skips them one rowid lookup each.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::time::{Duration, Instant};

use super::*;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600; // 15:30 UTC, today started 04:00 UTC
const DAY: i64 = 86_400;
const ROWS: i64 = 2_000_000;
const CARDS: i64 = 200_000;
/// Orphan-heavy: days 2 to 93 back (92 days, about 504k rows) have no card; today and
/// yesterday are live, so the streak is 2 and the walk's third step skips the whole stretch.
const ORPHAN_BACK: std::ops::Range<i64> = 2..94;
/// Budget for a session summary of a 30-minute window and for a streak (median of 20 runs).
/// The streak figure is set from the measurement of STREAK-JOIN (see the report).
const BUDGET: Duration = Duration::from_millis(10);
/// Worst case: the orphan-heavy streak.
const ORPHAN_BUDGET: Duration = Duration::from_millis(50);

fn median(mut f: impl FnMut()) -> Duration {
    let mut runs: Vec<Duration> = (0..20)
        .map(|_| {
            let t = Instant::now();
            f();
            t.elapsed()
        })
        .collect();
    runs.sort();
    runs[runs.len() / 2]
}

/// `ROWS` revlog rows over `days` study days (one row per unique (day, second) slot) for
/// `CARDS` real cards; rows whose "days back" fall in `orphan_back` point at a missing card.
fn fixture(days: i64, orphan_back: Option<std::ops::Range<i64>>) -> Collection {
    let col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let nda = col.timing_today().unwrap().next_day_at.0;
    let db = col.storage.db();
    db.execute_batch("BEGIN").unwrap();
    {
        let mut card = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, ?1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        for id in 1..=CARDS {
            card.execute([id]).unwrap();
        }
        let mut rev = db
            .prepare(
                "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, 1, 2500, 4000, 1)",
            )
            .unwrap();
        for i in 0..ROWS {
            let back = i % days; // 0 = today
            let secs = (i / days) * 15 % DAY; // unique (back, secs) pair per row
            let id = (nda - (back + 1) * DAY + secs) * 1000;
            let orphan = orphan_back.as_ref().is_some_and(|r| r.contains(&back));
            let cid = if orphan { CARDS + 1 + i } else { 1 + i % CARDS };
            rev.execute(rusqlite::params![id, cid, 1 + i % 4]).unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    col
}

fn streak_ms(col: &Collection) -> (Duration, u32) {
    let days = col.study_streak().unwrap().days;
    (
        median(|| {
            col.study_streak().unwrap();
        }),
        days,
    )
}

#[test]
#[ignore = "timing run, needs a quiet machine: --release --ignored --nocapture"]
fn study_summary_200k_cards_within_budget() {
    // The 365-day streak, the session window and the whole-log window.
    let col = fixture(365, None);
    let (streak, days) = streak_ms(&col);
    assert_eq!(days, 365);
    let since = col.session_mark().unwrap().since_ms - 30 * 60 * 1000;
    let session = col.session_summary(since).unwrap();
    assert!(session.answered > 0);
    let summary = median(|| {
        col.session_summary(since).unwrap();
    });
    // A window that reaches back through the whole log (not a session shape): asserted for what
    // it returns, timed, and left without a budget (SUMMARY-WINDOW-CLAMP owns that).
    let full_answers = col.session_summary(0).unwrap().answered;
    assert!(full_answers > session.answered && i64::from(full_answers) <= ROWS);
    let full = median(|| {
        col.session_summary(0).unwrap();
    });
    println!(
        "study_summary_200k rows={ROWS} cards={CARDS} streak365_ms={:.3} summary_ms={:.3} \
         full_scan_ms={:.3}",
        streak.as_secs_f64() * 1e3,
        summary.as_secs_f64() * 1e3,
        full.as_secs_f64() * 1e3
    );
    drop(col);

    // A 1,234-day streak (the longest the mock end screen shows).
    let col = fixture(1_234, None);
    let (long, days) = streak_ms(&col);
    assert_eq!(days, 1_234);
    println!(
        "study_summary_200k streak1234_ms={:.3}",
        long.as_secs_f64() * 1e3
    );
    drop(col);

    // Orphan-heavy: the walk skips about 500k orphan rows to find the next live one.
    let col = fixture(365, Some(ORPHAN_BACK));
    let (orphans, days) = streak_ms(&col);
    assert_eq!(days, 2, "today and yesterday are live, then 92 orphan days");
    println!(
        "study_summary_200k streak_orphan_heavy_ms={:.3}",
        orphans.as_secs_f64() * 1e3
    );
    drop(col);

    assert!(
        streak < BUDGET,
        "study_streak (365 days) median {streak:?} over {BUDGET:?}"
    );
    assert!(
        long < BUDGET,
        "study_streak (1,234 days) median {long:?} over {BUDGET:?}"
    );
    assert!(
        summary < BUDGET,
        "session_summary median {summary:?} over {BUDGET:?}"
    );
    assert!(
        orphans < ORPHAN_BUDGET,
        "study_streak (orphan-heavy) median {orphans:?} over {ORPHAN_BUDGET:?}"
    );
}
