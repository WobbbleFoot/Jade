//! Study summary budget (CCR-STUDY-SUMMARY b, STREAK-JOIN, STREAK-BUDGET): `study_streak` (365
//! days, 1,234 days, and an orphan-heavy log; one recursive per-day walk in SQL) and
//! `session_summary` (30-minute session window) over 2,000,000 revlog rows for 200,000 real
//! cards. Run with
//! `cargo bench -p jade-core --bench study_summary`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use criterion::{Criterion, criterion_group, criterion_main};
use jade_core::collection::Collection;
use jade_core::time::FixedClock;

const NOW: i64 = 1_710_084_600; // 15:30 UTC, today started 04:00 UTC
const DAY: i64 = 86_400;
const ROWS: i64 = 2_000_000;
const CARDS: i64 = 200_000;
/// Orphan-heavy: days 2 to 93 back (about 504k rows) point at cards that no longer exist.
const ORPHAN_BACK: Range<i64> = 2..94;

/// A temp database that is removed (with its journal files) when dropped, also on a panic.
struct TempDb(PathBuf);

impl TempDb {
    fn new(tag: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
            "jade-bench-study-summary-{tag}-{}.db",
            std::process::id()
        ));
        let db = Self(path);
        db.remove();
        db
    }

    fn remove(&self) {
        for suffix in ["", "-wal", "-shm", "-journal"] {
            let mut name = self.0.clone().into_os_string();
            name.push(suffix);
            let _ = std::fs::remove_file(PathBuf::from(name));
        }
    }
}

impl Drop for TempDb {
    fn drop(&mut self) {
        self.remove();
    }
}

/// `ROWS` revlog rows over `days` study days for `CARDS` real cards; rows whose "days back" fall
/// in `orphan_back` point at a missing card.
fn build(path: &Path, days: i64, orphan_back: Option<Range<i64>>) {
    let col = Collection::open(path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let nda = col.timing_today().unwrap().next_day_at.0;
    col.close().unwrap();

    let db = rusqlite::Connection::open(path).unwrap();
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
            let secs = (i / days) * 15 % DAY; // unique (back, secs) per row
            let id = (nda - (back + 1) * DAY + secs) * 1000;
            let orphan = orphan_back.as_ref().is_some_and(|r| r.contains(&back));
            let cid = if orphan { CARDS + 1 + i } else { 1 + i % CARDS };
            rev.execute(rusqlite::params![id, cid, 1 + i % 4]).unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
}

fn open_built(tag: &str, days: i64, orphan_back: Option<Range<i64>>) -> (TempDb, Collection) {
    let tmp = TempDb::new(tag);
    build(&tmp.0, days, orphan_back);
    let col = Collection::open(&tmp.0, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    (tmp, col)
}

fn study_summary(c: &mut Criterion) {
    {
        let (_tmp, col) = open_built("365", 365, None);
        let since = col.session_mark().unwrap().since_ms - 30 * 60 * 1000;
        c.bench_function("study_streak 365 days / 2M revlog rows", |b| {
            b.iter(|| col.study_streak().unwrap());
        });
        c.bench_function("session_summary 30 min / 2M revlog rows", |b| {
            b.iter(|| col.session_summary(since).unwrap());
        });
        col.close().unwrap();
    }
    {
        let (_tmp, col) = open_built("1234", 1_234, None);
        c.bench_function("study_streak 1234 days / 2M revlog rows", |b| {
            b.iter(|| col.study_streak().unwrap());
        });
        col.close().unwrap();
    }
    {
        let (_tmp, col) = open_built("orphans", 365, Some(ORPHAN_BACK));
        c.bench_function(
            "study_streak orphan-heavy (500k orphans) / 2M revlog rows",
            |b| b.iter(|| col.study_streak().unwrap()),
        );
        col.close().unwrap();
    }
}

criterion_group!(benches, study_summary);
criterion_main!(benches);
