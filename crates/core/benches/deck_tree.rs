//! Deck list counts budget (ARCHITECTURE §7, P05.05): `deck_tree_with_counts` for 500 decks and
//! 200k cards must take < 100 ms. Run with `cargo bench -p jade-core --bench deck_tree`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::PathBuf;
use std::sync::Arc;

use criterion::{Criterion, criterion_group, criterion_main};
use jade_core::collection::Collection;
use jade_core::notes::Note;
use jade_core::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype};
use jade_core::time::FixedClock;

const NOW: i64 = 1_710_084_600;
const CARDS: i64 = 200_000;

/// Builds the collection file: 50 top-level decks with 9 children each, 200k cards spread
/// over them (new, due reviews, future reviews, intraday learning).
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
    let nt = Notetype {
        name: "Bench".into(),
        fields: vec![NoteField {
            name: "F".into(),
            ..NoteField::default()
        }],
        templates: vec![CardTemplate {
            name: "C".into(),
            // A front needs a field (template checks on save, ANALYSIS §11.7).
            config: CardTemplateConfig {
                q_format: "{{F}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    let ntid = col.add_notetype(nt).unwrap().output;
    let mut note = Note {
        notetype_id: ntid,
        fields: vec!["x".into()],
        ..Note::default()
    };
    let nid = col
        .add_note(&mut note, jade_core::ids::DeckId(decks[0]))
        .unwrap()
        .output;
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    col.close().unwrap();

    let db = rusqlite::Connection::open(path).unwrap();
    db.execute_batch("BEGIN").unwrap();
    {
        let mut stmt = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, ?2, ?3, 0, 0, 0, ?4, ?4, ?5, ?6, 2500, 1, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        for i in 0..CARDS {
            let deck = decks[usize::try_from(i).unwrap() % decks.len()];
            let (queue, due, ivl) = match i % 4 {
                0 => (0, i, 0),
                1 => (2, today - (i % 30), 10),
                2 => (2, today + (i % 30), 10),
                _ => (1, NOW - 60, 0),
            };
            stmt.execute(rusqlite::params![
                1_000_000_000 + i,
                nid.0,
                deck,
                queue,
                due,
                ivl
            ])
            .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    decks
}

fn deck_tree(c: &mut Criterion) {
    let path = std::env::temp_dir().join(format!("jade-bench-deck-tree-{}.db", std::process::id()));
    build(&path);
    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    c.bench_function("deck_tree_with_counts 500 decks / 200k cards", |b| {
        b.iter(|| col.deck_tree_with_counts().unwrap());
    });
    col.close().unwrap();
    let _ = std::fs::remove_file(&path);
}

criterion_group!(benches, deck_tree);
criterion_main!(benches);
