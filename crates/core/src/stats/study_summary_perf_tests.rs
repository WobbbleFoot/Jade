//! 200k-card performance test for the study streak and session summary (CCR-STUDY-SUMMARY b).
//! Ignored by default (needs a quiet machine); run:
//! `cargo test -p athena-core --release study_summary_200k -- --ignored --nocapture`.
//! Budget (plan, "a few ms at 200k cards"): median of 20 runs under 10 ms for each query.
//! Data: 2,000,000 revlog rows over 365 study days for 200,000 distinct cards, so the streak
//! walks 365 days. Revlog-only: neither query reads `cards`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::time::{Duration, Instant};

use super::*;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600; // 15:30 UTC, today started 04:00 UTC
const DAY: i64 = 86_400;
const ROWS: i64 = 2_000_000;
const DAYS: i64 = 365;
const CARDS: i64 = 200_000;
const BUDGET: Duration = Duration::from_millis(10);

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

#[test]
#[ignore = "timing run, needs a quiet machine: --release --ignored --nocapture"]
fn study_summary_200k_cards_within_budget() {
    let col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let nda = col.timing_today().unwrap().next_day_at.0;
    {
        let db = col.storage.db();
        db.execute_batch("BEGIN").unwrap();
        let mut stmt = db
            .prepare(
                "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, 1, 2500, 4000, 1)",
            )
            .unwrap();
        for i in 0..ROWS {
            let back = i % DAYS; // 0 = today
            let secs = (i / DAYS) * 15 % DAY; // unique (back, secs) pair per row
            let id = (nda - (back + 1) * DAY + secs) * 1000;
            stmt.execute(rusqlite::params![id, 1 + i % CARDS, 1 + i % 4])
                .unwrap();
        }
        drop(stmt);
        db.execute_batch("COMMIT").unwrap();
    }

    assert_eq!(col.study_streak().unwrap().days, 365);
    let since = col.session_mark().unwrap().since_ms - 30 * 60 * 1000;
    let session = col.session_summary(since).unwrap();
    assert!(session.answered > 0);

    let streak = median(|| {
        col.study_streak().unwrap();
    });
    let summary = median(|| {
        col.session_summary(since).unwrap();
    });
    // Informational: a window that reaches back through the whole log (not a session shape).
    let full = median(|| {
        col.session_summary(0).unwrap();
    });
    println!(
        "study_summary_200k rows={ROWS} streak_ms={:.3} summary_ms={:.3} full_scan_ms={:.3}",
        streak.as_secs_f64() * 1e3,
        summary.as_secs_f64() * 1e3,
        full.as_secs_f64() * 1e3
    );
    assert!(
        streak < BUDGET,
        "study_streak median {streak:?} over {BUDGET:?}"
    );
    assert!(
        summary < BUDGET,
        "session_summary median {summary:?} over {BUDGET:?}"
    );
}
