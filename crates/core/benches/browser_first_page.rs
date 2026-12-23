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
/// The notes with `id % 100` equal to this carry the tag `sparse` (NOTES-DUE-PROBE r1).
const SPARSE_TAG_REM: i64 = 7;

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
                 VALUES (?1, ?1, ?2, 0, 0, ?5, ?3, ?4, 0, 0, '')",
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
            // NOTES-DUE-PROBE r1: one note in a hundred has the tag of the sparse `tag:` case.
            let tags = if i % 100 == SPARSE_TAG_REM {
                " sparse "
            } else {
                ""
            };
            note.execute(rusqlite::params![
                i,
                ntid.0,
                format!("{front}\x1f{back}"),
                front,
                tags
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
    settle(db, &path);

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
    // NOTES-DUE-PROBE r1: a sparse search with no index, 1 note in 100 by tag; the card term
    // (`-is:suspended`, every card) makes it one-pass. A tagged note for index_of.
    let one_tagged = [n / 200 * 100 + SPARSE_TAG_REM];
    let selective = [
        ("cid: one card", cid.as_str(), &one[..]),
        ("deck: 1 card in 1000", "deck:Small", &one_small[..]),
        (
            "tag: 1 note in 100",
            "tag:sparse -is:suspended",
            &one_tagged[..],
        ),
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
    // SEARCH-EXCLUDED-FIELDS-a: unqualified text with the Back field excluded from search (the
    // per-type positional form, budget 150 ms). `explanation` is only in Back (1 note in 1000),
    // so the search scans every note and the page is empty. Last: it changes the note type.
    let unqualified_page = |col: &mut Collection| {
        let page = col
            .browser_search_page(
                "explanation",
                BrowserMode::Cards,
                BrowserColumn::SortField,
                false,
                0,
                50,
            )
            .unwrap();
        col.browser_rows(&page.ids, BrowserMode::Cards, &columns)
            .unwrap()
    };
    let mut basic = col.get_notetype(ntid).unwrap().unwrap();
    basic.fields[1].config.exclude_from_search = true;
    col.update_notetype(basic).unwrap();
    c.bench_function(
        "browser first page: paged unqualified, Back excluded (200k) + 50 rows",
        |b| b.iter(|| unqualified_page(&mut col)),
    );
    // SEARCH-EXCLUDED-FIELDS-b: `re:` with Back excluded (`regexp_fields` over Front only).
    let regex_page = |col: &mut Collection| {
        let page = col
            .browser_search_page(
                "re:explanation",
                BrowserMode::Cards,
                BrowserColumn::SortField,
                false,
                0,
                50,
            )
            .unwrap();
        col.browser_rows(&page.ids, BrowserMode::Cards, &columns)
            .unwrap()
    };
    c.bench_function(
        "browser first page: paged re:, Back excluded (200k) + 50 rows",
        |b| b.iter(|| regex_page(&mut col)),
    );
    col.close().unwrap();
    if std::env::var_os("JADE_BENCH_KEEP").is_none() {
        let _ = std::fs::remove_file(&path);
    } else {
        eprintln!("kept {}", path.display());
    }
}

/// NOTES-DUE-PROBE: `n` cards on `n / 2` notes of two cards each (templates "Card 1" and
/// "Card 2", the same due mix as above), every card in Default. `card:Card 1` matches half the
/// cards, under the 3/5 threshold, so the probe takes the `IN` form, which then reads every
/// card of their notes (`one_pass_form_counts_matched_cards_only`). Every note has the same
/// notetype, so CARD-NAME-ORD-REWRITE writes it as `c.ord = 0` on cards alone (no notes join,
/// `GROUP BY c.nid`). `deck:Default` (every card) is the control.
fn browser_two_card_notes(c: &mut Criterion) {
    two_card_notes(c, false);
}

/// CARD-NAME-ORD-REWRITE baseline: the same collection plus one note of a second notetype in
/// use, "Swapped" ("Card 2" at ord 0, "Card 1" at ord 1). The notetypes in use no longer agree
/// on `card:Card 1`'s ord, so it keeps Anki's `(n.mid, c.ord)` pair form (notes joined,
/// `GROUP BY n.id`): the cost the rewrite saves.
fn browser_two_card_notes_pairs(c: &mut Criterion) {
    two_card_notes(c, true);
}

/// [`browser_two_card_notes`], plus the "Swapped" note when `swapped`
/// ([`browser_two_card_notes_pairs`], which times `card:Card 1` only).
fn two_card_notes(c: &mut Criterion, swapped: bool) {
    // At least 2 notes, so the index_of note below exists for a tiny `JADE_BENCH_N`.
    let n: i64 = std::env::var("JADE_BENCH_N")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_N)
        .max(4);
    // Its own file per variant, so `JADE_BENCH_KEEP` keeps both (NOTES-TOTAL-REUSE).
    let variant = if swapped {
        "two-card-pairs"
    } else {
        "two-card"
    };
    let path = std::env::temp_dir().join(format!("jade-bench-{variant}-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let templates = [("Card 1", "{{Front}}"), ("Card 2", "{{Back}}")]
        .map(|(name, q_format)| {
            let mut template = CardTemplate {
                name: name.into(),
                ..CardTemplate::default()
            };
            template.config.q_format = q_format.into();
            template.config.a_format = "{{FrontSide}}<hr id=answer>{{Back}}".into();
            template
        })
        .to_vec();
    let nt = Notetype {
        name: "Two cards".into(),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates,
        ..Notetype::default()
    };
    let swapped_ntid = Notetype {
        name: "Swapped".into(),
        templates: nt.templates.iter().rev().cloned().collect(),
        ..nt.clone()
    };
    let ntid = col.add_notetype(nt).unwrap().output;
    let swapped_ntid = col.add_notetype(swapped_ntid).unwrap().output;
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
                 VALUES (?1, ?2, 1, ?3, 0, 0, ?4, ?5, ?6, 0, 0, 0, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        // The same mix as `browser_first_page`, by card id.
        let state = |i: i64| -> [i64; 3] {
            if i % 50 == 0 {
                [1, 1, NOW + (i * 37) % 7_200]
            } else if i % 4 == 0 {
                [0, 0, i]
            } else {
                [2, 2, (i * 7919) % 400]
            }
        };
        for nid in 1..=n / 2 {
            let front = format!("word{}", (nid * 7919) % n);
            note.execute(rusqlite::params![
                nid,
                ntid.0,
                format!("{front}\x1fback"),
                front
            ])
            .unwrap();
            for ord in 0..2 {
                let cid = 2 * nid - 1 + ord;
                let [ctype, queue, due] = state(cid);
                card.execute([cid, nid, ord, ctype, queue, due]).unwrap();
            }
        }
        if swapped {
            // One note of the second notetype, its two cards new, after every other id.
            let nid = n / 2 + 1;
            note.execute(rusqlite::params![
                nid,
                swapped_ntid.0,
                "swapped\x1fback",
                "swapped"
            ])
            .unwrap();
            for ord in 0..2 {
                card.execute([2 * nid - 1 + ord, nid, ord, 0, 0, 2 * nid + ord])
                    .unwrap();
            }
        }
    }
    db.execute_batch("COMMIT").unwrap();
    // The probe's case, checked once before timing: `card:Card 1` (ord 0) matches under 3/5 of
    // the cards, but its notes hold every card. The probe counts matched cards only, so it picks
    // `IN`. The bench cannot see the SQL core builds (no public accessor);
    // `one_pass_form_counts_matched_cards_only` pins the `IN` form and
    // `card_name_writes_ords_when_uniform` the `c.ord` rewrite.
    let (all, matched): (i64, i64) = db
        .query_row("SELECT COUNT(*), SUM(ord = 0) FROM cards", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .unwrap();
    let read: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM cards WHERE nid IN (SELECT nid FROM cards WHERE ord = 0)",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(
        matched * 5 < all * 3 && read == all,
        "two-card fixture: {matched} matched, {read} read of {all}"
    );
    settle(db, &path);

    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let columns = [
        BrowserColumn::SortField,
        BrowserColumn::Question,
        BrowserColumn::Due,
        BrowserColumn::Deck,
    ];
    let one = [(n / 4).max(1)];
    let cases: &[(&str, &str)] = if swapped {
        &[(
            "card:Card 1, half the cards, 2 notetypes in use (pairs)",
            "\"card:Card 1\"",
        )]
    } else {
        &[
            ("card:Card 1, half the cards", "\"card:Card 1\""),
            ("deck: every card", "deck:Default"),
        ]
    };
    // NOTES-TOTAL-REUSE: CARD-NAME-ORD-REWRITE timed the first case (paged ASC) at twice its
    // DESC twin on the same SQL. One untimed pass over every case warms the page cache and
    // SQLite's schema first, and `JADE_BENCH_DESC_FIRST=1` swaps the directions, so an ABBA run
    // order can tell a first-case cost from the query's own.
    let dirs = if std::env::var_os("JADE_BENCH_DESC_FIRST").is_some() {
        [(" DESC", true), ("", false)]
    } else {
        [("", false), (" DESC", true)]
    };
    for &(_, search) in cases {
        for (_, reverse) in dirs {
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
                .unwrap();
        }
        col.browser_index_of(search, BrowserMode::Notes, BrowserColumn::Due, false, &one)
            .unwrap();
    }
    for &(name, search) in cases {
        for (dir, reverse) in dirs {
            c.bench_function(
                &format!("two-card notes: paged by Due{dir} (notes, {name}) + 50 rows"),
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
            &format!("two-card notes: index_of 1 id, due, notes, {name} ({n} cards)"),
            |b| {
                b.iter(|| {
                    col.browser_index_of(
                        search,
                        BrowserMode::Notes,
                        BrowserColumn::Due,
                        false,
                        &one,
                    )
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

/// BROWSER-SORT: the paged first page by each column that shows a card value, on `n` one-card
/// notes (the most rows either mode sorts) whose studied cards have a full `cards.data`, with
/// FSRS on. Stability and Due are the references. In notes mode a search that filters cards
/// (`deck:Default`, every card; `is:learn`, 1 in 50) reads all the cards of the matching notes.
fn browser_sort_columns(c: &mut Criterion) {
    let n: i64 = std::env::var("JADE_BENCH_N")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_N);
    let path = std::env::temp_dir().join(format!("jade-bench-sort-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let mut template = CardTemplate {
        name: "Card 1".into(),
        ..CardTemplate::default()
    };
    template.config.q_format = "{{Front}}".into();
    let nt = Notetype {
        name: "Sort columns".into(),
        fields: vec![NoteField {
            name: "Front".into(),
            ..NoteField::default()
        }],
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
                 VALUES (?1, ?1, ?2, 0, 0, '', ?3, ?3, 0, 0, '')",
            )
            .unwrap();
        let mut card = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, ?1, 1, 0, ?2, 0, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, 0, 0, 0, ?10)",
            )
            .unwrap();
        for i in 1..=n {
            let mix = (i * 7919) % n;
            note.execute(rusqlite::params![i, ntid.0, format!("word{mix}")])
                .unwrap();
            // The state mix of `browser_first_page`.
            let (ctype, due) = if i % 50 == 0 {
                (1, NOW + mix % 7_200)
            } else if i % 4 == 0 {
                (0, i)
            } else {
                (2, mix % 400)
            };
            let studied = i64::from(ctype != 0);
            let data = if studied == 0 {
                String::new()
            } else {
                format!(
                    r#"{{"pos":{i},"s":{}.{:04},"d":{}.{:03},"dr":0.9,"decay":0.154,"lrt":{}}}"#,
                    mix % 300,
                    i % 10_000,
                    1 + mix % 9,
                    i % 1000,
                    NOW - (mix % 500) * 86_400
                )
            };
            card.execute(rusqlite::params![
                i,
                NOW - mix,
                ctype,
                ctype,
                due,
                (mix % 300) * i64::from(ctype == 2),
                (1300 + mix % 1500) * studied,
                (mix % 40) * studied,
                (mix % 9) * studied,
                data
            ])
            .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    settle(db, &path);

    let mut col = Collection::open(&path, Arc::new(FixedClock::at_secs(NOW))).unwrap();
    let columns = [
        BrowserColumn::Due,
        BrowserColumn::Stability,
        BrowserColumn::Interval,
        BrowserColumn::Ease,
        BrowserColumn::Retrievability,
        BrowserColumn::Reps,
        BrowserColumn::Lapses,
        BrowserColumn::CardModified,
    ];
    let searches: [(BrowserMode, &[&str]); 2] = [
        (BrowserMode::Cards, &["", "is:learn"]),
        (BrowserMode::Notes, &["", "deck:Default", "is:learn"]),
    ];
    for (mode, searches) in searches {
        for search in searches {
            for column in columns {
                c.bench_function(
                    &format!("sort columns: {mode:?} by {column:?} DESC, {search:?} + 50 rows"),
                    |b| {
                        b.iter(|| {
                            let page = col
                                .browser_search_page(search, mode, column, true, 0, 50)
                                .unwrap();
                            col.browser_rows(&page.ids, mode, &columns).unwrap()
                        });
                    },
                );
            }
        }
    }
    let one = [n / 2];
    for (mode, column) in [
        (BrowserMode::Cards, BrowserColumn::Retrievability),
        (BrowserMode::Cards, BrowserColumn::Ease),
        (BrowserMode::Notes, BrowserColumn::Retrievability),
        (BrowserMode::Notes, BrowserColumn::Reps),
    ] {
        c.bench_function(
            &format!("sort columns: index_of 1 id, {mode:?} by {column:?}"),
            |b| {
                b.iter(|| col.browser_index_of("", mode, column, true, &one).unwrap());
            },
        );
    }
    col.close().unwrap();
    let _ = std::fs::remove_file(&path);
}

/// Closes the fixture writer after folding the WAL into the database file and syncing it
/// (NOTES-TOTAL-REUSE), so the first timed case does not pay for the checkpoint or the dirty
/// pages of the bulk insert.
fn settle(db: rusqlite::Connection, path: &std::path::Path) {
    // `(busy, log, checkpointed)`: not blocked, and every WAL frame copied into the file.
    let (busy, log, checkpointed): (i64, i64, i64) = db
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .unwrap();
    assert!(
        busy == 0 && log == checkpointed,
        "fixture checkpoint: busy {busy}, log {log}, checkpointed {checkpointed}"
    );
    drop(db);
    // Write access: Windows' FlushFileBuffers refuses a read-only handle.
    std::fs::OpenOptions::new()
        .write(true)
        .open(path)
        .unwrap()
        .sync_all()
        .unwrap();
}

criterion_group! {
    name = benches;
    config = Criterion::default().sample_size(10);
    targets = browser_sort_columns, browser_first_page, browser_two_card_notes, browser_two_card_notes_pairs
}
criterion_main!(benches);
