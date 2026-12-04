//! SQLITE-ANALYZE probe (ignored, R54): browser first pages when one deck holds every card,
//! without planner statistics and after `refresh_planner_stats`, on the same 200k-card file.
//!
//! ```text
//! TMPDIR=<a dir on a real disk> JADE_HEAVY_CASES=full \
//!   cargo test -p jade-core --release --lib perf_bench_planner_stats -- --ignored --nocapture
//! ```
//!
//! Without `JADE_HEAVY_CASES=full` the collection has a tenth of the cards and nothing is
//! asserted. Each case prints the median of 5 runs of `browser_search_page` (50 ids + total).

use std::time::Instant;

use crate::browser::{BrowserColumn, BrowserMode};
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::TestDir;
use crate::time::FixedClock;

const FULL_CARDS: u64 = 200_000;
const NOW: i64 = 1_710_084_600;

const CASES: [(&str, &str, BrowserMode, BrowserColumn); 6] = [
    (
        "cards deck by created",
        "deck:Default",
        BrowserMode::Cards,
        BrowserColumn::CardCreated,
    ),
    (
        "cards deck by sort field",
        "deck:Default",
        BrowserMode::Cards,
        BrowserColumn::SortField,
    ),
    (
        "notes deck by due",
        "deck:Default",
        BrowserMode::Notes,
        BrowserColumn::Due,
    ),
    (
        "notes deck by created",
        "deck:Default",
        BrowserMode::Notes,
        BrowserColumn::CardCreated,
    ),
    (
        "cards is:learn by created",
        "is:learn",
        BrowserMode::Cards,
        BrowserColumn::CardCreated,
    ),
    (
        "notes is:learn by due",
        "is:learn",
        BrowserMode::Notes,
        BrowserColumn::Due,
    ),
];

/// Median milliseconds of each case, in `CASES` order.
fn measure(col: &mut crate::collection::Collection) -> Vec<f64> {
    CASES
        .iter()
        .map(|(_, search, mode, column)| {
            let mut runs: Vec<f64> = (0..5)
                .map(|_| {
                    let t = Instant::now();
                    col.browser_search_page(search, *mode, *column, false, 0, 50)
                        .unwrap();
                    t.elapsed().as_secs_f64() * 1000.0
                })
                .collect();
            runs.sort_by(f64::total_cmp);
            runs[2]
        })
        .collect()
}

#[test]
#[ignore = "benchmark: run with --release --ignored --nocapture (see the module doc)"]
fn perf_bench_planner_stats() {
    let cards = i64::try_from(crate::heavy_cases::scale(FULL_CARDS, 20_000)).unwrap();
    let dir = TestDir::new();
    let path = dir.file("col.anki2");
    let open = || {
        CollectionBuilder::new(&path)
            .clock(std::sync::Arc::new(FixedClock::at_secs(NOW)))
            .build()
            .unwrap()
    };
    let col = open();
    let db = col.storage.db();
    let mid: i64 = db
        .query_row("SELECT id FROM notetypes ORDER BY id LIMIT 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    // One note and one card per id, all in Default. The browser bench's mix: one card in 50 in
    // the learn queue, one in 4 new, the rest review cards over 400 days.
    db.execute_batch("BEGIN").unwrap();
    db.execute(
        "WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < ?1) \
         INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
         SELECT i, 'g' || i, ?2, 0, 0, '', 'word' || i || char(31) || 'back', 'word' || i, \
         0, 0, '' FROM s",
        rusqlite::params![cards, mid],
    )
    .unwrap();
    db.execute(
        "WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < ?1) \
         INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
         reps, lapses, left, odue, odid, flags, data) \
         SELECT i, i, 1, 0, 0, 0, \
         CASE WHEN i % 50 = 0 THEN 1 WHEN i % 4 = 0 THEN 0 ELSE 2 END, \
         CASE WHEN i % 50 = 0 THEN 1 WHEN i % 4 = 0 THEN 0 ELSE 2 END, \
         CASE WHEN i % 50 = 0 THEN ?2 + (i * 37) % 7200 WHEN i % 4 = 0 THEN i \
         ELSE (i * 7919) % 400 END, \
         0, 0, 0, 0, 0, 0, 0, 0, '' FROM s",
        rusqlite::params![cards, NOW],
    )
    .unwrap();
    db.execute_batch("COMMIT").unwrap();
    col.close().unwrap();

    // Reopen: the open-time refresh runs. "Before" drops the stats again on this connection.
    let mut col = open();
    let refresh_on_open = col.storage.db().query_row(
        "SELECT count() FROM sqlite_schema WHERE name = 'sqlite_stat1'",
        [],
        |r| r.get::<_, i64>(0),
    );
    col.storage
        .db()
        .execute_batch("DROP TABLE IF EXISTS sqlite_stat1; DROP TABLE IF EXISTS sqlite_stat4;")
        .unwrap();
    // Reload the (now empty) stats into the planner.
    col.storage
        .db()
        .execute_batch("ANALYZE sqlite_schema;")
        .unwrap();
    let before = measure(&mut col);
    let t = Instant::now();
    let refreshed = col.storage.refresh_planner_stats(false).unwrap();
    let refresh_ms = t.elapsed().as_secs_f64() * 1000.0;
    let after = measure(&mut col);
    println!(
        "perf_bench planner_stats cards={cards} stat1_after_open={refresh_on_open:?} \
         refreshed={refreshed} refresh_ms={refresh_ms:.1}"
    );
    for ((name, ..), (b, a)) in CASES.iter().zip(before.iter().zip(&after)) {
        println!("perf_bench planner_stats {name}: before {b:.2} ms, after {a:.2} ms");
    }
    if crate::heavy_cases::is_full(FULL_CARDS) {
        assert!(refreshed);
        // The deck first page by id was ~170 ms without stats; with them it is a scan.
        assert!(after[0] < 50.0, "cards deck page {:.1} ms", after[0]);
    }
}
