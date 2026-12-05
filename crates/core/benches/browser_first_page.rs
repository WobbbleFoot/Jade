//! Browser first-page budget (ARCHITECTURE §7, P06.03/P15.01): 200k cards, search sorted by sort
//! field plus the first 50 rows < 150 ms. Run with `cargo bench -p jade-core --bench
//! browser_first_page`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use criterion::{Criterion, criterion_group, criterion_main};
use jade_core::browser::{BrowserColumn, BrowserMode};
use jade_core::collection::Collection;
use jade_core::ids::CardId;
use jade_core::notetype::{CardTemplate, NoteField, Notetype};
use jade_core::time::FixedClock;

const NOW: i64 = 1_710_084_600;
const DEFAULT_N: i64 = 200_000;

/// One `browser_index_of` bench case: (name, search, mode, column, reverse, ids).
type IndexCase<'a> = (
    &'a str,
    &'a str,
    BrowserMode,
    BrowserColumn,
    bool,
    &'a [i64],
);

fn browser_first_page(c: &mut Criterion) {
    // `JADE_BENCH_N=50000` shrinks the collection for the 50k-card numbers.
    let n: i64 = std::env::var("JADE_BENCH_N")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_N);
    let path = std::env::temp_dir().join(format!("jade-bench-browser-{}.db", std::process::id()));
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
    col.close().unwrap();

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
                 VALUES (?1, ?1, 1, 0, 0, 0, ?2, ?3, ?4, 0, 0, 0, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        // BROWSER-DUE-SORT-PARITY: a mix for the Due sort. One card in 50 is in the learn queue
        // (a timestamp due), one in 4 is new, the rest are review cards spread over 400 days.
        let state = |i: i64| -> [i64; 3] {
            if i % 50 == 0 {
                [1, 1, NOW + (i * 37) % 7_200]
            } else if i % 4 == 0 {
                [0, 0, i]
            } else {
                [2, 2, (i * 7919) % 400]
            }
        };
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
            let [ctype, queue, due] = state(i);
            card.execute([i, ctype, queue, due]).unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    // `JADE_BENCH_NO_INDEX=1` drops the migration-0002 index: the "before" side of P15.01b.
    if std::env::var_os("JADE_BENCH_NO_INDEX").is_some() {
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
    // BROWSER-DUE-SORT-PARITY: the paged first page sorted by Due (Anki's one-timeline key) in
    // both modes; notes mode reads a correlated MIN over each note's cards (budget 150 ms).
    for (name, mode) in [("cards", BrowserMode::Cards), ("notes", BrowserMode::Notes)] {
        c.bench_function(
            &format!("browser first page: paged by Due ({name}) + 50 rows"),
            |b| {
                b.iter(|| {
                    let page = col
                        .browser_search_page("", mode, BrowserColumn::Due, false, 0, 50)
                        .unwrap();
                    col.browser_rows(&page.ids, mode, &columns).unwrap()
                });
            },
        );
    }
    // NOTES-FIRSTPAGE-BUDGET (R52): more notes-mode paged first pages (ids + total + 50 rows).
    // A card-only search groups by `c.nid`; a note-side filter that matches every note keeps
    // `GROUP BY n.id` on the Due page; its count and Created page read notes alone with
    // `EXISTS` (R53, NOTES-FILTER-ALL-BUDGET). `mid:` rather than `note:Basic`:
    // the stock notetypes are in the collection too, so `note:Basic` names one with no notes.
    let every_note = format!("mid:{}", ntid.0);
    // NOTES-DUE-SORT-EXACT: a search that reads cards sorts notes by Due over all the cards of
    // the notes with a matching card (the one-pass form); `deck:Default` holds every card,
    // `is:learn` 1 in 50. Every card is in the Default deck (`did` 1) until the selective
    // cases at the end.
    let notes_cases = [
        ("sort field (notes)", "", BrowserColumn::SortField, false),
        ("created (notes)", "", BrowserColumn::CardCreated, false),
        (
            "Due (notes, mid: every note)",
            every_note.as_str(),
            BrowserColumn::Due,
            false,
        ),
        // NOTES-FILTER-ALL-BUDGET: a notes-only search sorted by Created reads notes alone.
        (
            "created (notes, mid: every note)",
            every_note.as_str(),
            BrowserColumn::CardCreated,
            false,
        ),
        (
            "Due (notes, deck: every card)",
            "deck:Default",
            BrowserColumn::Due,
            false,
        ),
        (
            "Due (notes, is:learn)",
            "is:learn",
            BrowserColumn::Due,
            false,
        ),
        ("Due DESC (notes, every note)", "", BrowserColumn::Due, true),
    ];
    for (name, search, column, reverse) in notes_cases {
        c.bench_function(
            &format!("browser first page: paged by {name} + 50 rows"),
            |b| {
                b.iter(|| {
                    let page = col
                        .browser_search_page(search, BrowserMode::Notes, column, reverse, 0, 50)
                        .unwrap();
                    col.browser_rows(&page.ids, BrowserMode::Notes, &columns)
                        .unwrap()
                });
            },
        );
    }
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
    // BROWSER-INDEX-OF: positions of a few ids in the sorted search (budget 150 ms for <= 8
    // ids, rank path); 1000 ids take the walk path.
    let one = [n / 2];
    let eight: Vec<i64> = (1..=8).map(|k| k * n / 9).collect();
    let thousand: Vec<i64> = (1..=1000).map(|k| k * n / 1001).collect();
    let index_cases: [IndexCase<'_>; 8] = [
        (
            "1 id, sort field ASC",
            "",
            BrowserMode::Cards,
            BrowserColumn::SortField,
            false,
            &one,
        ),
        (
            "1 id, due DESC",
            "",
            BrowserMode::Cards,
            BrowserColumn::Due,
            true,
            &one,
        ),
        (
            "8 ids, deck",
            "",
            BrowserMode::Cards,
            BrowserColumn::Deck,
            false,
            &eight,
        ),
        (
            "1 id, due, notes",
            "",
            BrowserMode::Notes,
            BrowserColumn::Due,
            false,
            &one,
        ),
        (
            "1 id, sort field, notes",
            "",
            BrowserMode::Notes,
            BrowserColumn::SortField,
            false,
            &one,
        ),
        (
            "1000 ids (walk), sort field",
            "",
            BrowserMode::Cards,
            BrowserColumn::SortField,
            false,
            &thousand,
        ),
        // NOTES-DUE-SORT-EXACT: the DESC no-due tie-break and the one-pass keyed form.
        (
            "1 id, due DESC, notes",
            "",
            BrowserMode::Notes,
            BrowserColumn::Due,
            true,
            &one,
        ),
        (
            "1 id, due, notes, deck:",
            "deck:Default",
            BrowserMode::Notes,
            BrowserColumn::Due,
            false,
            &one,
        ),
    ];
    for (name, search, mode, column, reverse, ids) in index_cases {
        c.bench_function(&format!("browser index_of: {name} (200k)"), |b| {
            b.iter(|| {
                col.browser_index_of(search, mode, column, reverse, ids)
                    .unwrap()
            });
        });
    }
    // NOTES-DUE-SORT-EXACT r1: a selective search sorted by Due in notes mode keeps its index
    // (the one-pass form reads the matching notes first). `cid:` matches one card; `deck:Small`
    // holds 1 card in 1000, moved there only now so the cases above keep every card in Default.
    let small = col.add_deck("Small").unwrap().output;
    let moved: Vec<CardId> = (1..=n).filter(|i| i % 1000 == 500).map(CardId).collect();
    col.set_deck(&moved, small).unwrap();
    let cid = format!("cid:{}", n / 2);
    let one_small = [moved[moved.len() / 2].0];
    let selective = [
        ("cid: one card", cid.as_str(), &one[..]),
        ("deck: 1 card in 1000", "deck:Small", &one_small[..]),
    ];
    for (name, search, ids) in selective {
        for (dir, reverse) in [("", false), (" DESC", true)] {
            c.bench_function(
                &format!("browser first page: paged by Due{dir} (notes, {name}) + 50 rows"),
                |b| {
                    b.iter(|| {
                        let page = col
                            .browser_search_page(
                                search,
                                BrowserMode::Notes,
                                BrowserColumn::Due,
                                reverse,
                                0,
                                50,
                            )
                            .unwrap();
                        col.browser_rows(&page.ids, BrowserMode::Notes, &columns)
                            .unwrap()
                    });
                },
            );
        }
        c.bench_function(
            &format!("browser index_of: 1 id, due, notes, {name} (200k)"),
            |b| {
                b.iter(|| {
                    col.browser_index_of(search, BrowserMode::Notes, BrowserColumn::Due, false, ids)
                        .unwrap()
                });
            },
        );
    }
    col.close().unwrap();
    if std::env::var_os("JADE_BENCH_KEEP").is_none() {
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
