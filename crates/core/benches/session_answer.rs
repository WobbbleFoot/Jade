//! Answer-to-next budget (ARCHITECTURE §7, P15.01): answering a card on a 200k-card collection
//! (states + write + revlog + counters) < 50 ms. The queue fetch joins in once P05.04 lands.
//! Run with `cargo bench -p athena-core --bench session_answer`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use athena_core::collection::Collection;
use athena_core::ids::CardId;
use athena_core::notes::Note;
use athena_core::notetype::{CardTemplate, NoteField, Notetype};
use athena_core::scheduler::answering::CardAnswer;
use athena_core::scheduler::states::Rating;
use athena_core::time::{FixedClock, TimestampMillis};
use criterion::{BatchSize, Criterion, criterion_group, criterion_main};

const NOW: i64 = 1_710_084_600;
const CARDS: i64 = 200_000;
const FIRST_ID: i64 = 1_000_000_000;

fn session_answer(c: &mut Criterion) {
    let path = std::env::temp_dir().join(format!("athena-bench-answer-{}.db", std::process::id()));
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
        .add_note(&mut note, athena_core::ids::DeckId(1))
        .unwrap()
        .output;
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    col.close(false).unwrap();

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
    col.close(false).unwrap();
    let _ = std::fs::remove_file(&path);
}

criterion_group! {
    name = benches;
    config = Criterion::default().sample_size(50);
    targets = session_answer
}
criterion_main!(benches);
