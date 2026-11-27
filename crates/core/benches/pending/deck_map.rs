//! Card Map budget (D16, P18.02): `deck_map` for a 50,000-card deck must take < 200 ms with a
//! raw payload under 24 bytes per card. Also times `trouble_spots` and `card_insights`.
//! Run with `cargo bench -p athena-core --bench deck_map` once the manifest entry
//! `[[bench]] name = "deck_map", path = "benches/pending/deck_map.rs", harness = false` exists.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::PathBuf;
use std::sync::Arc;

use athena_core::collection::Collection;
use athena_core::ids::CardId;
use athena_core::time::FixedClock;
use criterion::{Criterion, criterion_group, criterion_main};

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;
const CARDS: i64 = 50_000;
const FIRST_CARD: i64 = 3_000_000_000;

/// One deck of 50k cards on 12.5k notes (tagged), three counted answers per card.
fn build(path: &PathBuf) -> i64 {
    let _ = std::fs::remove_file(path);
    let mut col = Collection::open(path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let deck = col.add_deck("Big").unwrap().output.0;
    let timing = col.timing_today().unwrap();
    let today = i64::from(timing.days_elapsed);
    let today_start = timing.next_day_at.0 - DAY;
    col.close(false).unwrap();

    let db = rusqlite::Connection::open(path).unwrap();
    db.execute_batch("BEGIN").unwrap();
    for n in 0..CARDS / 4 {
        let tags = match n % 5 {
            0 => " leech hard ",
            1 => " hard ",
            2 => " easy ",
            _ => "",
        };
        db.execute(
            "INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
             VALUES (?1, ?2, 1, 0, 0, ?3, 'x', 'x', 0, 0, '')",
            rusqlite::params![4_000_000_000 + n, format!("g{n}"), tags],
        )
        .unwrap();
    }
    for i in 0..CARDS {
        db.execute(
            "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
             reps, lapses, left, odue, odid, flags, data) \
             VALUES (?1, ?2, ?3, 0, 0, 0, 2, 2, ?4, 10, 2500, 3, ?5, 0, 0, 0, 0, '')",
            rusqlite::params![
                FIRST_CARD + i,
                4_000_000_000 + i / 4,
                deck,
                today + i % 30,
                i % 7
            ],
        )
        .unwrap();
        for k in 0..3 {
            db.execute(
                "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, 1, 2500, 4000, 1)",
                rusqlite::params![
                    (today_start - (k + 1) * DAY) * 1000 + i % 1000,
                    FIRST_CARD + i,
                    1 + (i + k) % 4
                ],
            )
            .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    deck
}

fn deck_map(c: &mut Criterion) {
    let path = std::env::temp_dir().join(format!("athena-bench-deckmap-{}.db", std::process::id()));
    let deck = athena_core::ids::DeckId(build(&path));
    let col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    c.bench_function("deck_map 50k cards / 150k revlog", |b| {
        b.iter(|| col.deck_map(deck).unwrap());
    });
    c.bench_function("trouble_spots 50k cards / 150k revlog", |b| {
        b.iter(|| col.trouble_spots(deck).unwrap());
    });
    c.bench_function("card_insights", |b| {
        b.iter(|| col.card_insights(CardId(FIRST_CARD + 123)).unwrap());
    });
    col.close(false).unwrap();
    let _ = std::fs::remove_file(&path);
}

criterion_group!(benches, deck_map);
criterion_main!(benches);
