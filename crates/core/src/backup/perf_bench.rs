//! PERF-BACKUP probe (ignored): how long a backup holds the collection, at 200k cards.
//!
//! ```text
//! ATHENA_HEAVY_CASES=full cargo test -p athena-core --release --lib perf_bench -- --ignored --nocapture
//! ```
//!
//! Without `ATHENA_HEAVY_CASES=full` the collection has a tenth of the cards and nothing is
//! asserted. It prints `lock_ms` (the part under the collection lock: `start_backup`), `job_ms`
//! (the off-lock part), and for comparison `live_ms` (the old way: export from the live
//! collection, all of it under the lock). Peak RSS comes from `/proc/self/status` (Linux).

use std::time::Instant;

use super::*;
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::TestDir;
use crate::time::FixedClock;

const FULL_CARDS: u64 = 200_000;

/// Peak resident set in MiB since the last [`reset_peak`] (0 where /proc is missing).
fn peak_rss_mib() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find_map(|l| l.strip_prefix("VmHWM:"))
                .and_then(|l| l.trim().trim_end_matches("kB").trim().parse::<u64>().ok())
        })
        .map_or(0, |kib| kib / 1024)
}

fn reset_peak() {
    // "5" resets the high-water mark (Linux >= 4.0); ignored elsewhere.
    let _ = std::fs::write("/proc/self/clear_refs", "5");
}

/// `cards` cards (two per note), 1.6 revlog rows per card, written with plain SQL.
fn fill(col: &Collection, cards: u64) {
    let cards = i64::try_from(cards).unwrap();
    let notes = cards / 2;
    let mid = col
        .get_notetype_by_name("Basic (and reversed card)")
        .unwrap()
        .unwrap()
        .id
        .0;
    let revlog = cards * 8 / 5;
    let db = col.storage.db();
    db.execute_batch("BEGIN").unwrap();
    db.execute(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1) \
         INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
         SELECT 1600000000000 + i, 'g' || i, ?2, 1700000000, 0, '', \
         'front ' || i || char(31) || 'back ' || i, 'front ' || i, i, 0, '' FROM n",
        rusqlite::params![notes, mid],
    )
    .unwrap();
    db.execute(
        "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, \
         lapses, left, odue, odid, flags, data) \
         SELECT notes.id * 4 + o.ord, notes.id, 1, o.ord, 1700000000, 0, 2, 2, 1 + notes.id % 90, \
         10, 2500, 5, 0, 0, 0, 0, 0, '{}' \
         FROM notes, (SELECT 0 AS ord UNION ALL SELECT 1) AS o",
        [],
    )
    .unwrap();
    db.execute(
        "WITH RECURSIVE r(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM r WHERE i < ?1) \
         INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
         SELECT 1650000000000 + i, (1600000000001 + i % ?2) * 4 + i % 2, 0, 3, 10, 5, 2500, \
         4000, 1 FROM r",
        rusqlite::params![revlog - 1, notes],
    )
    .unwrap();
    db.execute_batch("COMMIT").unwrap();
}

// Not timed: the generator writes the shape the audit measured (2 cards per note, 1.6 revlog
// rows per card), and a backup of it restores.
#[test]
fn perf_bench_fill_builds_the_expected_rows() {
    let dir = TestDir::new();
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(std::sync::Arc::new(FixedClock::at_secs(1_795_694_400)))
        .build()
        .unwrap();
    fill(&col, 1_000);
    let count = |table: &str| -> i64 {
        col.storage
            .db()
            .query_row(&format!("SELECT count() FROM {table}"), [], |r| r.get(0))
            .unwrap()
    };
    assert_eq!(count("notes"), 500);
    assert_eq!(count("cards"), 1_000);
    assert_eq!(count("revlog"), 1_600);
    let orphans: i64 = col
        .storage
        .db()
        .query_row(
            "SELECT count() FROM revlog WHERE cid NOT IN (SELECT id FROM cards)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(orphans, 0, "every revlog row belongs to a card");
    let job = col
        .start_backup(&dir.file("backups"), true)
        .unwrap()
        .unwrap();
    assert!(job.run(&JobContext::none()).unwrap().exists());
}

#[test]
#[ignore = "benchmark: run with --release --ignored --nocapture (see the module doc)"]
fn perf_bench_backup_lock_time() {
    let cards = crate::heavy_cases::scale(FULL_CARDS, 2_000);
    let dir = TestDir::new();
    let clock = std::sync::Arc::new(FixedClock::at_secs(1_795_694_400));
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(clock)
        .build()
        .unwrap();
    fill(&col, cards);
    let folder = dir.file("backups");

    reset_peak();
    let started = Instant::now();
    let job = col.start_backup(&folder, true).unwrap().unwrap();
    let lock_ms = started.elapsed().as_millis();
    let started = Instant::now();
    let path = job.run(&JobContext::none()).unwrap();
    let job_ms = started.elapsed().as_millis();
    let job_rss = peak_rss_mib();
    let size_mib = std::fs::metadata(&path).unwrap().len() / (1024 * 1024);

    // The old way: the same pipeline, but exporting from the live collection under the lock.
    reset_peak();
    let started = Instant::now();
    let plan = col
        .plan_backup(&folder, true, BackupLimits::default(), false)
        .unwrap()
        .unwrap();
    col.backup_live(plan).unwrap();
    let live_ms = started.elapsed().as_millis();
    let live_rss = peak_rss_mib();

    println!(
        "perf_bench backup cards={cards} lock_ms={lock_ms} job_ms={job_ms} job_peak_rss_mib={job_rss} \
         live_ms={live_ms} live_peak_rss_mib={live_rss} colpkg_mib={size_mib}"
    );
    if crate::heavy_cases::is_full(FULL_CARDS) {
        assert!(lock_ms <= 1_000, "lock held {lock_ms} ms at {cards} cards");
    }
}
