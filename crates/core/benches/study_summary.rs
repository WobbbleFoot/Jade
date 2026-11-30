//! Study summary budget (CCR-STUDY-SUMMARY b, plan: "a few ms at 200k cards"):
//! `study_streak` (365-day streak) and `session_summary` (30-minute session window) over
//! 2,000,000 revlog rows for 200,000 distinct cards. Run with
//! `cargo bench -p athena-core --bench study_summary`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::PathBuf;
use std::sync::Arc;

use athena_core::collection::Collection;
use athena_core::time::FixedClock;
use criterion::{Criterion, criterion_group, criterion_main};

const NOW: i64 = 1_710_084_600; // 15:30 UTC, today started 04:00 UTC
const DAY: i64 = 86_400;
const ROWS: i64 = 2_000_000;
const DAYS: i64 = 365;
const CARDS: i64 = 200_000;

fn build(path: &PathBuf) {
    let _ = std::fs::remove_file(path);
    let col = Collection::open(path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let nda = col.timing_today().unwrap().next_day_at.0;
    col.close(false).unwrap();

    let db = rusqlite::Connection::open(path).unwrap();
    db.execute_batch("BEGIN").unwrap();
    {
        let mut stmt = db
            .prepare(
                "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, 1, 2500, 4000, 1)",
            )
            .unwrap();
        for i in 0..ROWS {
            let back = i % DAYS; // 0 = today
            let secs = (i / DAYS) * 15 % DAY; // unique (back, secs) per row
            let id = (nda - (back + 1) * DAY + secs) * 1000;
            stmt.execute(rusqlite::params![id, 1 + i % CARDS, 1 + i % 4])
                .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
}

fn study_summary(c: &mut Criterion) {
    let path = std::env::temp_dir().join(format!(
        "athena-bench-study-summary-{}.db",
        std::process::id()
    ));
    build(&path);
    let col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let since = col.session_mark().unwrap().since_ms - 30 * 60 * 1000;
    c.bench_function("study_streak 365 days / 2M revlog rows", |b| {
        b.iter(|| col.study_streak().unwrap());
    });
    c.bench_function("session_summary 30 min / 2M revlog rows", |b| {
        b.iter(|| col.session_summary(since).unwrap());
    });
    col.close(false).unwrap();
    let _ = std::fs::remove_file(&path);
}

criterion_group!(benches, study_summary);
criterion_main!(benches);
