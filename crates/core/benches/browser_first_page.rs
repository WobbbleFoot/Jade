//! Browser first-page budget (ARCHITECTURE §7, P06.03/P15.01): 200k cards, search sorted by sort
//! field plus the first 50 rows < 150 ms. Run with `cargo bench -p athena-core --bench
//! browser_first_page`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use athena_core::browser::{BrowserColumn, BrowserMode};
use athena_core::collection::Collection;
use athena_core::notetype::{CardTemplate, NoteField, Notetype};
use athena_core::time::FixedClock;
use criterion::{Criterion, criterion_group, criterion_main};

const NOW: i64 = 1_710_084_600;
const DEFAULT_N: i64 = 200_000;

fn browser_first_page(c: &mut Criterion) {
    // `ATHENA_BENCH_N=50000` shrinks the collection for the 50k-card numbers.
    let n: i64 = std::env::var("ATHENA_BENCH_N")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_N);
    let path = std::env::temp_dir().join(format!("athena-bench-browser-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let mut template = CardTemplate {
        name: "Card 1".into(),
        ..CardTemplate::default()
    };
    template.config.q_format = "{{Front}}".into();
    template.config.a_format = "{{FrontSide}}<hr id=answer>{{Back}}".into();
    let nt = Notetype {
        name: "Basic".into(),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![template],
        ..Notetype::default()
    };
    let ntid = col.add_notetype(nt).unwrap().output;
    col.close(false).unwrap();

    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("BEGIN").unwrap();
    {
        let mut note = db
            .prepare(
                "INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
                 VALUES (?1, ?1, ?2, 0, 0, '', ?3, ?4, 0, 0, '')",
            )
            .unwrap();
        let mut card = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, ?1, 1, 0, 0, 0, 0, 0, ?1, 0, 0, 0, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        for i in 1..=n {
            let front = format!("word{}", (i * 7919) % n);
            // One back in a thousand carries the word the field-search bench looks for.
            let back = if i % 1000 == 0 {
                "an explanation of the word"
            } else {
                "back"
            };
            note.execute(rusqlite::params![
                i,
                ntid.0,
                format!("{front}\x1f{back}"),
                front
            ])
            .unwrap();
            card.execute([i]).unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    // `ATHENA_BENCH_NO_INDEX=1` drops the migration-0002 index: the "before" side of P15.01b.
    if std::env::var_os("ATHENA_BENCH_NO_INDEX").is_some() {
        db.execute_batch("DROP INDEX ix_notes_sfld_nocase").unwrap();
    }
    drop(db);

    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let columns = [
        BrowserColumn::SortField,
        BrowserColumn::Question,
        BrowserColumn::Due,
        BrowserColumn::Deck,
    ];
    {
        let t = std::time::Instant::now();
        let ids = col
            .browser_search("", BrowserMode::Cards, BrowserColumn::SortField, false)
            .unwrap();
        let t_search = t.elapsed();
        let t = std::time::Instant::now();
        col.browser_rows(&ids[..50], BrowserMode::Cards, &columns)
            .unwrap();
        eprintln!("split: search {t_search:?}, rows {:?}", t.elapsed());
    }
    c.bench_function(
        "browser first page: 200k cards sorted by sort field + 50 rows",
        |b| {
            b.iter(|| {
                let ids = col
                    .browser_search("", BrowserMode::Cards, BrowserColumn::SortField, false)
                    .unwrap();
                col.browser_rows(&ids[..50], BrowserMode::Cards, &columns)
                    .unwrap()
            });
        },
    );
    // P15.01b: the paged first page (CCR-25), ids + total, then the same 50 rows.
    c.bench_function("browser first page: paged (LIMIT 50) + 50 rows", |b| {
        b.iter(|| {
            let page = col
                .browser_search_page(
                    "",
                    BrowserMode::Cards,
                    BrowserColumn::SortField,
                    false,
                    0,
                    50,
                )
                .unwrap();
            col.browser_rows(&page.ids, BrowserMode::Cards, &columns)
                .unwrap()
        });
    });
    // PERF-BROWSE-PAGING-a: a single-field substring search (audit §2.8: 306 ms, budget 150 ms).
    c.bench_function("browser field search: back:*explanation* (200k)", |b| {
        b.iter(|| {
            col.browser_search(
                "back:*explanation*",
                BrowserMode::Cards,
                BrowserColumn::SortField,
                false,
            )
            .unwrap()
        });
    });
    col.close(false).unwrap();
    if std::env::var_os("ATHENA_BENCH_KEEP").is_none() {
        let _ = std::fs::remove_file(&path);
    } else {
        eprintln!("kept {}", path.display());
    }
}

criterion_group! {
    name = benches;
    config = Criterion::default().sample_size(10);
    targets = browser_first_page
}
criterion_main!(benches);
