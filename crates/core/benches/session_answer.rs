//! Answer-to-next budget (ARCHITECTURE §7, P15.01): answering a card on a 200k-card collection
//! (states + write + revlog + counters) < 50 ms. The queue fetch joins in once P05.04 lands.
//! Run with `cargo bench -p jade-core --bench session_answer`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use criterion::{BatchSize, Criterion, criterion_group, criterion_main};
use jade_core::collection::Collection;
use jade_core::ids::CardId;
use jade_core::notes::Note;
use jade_core::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype};
use jade_core::scheduler::answering::CardAnswer;
use jade_core::scheduler::states::Rating;
use jade_core::time::{FixedClock, TimestampMillis};

const NOW: i64 = 1_710_084_600;
const CARDS: i64 = 200_000;
const FIRST_ID: i64 = 1_000_000_000;

fn session_answer(c: &mut Criterion) {
    let path = std::env::temp_dir().join(format!("jade-bench-answer-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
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
        .add_note(&mut note, jade_core::ids::DeckId(1))
        .unwrap()
        .output;
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    col.close().unwrap();

    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("BEGIN").unwrap();
    {
        let mut stmt = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, ?2, 1, 0, 0, 0, 2, 2, ?3, 10, 2500, 3, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        for i in 0..CARDS {
            stmt.execute(rusqlite::params![FIRST_ID + i, nid.0, today - (i % 30)])
                .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    drop(db);

    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let mut next = 0i64;
    c.bench_function("answer review card (200k cards)", |b| {
        b.iter_batched(
            || {
                next += 1;
                CardId(FIRST_ID + next)
            },
            |id| {
                let states = col.get_scheduling_states(id).unwrap();
                col.answer_card(&CardAnswer {
                    card_id: id,
                    current_state: states.current,
                    new_state: states.good,
                    rating: Rating::Good,
                    answered_at: TimestampMillis(NOW * 1000),
                    milliseconds_taken: 4000,
                    custom_data: None,
                })
                .unwrap()
            },
            BatchSize::SmallInput,
        );
    });
    col.close().unwrap();
    let _ = std::fs::remove_file(&path);
}

/// Queue fetch right after answering a learning card, with ~4k intraday learning cards due
/// (PERF-LEARN-QUEUE, audit §4.6): the fetch must not re-read the other learning cards.
fn session_learning(c: &mut Criterion) {
    const LEARNING: i64 = 4_000;
    let path = std::env::temp_dir().join(format!("jade-bench-learning-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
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
        .add_note(&mut note, jade_core::ids::DeckId(1))
        .unwrap()
        .output;
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    col.close().unwrap();

    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("BEGIN").unwrap();
    {
        let mut reviews = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, ?2, 1, 0, 0, 0, 2, 2, ?3, 10, 2500, 3, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        for i in 0..CARDS - LEARNING {
            reviews
                .execute(rusqlite::params![FIRST_ID + i, nid.0, today - (i % 30)])
                .unwrap();
        }
        // Learning cards on their first step (type 1, queue 1, left 2002), due before now.
        let mut learning = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, ?2, 1, 0, 0, 0, 1, 1, ?3, 0, 0, 1, 0, 2002, 0, 0, 0, '')",
            )
            .unwrap();
        for i in 0..LEARNING {
            learning
                .execute(rusqlite::params![
                    FIRST_ID + CARDS + i,
                    nid.0,
                    NOW - 3_000 + i
                ])
                .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    drop(db);

    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    // Build the queues once; the benchmark times the fetch that follows each answer.
    col.get_queued_cards(1, false).unwrap();
    c.bench_function(
        "fetch after answering a learning card (4k due learning)",
        |b| {
            b.iter_custom(|iters| {
                let mut total = std::time::Duration::ZERO;
                for _ in 0..iters {
                    let Some(queued) = col.get_queued_cards(1, false).unwrap().cards.pop() else {
                        break; // The 4k learning cards have all graduated.
                    };
                    col.answer_card(&CardAnswer {
                        card_id: queued.card.id,
                        current_state: queued.states.current,
                        new_state: queued.states.good,
                        rating: Rating::Good,
                        answered_at: TimestampMillis(NOW * 1000),
                        milliseconds_taken: 4000,
                        custom_data: None,
                    })
                    .unwrap();
                    let start = std::time::Instant::now();
                    std::hint::black_box(col.get_queued_cards(1, false).unwrap());
                    total += start.elapsed();
                }
                total
            });
        },
    );
    col.close().unwrap();
    let _ = std::fs::remove_file(&path);
}

criterion_group! {
    name = benches;
    config = Criterion::default().sample_size(50);
    targets = session_answer, session_learning
}
criterion_main!(benches);
