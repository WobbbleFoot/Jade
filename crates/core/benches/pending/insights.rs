//! Insights budgets (D16, P18.01): `insights_tree` on 200k cards / 500k revlog rows must take
//! < 150 ms. Run with `cargo bench -p jade-core --bench insights` once the manifest entry
//! `[[bench]] name = "insights", path = "benches/pending/insights.rs", harness = false` exists.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::PathBuf;
use std::sync::Arc;

use criterion::{Criterion, criterion_group, criterion_main};
use jade_core::collection::Collection;
use jade_core::stats::InsightsPeriod;
use jade_core::time::FixedClock;

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;
const CARDS: i64 = 200_000;
const REVLOG: i64 = 500_000;

/// 50 top-level decks with 9 children each, mixed card kinds, FSRS states on a quarter of the
/// cards, and 500k answers over the last 90 days.
fn build(path: &PathBuf) -> Vec<i64> {
    let _ = std::fs::remove_file(path);
    let mut col = Collection::open(path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let mut decks = Vec::new();
    for i in 0..50 {
        decks.push(col.add_deck(&format!("Top{i}")).unwrap().output.0);
        for j in 0..9 {
            decks.push(col.add_deck(&format!("Top{i}::Sub{j}")).unwrap().output.0);
        }
    }
    let timing = col.timing_today().unwrap();
    let today = i64::from(timing.days_elapsed);
    let today_start = timing.next_day_at.0 - DAY;
    col.close().unwrap();

    let db = rusqlite::Connection::open(path).unwrap();
    db.execute_batch("BEGIN").unwrap();
    {
        let mut ins = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, 1, ?2, 0, 0, 0, ?3, ?3, ?4, ?5, 2500, 1, 0, 0, 0, 0, 0, ?6)",
            )
            .unwrap();
        for i in 0..CARDS {
            let deck = decks[usize::try_from(i).unwrap() % decks.len()];
            let (ty, due, ivl, data) = match i % 4 {
                0 => (0, i, 0, String::new()),
                1 => (
                    2,
                    today - (i % 30),
                    25,
                    format!(r#"{{"s":20.0,"d":5.0,"lrt":{}}}"#, NOW - 3 * DAY),
                ),
                2 => (2, today + (i % 30), 10, String::new()),
                _ => (1, NOW - 60, 0, String::new()),
            };
            ins.execute(rusqlite::params![
                2_000_000_000 + i,
                deck,
                ty,
                due,
                ivl,
                data
            ])
            .unwrap();
        }
        let mut rv = db
            .prepare(
                "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, 1, 2500, ?4, 1)",
            )
            .unwrap();
        for i in 0..REVLOG {
            let cid = 2_000_000_000 + (i * 7) % CARDS;
            let id = (today_start - (i % 90) * DAY + i % 80_000) * 1000 + i;
            rv.execute(rusqlite::params![id, cid, 1 + i % 4, 2000 + i % 5000])
                .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    decks
}

fn insights(c: &mut Criterion) {
    let path = std::env::temp_dir().join(format!("jade-bench-insights-{}.db", std::process::id()));
    let decks = build(&path);
    let col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    c.bench_function(
        "insights_tree week 500 decks / 200k cards / 500k revlog",
        |b| {
            b.iter(|| col.insights_tree(InsightsPeriod::Week).unwrap());
        },
    );
    c.bench_function("deck_insights top deck", |b| {
        b.iter(|| {
            col.deck_insights(
                jade_core::ids::DeckId(decks[0]),
                InsightsPeriod::Month,
                true,
            )
            .unwrap()
        });
    });
    c.bench_function("deck_insights top deck, no streak", |b| {
        b.iter(|| {
            col.deck_insights(
                jade_core::ids::DeckId(decks[0]),
                InsightsPeriod::Month,
                false,
            )
            .unwrap()
        });
    });
    col.close().unwrap();
    let _ = std::fs::remove_file(&path);
}

criterion_group!(benches, insights);
criterion_main!(benches);
