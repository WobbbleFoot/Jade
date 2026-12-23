//! Browser table tests (P06.03, ANALYSIS §17): column metadata, SQL sort per column, row
//! cells and states in both modes, and the 200k-card first-page budget.

use std::time::Instant;

use super::*;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

struct Fixture {
    col: Collection,
    today: i32,
    a: CardId,
    b: CardId,
    c: CardId,
    notes: [NoteId; 3],
}

fn notetype(col: &mut Collection, browser_q: &str) -> NotetypeId {
    let mut template = CardTemplate {
        name: "Card 1".into(),
        ..CardTemplate::default()
    };
    template.config.q_format = "{{Front}}".into();
    template.config.a_format = "{{FrontSide}}<hr id=answer>{{Back}}".into();
    template.config.q_format_browser = browser_q.into();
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
    col.add_notetype(nt).unwrap().output
}

fn add(col: &mut Collection, nt: NotetypeId, front: &str, back: &str, tags: &[&str]) -> NoteId {
    let mut note = Note {
        notetype_id: nt,
        fields: vec![front.into(), back.into()],
        tags: tags.iter().map(|t| (*t).to_owned()).collect(),
        ..Note::default()
    };
    col.add_note(&mut note, DeckId(1)).unwrap();
    note.id
}

fn edit(col: &mut Collection, id: CardId, f: impl FnOnce(&mut Card)) {
    let mut card = col.get_card(id).unwrap().unwrap();
    f(&mut card);
    col.transact(Op::SetDueDate, |col| col.update_card(&card))
        .unwrap();
}

impl Fixture {
    fn new() -> Self {
        let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
        // The fixture defines its own "Basic"; drop the stock types (P02.06) to keep names unique.
        col.remove_all_notetypes_for_test().unwrap();
        col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
        let nt = notetype(&mut col, "");
        let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
        let notes = [
            add(&mut col, nt, "apple", "<b>red</b> fruit", &["fruit"]),
            add(&mut col, nt, "banana", "yellow", &["marked"]),
            add(&mut col, nt, "cherry", "small", &[]),
        ];
        let first = |col: &Collection, n: NoteId| col.card_ids_of_note(n).unwrap()[0];
        let (a, b, c) = (
            first(&col, notes[0]),
            first(&col, notes[1]),
            first(&col, notes[2]),
        );
        edit(&mut col, a, |card| {
            card.ctype = CardType::Review;
            card.queue = CardQueue::Review;
            card.due = today + 3;
            card.interval = 10;
            card.ease_factor = 2500;
            card.reps = 5;
            card.lapses = 1;
            card.flags = 1;
        });
        edit(&mut col, c, |card| {
            card.ctype = CardType::Review;
            card.queue = CardQueue::Suspended;
            card.due = today + 1;
            card.interval = 3;
            card.ease_factor = 2300;
            card.reps = 2;
        });
        Self {
            col,
            today,
            a,
            b,
            c,
            notes,
        }
    }

    fn sorted(&mut self, column: BrowserColumn, reverse: bool) -> Vec<CardId> {
        self.col
            .browser_search("", BrowserMode::Cards, column, reverse)
            .unwrap()
            .into_iter()
            .map(CardId)
            .collect()
    }

    fn cells(&mut self, id: CardId, columns: &[BrowserColumn]) -> Vec<CellValue> {
        let rows = self
            .col
            .browser_rows(&[id.0], BrowserMode::Cards, columns)
            .unwrap();
        rows[0].cells.iter().map(|c| c.value.clone()).collect()
    }
}

fn t(text: &str) -> CellValue {
    CellValue::Text(text.into())
}

fn text_of(value: &CellValue) -> &str {
    match value {
        CellValue::Text(text) => text,
        other => panic!("not text: {other:?}"),
    }
}

#[test]
fn column_metadata() {
    let f = Fixture::new();
    let columns = f.col.browser_columns();
    assert_eq!(columns.len(), 21);
    let info = |c: BrowserColumn| columns.iter().find(|i| i.column == c).unwrap().clone();
    assert!(!info(BrowserColumn::Question).sortable);
    assert!(info(BrowserColumn::Due).sortable);
    assert_eq!(
        info(BrowserColumn::SortField).label_key,
        "browser.column.sortField"
    );
    let count = info(BrowserColumn::CardCount);
    assert!(count.notes_mode && !count.cards_mode);
    let template = info(BrowserColumn::Template);
    assert!(template.cards_mode && !template.notes_mode);
}

#[test]
fn sorting_per_column() {
    let mut f = Fixture::new();
    let (a, b, c) = (f.a, f.b, f.c);
    use BrowserColumn as C;
    let cases = [
        (C::SortField, vec![a, b, c]),
        // New cards first, then by due day.
        (C::Due, vec![b, c, a]),
        (C::Interval, vec![b, c, a]),
        // New cards last, then by ease.
        (C::Ease, vec![c, a, b]),
        (C::Reps, vec![b, c, a]),
        (C::Lapses, vec![b, c, a]),
        (C::Flag, vec![b, c, a]),
        (C::CardCreated, vec![a, b, c]),
        (C::Deck, vec![a, b, c]),
    ];
    for (column, expected) in cases {
        assert_eq!(f.sorted(column, false), expected, "{column:?}");
        let mut reversed = expected.clone();
        reversed.reverse();
        if !matches!(column, C::Deck) {
            assert_eq!(f.sorted(column, true), reversed, "{column:?} reversed");
        }
    }
    // Unsortable columns still return every id (database order).
    assert_eq!(f.sorted(C::Question, false).len(), 3);
    // Every column sorts in both modes without error.
    for column in ALL_COLUMNS {
        for mode in [BrowserMode::Cards, BrowserMode::Notes] {
            assert_eq!(
                f.col.browser_search("", mode, column, false).unwrap().len(),
                3,
                "{column:?} {mode:?}"
            );
        }
    }
    // The search filters.
    assert_eq!(
        f.col
            .browser_search("tag:fruit", BrowserMode::Cards, C::SortField, false)
            .unwrap(),
        [a.0]
    );
}

#[test]
fn card_cells() {
    let mut f = Fixture::new();
    use BrowserColumn as C;
    let cols = [
        C::SortField,
        C::Question,
        C::Answer,
        C::Deck,
        C::Due,
        C::Interval,
        C::Ease,
        C::Reps,
        C::Lapses,
        C::Notetype,
        C::Template,
        C::Tags,
        C::Flag,
    ];
    let a = f.cells(f.a, &cols);
    assert_eq!(
        &a[..4],
        [t("apple"), t("apple"), t("red fruit"), t("Default")]
    );
    match &a[4] {
        CellValue::Due { date, hidden } => {
            assert_eq!(date.len(), 10, "a local date: {date}");
            assert!(!hidden);
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(
        &a[5..9],
        [
            CellValue::Interval { days: 10 },
            CellValue::Ease { percent: 250 },
            CellValue::Number(5),
            CellValue::Number(1)
        ]
    );
    assert_eq!(
        &a[9..],
        [
            t("Basic"),
            t("Card 1"),
            t("fruit"),
            CellValue::Flag(crate::cards::Flag::Red)
        ]
    );

    let b = f.cells(f.b, &[C::Due, C::Interval, C::Ease, C::Position, C::Flag]);
    assert!(
        matches!(b[0], CellValue::New { position, hidden: false } if position > 0),
        "{:?}",
        b[0]
    );
    assert_eq!(&b[1..3], [CellValue::NotStudied, CellValue::NotStudied]);
    assert!(matches!(b[3], CellValue::Number(_)));
    assert_eq!(b[4], CellValue::Empty);

    // Suspended: the due date is marked hidden (Anki: in parentheses).
    let c = f.cells(f.c, &[C::Due]);
    assert!(
        matches!(c[0], CellValue::Due { hidden: true, .. }),
        "{:?}",
        c[0]
    );

    // Learning and filtered markers.
    let today = f.today;
    edit(&mut f.col, f.b, |card| {
        card.ctype = CardType::Learn;
        card.queue = CardQueue::Learn;
        card.due = i32::try_from(NOW + 60).unwrap();
    });
    assert_eq!(
        f.cells(f.b, &[C::Due, C::Interval]),
        [CellValue::Learning, CellValue::Learning]
    );
    let filtered = f.col.add_deck("Filt").unwrap().output;
    edit(&mut f.col, f.a, |card| {
        card.original_deck_id = card.deck_id;
        card.original_due = today + 3;
        card.deck_id = filtered;
    });
    assert_eq!(
        f.cells(f.a, &[C::Due, C::Deck]),
        [CellValue::Filtered { hidden: false }, t("Filt (Default)")]
    );
}

#[test]
fn row_states_rtl_and_truncation() {
    let mut f = Fixture::new();
    let rows = f
        .col
        .browser_rows(&[f.a.0, f.b.0, f.c.0, 424_242], BrowserMode::Cards, &[])
        .unwrap();
    // Unknown ids are skipped.
    assert_eq!(rows.len(), 3);
    let states: Vec<RowState> = rows.iter().map(|r| r.state).collect();
    assert_eq!(
        states,
        [
            RowState::Flagged(crate::cards::Flag::Red),
            RowState::Marked,
            RowState::Suspended
        ]
    );

    let mut nt = f
        .col
        .get_notetype(f.col.get_note(f.notes[0]).unwrap().unwrap().notetype_id)
        .unwrap()
        .unwrap();
    nt.fields[0].config.rtl = true;
    f.col.update_notetype(nt).unwrap();
    let long = "x".repeat(500);
    let mut note = f.col.get_note(f.notes[2]).unwrap().unwrap();
    note.fields[1] = long;
    f.col.update_note(&mut note).unwrap();
    let rows = f
        .col
        .browser_rows(
            &[f.c.0],
            BrowserMode::Cards,
            &[BrowserColumn::SortField, BrowserColumn::Answer],
        )
        .unwrap();
    assert!(rows[0].cells[0].is_rtl);
    let answer = text_of(&rows[0].cells[1].value);
    assert_eq!(answer.chars().count(), MAX_CELL_CHARS + 1);
    assert!(answer.ends_with('…'));
}

/// The wire format is `{ kind, value }` (A-P06.03).
#[test]
fn cells_serialise_as_kind_and_value() {
    let json = |v: CellValue| {
        serde_json::to_value(BrowserCell {
            value: v,
            is_rtl: false,
        })
        .unwrap()
    };
    assert_eq!(
        json(CellValue::New {
            position: 12,
            hidden: false
        })["value"],
        serde_json::json!({"kind": "new", "value": {"position": 12, "hidden": false}})
    );
    assert_eq!(
        json(CellValue::New {
            position: 12,
            hidden: true
        })["value"],
        serde_json::json!({"kind": "new", "value": {"position": 12, "hidden": true}})
    );
    assert_eq!(
        json(CellValue::Filtered { hidden: true })["value"],
        serde_json::json!({"kind": "filtered", "value": {"hidden": true}})
    );
    assert_eq!(
        json(CellValue::Filtered { hidden: false })["value"],
        serde_json::json!({"kind": "filtered", "value": {"hidden": false}})
    );
    assert_eq!(
        json(CellValue::Interval { days: 3 })["value"],
        serde_json::json!({"kind": "interval", "value": {"days": 3}})
    );
    assert_eq!(
        json(CellValue::Text("x".into()))["value"],
        serde_json::json!({"kind": "text", "value": "x"})
    );
    assert_eq!(
        json(CellValue::Empty)["value"],
        serde_json::json!({"kind": "empty"})
    );
    assert_eq!(
        json(CellValue::Due {
            date: "2024-03-10".into(),
            hidden: true
        })["value"],
        serde_json::json!({"kind": "due", "value": {"date": "2024-03-10", "hidden": true}})
    );
}

#[test]
fn browser_templates_are_used_for_the_question() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    // The fixture defines its own "Basic"; drop the stock types (P02.06) to keep names unique.
    col.remove_all_notetypes_for_test().unwrap();
    let nt = notetype(&mut col, "Q: {{Front}}");
    let n = add(&mut col, nt, "front", "back", &[]);
    let cid = col.card_ids_of_note(n).unwrap()[0];
    let rows = col
        .browser_rows(&[cid.0], BrowserMode::Cards, &[BrowserColumn::Question])
        .unwrap();
    assert_eq!(rows[0].cells[0].value, t("Q: front"));
}

#[test]
fn notes_mode_aggregates() {
    let mut f = Fixture::new();
    // A second card on note 0 (another notetype template isn't needed: add a card row).
    let mut extra = f.col.get_card(f.a).unwrap().unwrap();
    extra.id = CardId(0);
    extra.template_idx = 1;
    extra.interval = 20;
    extra.reps = 3;
    extra.flags = 0;
    extra.due = f.today + 1;
    f.col
        .transact(Op::AddNote, |col| col.add_card(&mut extra))
        .unwrap();
    use BrowserColumn as C;
    // Due = the earliest review card (today + 1 beats card a's today + 3). The fixture is UTC,
    // NOW is 2024-03-10 15:30 and the rollover is 04:00, so day today + 1 starts on 2024-03-11.
    let due = f
        .col
        .browser_rows(&[f.notes[0].0], BrowserMode::Notes, &[C::Due])
        .unwrap();
    assert_eq!(
        due[0].cells[0].value,
        CellValue::Due {
            date: "2024-03-11".into(),
            hidden: false
        }
    );
    let rows = f
        .col
        .browser_rows(
            &[f.notes[0].0, f.notes[1].0, f.notes[2].0],
            BrowserMode::Notes,
            &[C::SortField, C::CardCount, C::Interval, C::Reps, C::Ease],
        )
        .unwrap();
    let values =
        |r: usize| -> Vec<CellValue> { rows[r].cells.iter().map(|c| c.value.clone()).collect() };
    assert_eq!(
        values(0),
        [
            t("apple"),
            CellValue::Number(2),
            CellValue::Interval { days: 15 },
            CellValue::Number(8),
            CellValue::Ease { percent: 250 }
        ]
    );
    assert_eq!(
        values(1),
        [
            t("banana"),
            CellValue::Number(1),
            CellValue::NotStudied,
            CellValue::Number(0),
            CellValue::NotStudied
        ]
    );
    assert_eq!(rows[1].state, RowState::Marked);
    assert_eq!(rows[2].state, RowState::Suspended);
    // Notes-mode search returns note ids, sorted by card count.
    let ids = f
        .col
        .browser_search("", BrowserMode::Notes, C::CardCount, true)
        .unwrap();
    assert_eq!(ids[0], f.notes[0].0);
}

/// BROWSER-SORT (finding 31): notes mode shows the average interval of the review and relearning
/// cards only (Anki `interval_str`, anki-ref `rslib/src/browser_table.rs:593-619`), the average
/// it sorts by (note_interval_order.sql). A learning card, whose interval is 0, does not pull it
/// down, and a note with studied cards but no review card shows nothing.
#[test]
fn notes_mode_interval_leaves_learning_cards_out() {
    let mut f = Fixture::new();
    let interval = |f: &mut Fixture| {
        let columns = [BrowserColumn::Interval];
        let rows = f
            .col
            .browser_rows(&[f.notes[0].0], BrowserMode::Notes, &columns)
            .unwrap();
        rows[0].cells[0].value.clone()
    };
    sibling(&mut f.col, f.a, CardType::Learn, CardQueue::Learn, NOW);
    let second = f.col.card_ids_of_note(f.notes[0]).unwrap()[1];
    edit(&mut f.col, second, |card| card.interval = 0);
    assert_eq!(interval(&mut f), CellValue::Interval { days: 10 });
    edit(&mut f.col, second, |card| {
        card.ctype = CardType::Relearn;
        card.interval = 4;
    });
    assert_eq!(interval(&mut f), CellValue::Interval { days: 7 });
    for id in [f.a, second] {
        edit(&mut f.col, id, |card| {
            card.ctype = CardType::Learn;
            card.interval = 0;
        });
    }
    assert_eq!(interval(&mut f), CellValue::Empty);
}

/// Budget (P06.03): 200k cards, search sorted by sort field + first page of rows < 150 ms.
/// The time is asserted in release builds only (`cargo test -p jade-core --release
/// browser_first_page_budget`); debug runs check the result.
#[test]
fn browser_first_page_budget() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    // The fixture defines its own "Basic"; drop the stock types (P02.06) to keep names unique.
    col.remove_all_notetypes_for_test().unwrap();
    let nt = notetype(&mut col, "");
    // Full size in release (the budget); a tenth in debug, which only checks the result.
    let n: i64 = if cfg!(debug_assertions) {
        20_000
    } else {
        200_000
    };
    {
        let db = col.storage.db();
        db.execute_batch("BEGIN").unwrap();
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
            note.execute(rusqlite::params![
                i,
                nt.0,
                format!("{front}\x1fback"),
                front
            ])
            .unwrap();
            card.execute([i]).unwrap();
        }
        db.execute_batch("COMMIT").unwrap();
    }
    let columns = [
        BrowserColumn::SortField,
        BrowserColumn::Question,
        BrowserColumn::Due,
        BrowserColumn::Deck,
    ];
    let start = Instant::now();
    let ids = col
        .browser_search("", BrowserMode::Cards, BrowserColumn::SortField, false)
        .unwrap();
    let rows = col
        .browser_rows(&ids[..50], BrowserMode::Cards, &columns)
        .unwrap();
    let elapsed = start.elapsed();
    assert_eq!(ids.len(), usize::try_from(n).unwrap());
    assert_eq!(rows.len(), 50);
    assert_eq!(rows[0].cells[0].value, t("word0"));
    eprintln!("browser first page: {elapsed:?}");
    if !cfg!(debug_assertions) {
        assert!(elapsed.as_millis() < 150, "first page took {elapsed:?}");
    }
}

// P15.01b (CCR-25): a page is exactly a slice of the full sorted search, plus the total.
#[test]
fn page_is_a_slice_of_the_full_search() {
    let mut f = Fixture::new();
    for mode in [BrowserMode::Cards, BrowserMode::Notes] {
        for reverse in [false, true] {
            let all = f
                .col
                .browser_search("", mode, BrowserColumn::SortField, reverse)
                .unwrap();
            for (offset, limit) in [(0u32, 2u32), (1, 2), (2, 5), (3, 1), (9, 4)] {
                let page = f
                    .col
                    .browser_search_page("", mode, BrowserColumn::SortField, reverse, offset, limit)
                    .unwrap();
                let from = (offset as usize).min(all.len());
                let to = (from + limit as usize).min(all.len());
                assert_eq!(
                    page.ids,
                    all[from..to],
                    "{mode:?} {reverse} {offset}+{limit}"
                );
                assert_eq!(page.total as usize, all.len());
            }
        }
    }
}

#[test]
fn page_total_counts_matches_and_hostile_text_stays_a_parameter() {
    let mut f = Fixture::new();
    let page = f
        .col
        .browser_search_page(
            "tag:fruit",
            BrowserMode::Notes,
            BrowserColumn::SortField,
            false,
            0,
            50,
        )
        .unwrap();
    assert_eq!((page.ids, page.total), (vec![f.notes[0].0], 1));
    let page = f
        .col
        .browser_search_page(
            "\"x'); DROP TABLE cards; --\"",
            BrowserMode::Cards,
            BrowserColumn::Due,
            false,
            0,
            5,
        )
        .unwrap();
    assert_eq!(page.total, 0);
    assert_eq!(f.sorted(BrowserColumn::Due, false).len(), 3);
}

// P15.01b: the sort-field page query must walk the NOCASE index (no full sort of all notes).
#[test]
fn sort_field_page_query_uses_the_nocase_index() {
    let f = Fixture::new();
    let order = SearchOrder::Column {
        column: BrowserColumn::SortField,
        reverse: false,
    };
    let (sql, _) = crate::search::sqlwriter::build_query(
        &f.col,
        &crate::search::parser::parse("").unwrap(),
        crate::search::sqlwriter::SearchMode::Cards,
        &order,
    )
    .unwrap();
    let plan: Vec<String> = f
        .col
        .storage
        .db()
        .prepare(&format!("EXPLAIN QUERY PLAN {sql} LIMIT 50"))
        .unwrap()
        .query_map([], |r| r.get(3))
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap();
    let plan = plan.join(" | ");
    assert!(plan.contains("ix_notes_sfld_nocase"), "{plan}");
    assert!(!plan.contains("FOR ORDER BY"), "full sort: {plan}");
}

// Anki sorts the sort-field column `n.sfld collate nocase asc, c.ord asc` and leaves ties between
// notes with equal sort fields to SQLite (rslib/src/search/mod.rs, `Column::SortField`). We
// keep `sfld, ord` and break remaining ties by card id, so pages never overlap.
#[test]
fn sort_field_order_follows_anki_then_card_id() {
    let mut f = Fixture::new();
    let nt = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    let a2 = add(&mut f.col, nt, "APPLE", "dup", &[]);
    let a2c = f.col.card_ids_of_note(a2).unwrap()[0];
    let ids = f.sorted(BrowserColumn::SortField, false);
    // "apple" and "APPLE" tie under NOCASE: card id decides; banana, cherry follow.
    assert_eq!(ids, vec![f.a, a2c, f.b, f.c]);
}

/// SORTFIELD-RAW-INDEX: a sort index stored raw past the last field (sync, schema11, package
/// import; only the next note-type save clamps it, ANALYSIS §11.3). Anki's browser indexes the
/// fields directly and panics (`rslib/src/browser_table.rs:470-478`); Jade shows the note's
/// `sfld` (here "") and `is_rtl` false, even when the last field is RTL (no clamp on read).
#[test]
fn browser_sort_field_cell_out_of_range_idx_is_empty() {
    let mut f = Fixture::new();
    let mut nt = f.col.get_notetype_by_name("Basic").unwrap().unwrap();
    nt.fields[1].config.rtl = true;
    nt.config.sort_field_idx = 5;
    f.col.storage.begin_trx().unwrap();
    f.col.storage.put_notetype(&nt).unwrap();
    f.col.storage.commit_trx().unwrap();
    let id = add(&mut f.col, nt.id, "date", "brown", &[]);
    let card = f.col.card_ids_of_note(id).unwrap()[0];
    let rows = f
        .col
        .browser_rows(&[card.0], BrowserMode::Cards, &[BrowserColumn::SortField])
        .unwrap();
    assert_eq!(rows[0].cells[0].value, CellValue::Empty);
    assert!(!rows[0].cells[0].is_rtl);
}

// Local dates (BROWSER-DAY-START). At local noon, now + n whole days and the start of study day
// n fall on the same local date, so these hold under both rules; the window between local
// midnight and the rollover hour and rollover-0 DST days are pinned by the BROWSER-DUE-PARITY
// tests below (anki-ref `rslib/src/browser_table.rs:110-123`).

/// 2024-06-12 12:00 local at UTC-5 (17:00 UTC). The default rollover is 04:00 local.
const LOCAL_NOON: i64 = 1_718_211_600;
/// 2024-06-12 04:00 at UTC-5 (09:00 UTC): today's study day starts here.
const TODAY_START_UTC5: i64 = 1_718_182_800;

/// A collection at `LOCAL_NOON`, UTC-5, with one review card. Returns the clock handle, the
/// card and today's day number.
fn local_review_card() -> (Collection, FixedClock, CardId, i32) {
    let clock = FixedClock::with_offset(TimestampSecs(LOCAL_NOON).as_millis(), 300);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    let nt = notetype(&mut col, "");
    let note = add(&mut col, nt, "front", "back", &[]);
    let id = col.card_ids_of_note(note).unwrap()[0];
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    edit(&mut col, id, |card| {
        card.ctype = CardType::Review;
        card.queue = CardQueue::Review;
        card.interval = 5;
    });
    (col, clock, id, today)
}

fn due_on(col: &mut Collection, id: CardId, day: i32) -> CellValue {
    edit(col, id, |card| card.due = day);
    col.browser_rows(&[id.0], BrowserMode::Cards, &[BrowserColumn::Due])
        .unwrap()[0]
        .cells[0]
        .value
        .clone()
}

fn due(date: &str) -> CellValue {
    CellValue::Due {
        date: date.into(),
        hidden: false,
    }
}

/// At local noon the Due column shows the local date of the card's study day.
#[test]
fn browser_due_date_at_local_noon() {
    let (mut col, _clock, id, today) = local_review_card();
    // The twin: the scheduler's helper puts today's start at 04:00 local.
    let timing = col.timing_today().unwrap();
    assert_eq!(
        timing.day_start(i64::from(today)),
        TimestampSecs(TODAY_START_UTC5)
    );
    assert_eq!(
        timing.day_start(i64::from(today) + 3),
        TimestampSecs(TODAY_START_UTC5 + 3 * 86_400)
    );
    assert_eq!(due_on(&mut col, id, today), due("2024-06-12"));
    assert_eq!(due_on(&mut col, id, today + 3), due("2024-06-15"));
    assert_eq!(due_on(&mut col, id, today - 2), due("2024-06-10"));
}

/// A changed UTC offset (DST, travel) moves the day start with the local clock, so a card due
/// today still shows today's local date.
#[test]
fn browser_due_date_follows_the_clock_offset() {
    let (mut col, clock, id, today) = local_review_card();
    assert_eq!(due_on(&mut col, id, today + 1), due("2024-06-13"));

    clock.set_offset_mins(240); // UTC-4: 13:00 local, rollover at 08:00 UTC.
    let timing = col.timing_today().unwrap();
    assert_eq!(timing.days_elapsed, u32::try_from(today).unwrap());
    assert_eq!(
        timing.day_start(i64::from(today)),
        TimestampSecs(TODAY_START_UTC5 - 3_600)
    );
    assert_eq!(due_on(&mut col, id, today + 1), due("2024-06-13"));
    assert_eq!(due_on(&mut col, id, today), due("2024-06-12"));
}

/// Added and modified dates are the plain local calendar date of the stamp (no rollover), in
/// the clock's current offset.
#[test]
fn browser_added_and_modified_dates_are_local() {
    // 2024-06-12 04:30 UTC = 2024-06-11 23:30 at UTC-5.
    const ADDED: i64 = 1_718_166_600;
    let clock = FixedClock::with_offset(TimestampSecs(ADDED).as_millis(), 300);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let nt = notetype(&mut col, "");
    let note = add(&mut col, nt, "front", "back", &[]);
    assert_eq!(note.0 / 1000, ADDED, "the note id is the add time in ms");
    let id = col.card_ids_of_note(note).unwrap()[0];
    // One hour later (00:30 local on 2024-06-12) the card is edited.
    clock.advance_secs(3_600);
    edit(&mut col, id, |card| card.reps = 1);

    use BrowserColumn as C;
    let cols = [C::CardCreated, C::CardModified, C::NoteModified];
    let dates = |col: &mut Collection| -> Vec<CellValue> {
        col.browser_rows(&[id.0], BrowserMode::Cards, &cols)
            .unwrap()[0]
            .cells
            .iter()
            .map(|c| c.value.clone())
            .collect()
    };
    let date = |d: &str| CellValue::Date(d.into());
    assert_eq!(
        dates(&mut col),
        [date("2024-06-11"), date("2024-06-12"), date("2024-06-11")]
    );
    // At UTC-4 the add time is 00:30 local on 2024-06-12.
    clock.set_offset_mins(240);
    assert_eq!(
        dates(&mut col),
        [date("2024-06-12"), date("2024-06-12"), date("2024-06-12")]
    );
}

// Due-cell parity with Anki (BROWSER-DUE-PARITY, R51; ANALYSIS §17). Anki's `due_time`
// (anki-ref `rslib/src/browser_table.rs:110-123`) dates a day-based due as
// `now + (due - days_elapsed) * 86400`, shown as the local date at that instant
// (`timestamp.rs:47-51`), not as the start of the card's study day.

/// A review card in `col` (SM-2, the test "Basic" notetype). Returns it and today's day number.
fn review_card(col: &mut Collection) -> (CardId, i32) {
    col.remove_all_notetypes_for_test().unwrap();
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    let nt = notetype(col, "");
    let note = add(col, nt, "front", "back", &[]);
    let id = col.card_ids_of_note(note).unwrap()[0];
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    edit(col, id, |card| {
        card.ctype = CardType::Review;
        card.queue = CardQueue::Review;
        card.interval = 5;
    });
    (id, today)
}

/// T1: between local midnight and the rollover hour, a card due today shows today's calendar
/// date (Anki: now + 0 days), not the date its study day began (yesterday 04:00).
#[test]
fn browser_due_date_before_rollover_is_the_calendar_date_of_now_plus_days() {
    // 2024-06-12 02:00 local at UTC-5 (07:00 UTC); the study day began 2024-06-11 04:00.
    const BEFORE_ROLLOVER: i64 = 1_718_175_600;
    let clock = FixedClock::with_offset(TimestampSecs(BEFORE_ROLLOVER).as_millis(), 300);
    let mut col = Collection::new_in_memory(clock).unwrap();
    let (id, today) = review_card(&mut col);
    assert_eq!(due_on(&mut col, id, today), due("2024-06-12"));
    assert_eq!(due_on(&mut col, id, today + 1), due("2024-06-13"));
}

/// A clock in a real time zone (as in `scheduler/queue/counts_tests.rs`): the offset is the
/// zone's offset at each instant, as `SystemClock` reads it.
#[derive(Debug)]
struct ZoneClock {
    now: std::sync::atomic::AtomicI64,
    tz: jiff::tz::TimeZone,
}

impl crate::time::Clock for ZoneClock {
    fn now_millis(&self) -> crate::time::TimestampMillis {
        TimestampSecs(self.now.load(std::sync::atomic::Ordering::SeqCst)).as_millis()
    }

    fn local_offset_mins_at(&self, stamp: TimestampSecs) -> i32 {
        let ts = jiff::Timestamp::from_second(stamp.0).unwrap();
        -self.tz.to_offset(ts).seconds() / 60
    }
}

fn instant(rfc3339: &str) -> i64 {
    rfc3339.parse::<jiff::Timestamp>().unwrap().as_second()
}

/// T2: rollover 0 across the New York fall-back (2024-11-03 02:00 EDT -> 01:00 EST). Today's
/// start + 2 whole days lands at 2024-11-03 23:00 EST; Anki's now + 2 days is 2024-11-04.
#[test]
fn browser_due_date_across_dst_with_rollover_zero() {
    let clock = std::sync::Arc::new(ZoneClock {
        now: std::sync::atomic::AtomicI64::new(instant("2024-10-01T12:00:00-04:00")),
        tz: jiff::tz::TimeZone::get("America/New_York").unwrap(),
    });
    let mut col = crate::collection::CollectionBuilder::in_memory()
        .clock(clock.clone())
        .fuzz(crate::scheduler::fuzz::FuzzMode::Off)
        .build()
        .unwrap();
    col.set_config(crate::config::ConfigKey::Rollover, &0u8)
        .unwrap();
    clock.now.store(
        instant("2024-11-02T12:00:00-04:00"),
        std::sync::atomic::Ordering::SeqCst,
    );
    let (id, today) = review_card(&mut col);
    assert_eq!(due_on(&mut col, id, today), due("2024-11-02"));
    assert_eq!(due_on(&mut col, id, today + 2), due("2024-11-04"));
}

/// T3: a suspended (or buried) relearning card's due is a timestamp, not a day: Anki's
/// `due_time` gives None (`is_due_in_days` is false), so the cell is empty.
#[test]
fn browser_due_of_a_suspended_relearning_card_is_empty() {
    let mut f = Fixture::new();
    use BrowserColumn as C;
    for queue in [CardQueue::Suspended, CardQueue::UserBuried] {
        edit(&mut f.col, f.c, |card| {
            card.ctype = CardType::Relearn;
            card.queue = queue;
            card.due = i32::try_from(NOW + 60).unwrap();
        });
        assert_eq!(f.cells(f.c, &[C::Due]), [CellValue::Empty], "{queue:?}");
    }
}

/// T4: notes mode takes the earliest `due_time` over the note's cards that are not filtered,
/// new or suspended/buried (Anki `note_due_str`, browser_table.rs:557-565), so intraday learning
/// counts; when no card qualifies the cell is empty.
#[test]
fn browser_notes_due_is_the_earliest_due_time_or_empty() {
    let mut f = Fixture::new();
    use BrowserColumn as C;
    let notes = f.notes;
    let note_due = |col: &mut Collection, note: NoteId| {
        col.browser_rows(&[note.0], BrowserMode::Notes, &[C::Due])
            .unwrap()[0]
            .cells[0]
            .value
            .clone()
    };
    // Note 0: card a is a review card due today + 3; a learning card due in an hour beats a
    // review card due tomorrow (the fixture is UTC, NOW is 2024-03-10 15:30).
    let mut learning = f.col.get_card(f.a).unwrap().unwrap();
    learning.id = CardId(0);
    learning.template_idx = 1;
    learning.ctype = CardType::Learn;
    learning.queue = CardQueue::Learn;
    learning.due = i32::try_from(NOW + 3_600).unwrap();
    let mut tomorrow = f.col.get_card(f.a).unwrap().unwrap();
    tomorrow.id = CardId(0);
    tomorrow.template_idx = 2;
    tomorrow.due = f.today + 1;
    f.col
        .transact(Op::AddNote, |col| {
            col.add_card(&mut learning)?;
            col.add_card(&mut tomorrow)
        })
        .unwrap();
    assert_eq!(note_due(&mut f.col, notes[0]), due("2024-03-10"));

    // Note 1: one new card plus a suspended review card; note 2: one suspended review card.
    let mut suspended = f.col.get_card(f.c).unwrap().unwrap();
    suspended.id = CardId(0);
    suspended.note_id = f.notes[1];
    f.col
        .transact(Op::AddNote, |col| col.add_card(&mut suspended))
        .unwrap();
    assert_eq!(note_due(&mut f.col, notes[1]), CellValue::Empty);
    assert_eq!(note_due(&mut f.col, notes[2]), CellValue::Empty);
}

/// An empty collection on the fixed clock with one one-template "Basic" note type.
fn due_sort_collection() -> (Collection, NotetypeId, i32) {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    let nt = notetype(&mut col, "");
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    (col, nt, today)
}

/// Sets a card's type, queue and due.
fn place(col: &mut Collection, id: CardId, ctype: CardType, queue: CardQueue, due: i64) {
    edit(col, id, |card| {
        card.ctype = ctype;
        card.queue = queue;
        card.due = i32::try_from(due).unwrap();
    });
}

/// A second card (template 1) on `note`, copied from `from` and then placed.
fn sibling(col: &mut Collection, from: CardId, ctype: CardType, queue: CardQueue, due: i64) {
    let mut card = col.get_card(from).unwrap().unwrap();
    card.id = CardId(0);
    card.template_idx = 1;
    card.ctype = ctype;
    card.queue = queue;
    card.due = i32::try_from(due).unwrap();
    col.transact(Op::AddNote, |col| col.add_card(&mut card))
        .unwrap();
}

/// ANALYSIS §17 (BROWSER-DUE-SORT-PARITY): cards mode sorts Due on one timeline, as Anki
/// (rslib/src/search/mod.rs:367): new cards by position, intraday learning by its timestamp and
/// day-based cards at `(due - today) * 86400 + now`. A learning card due in an hour sorts after
/// a review card due today, not before every review card. A card in a filtered deck sorts by
/// its raw `c.due` (Anki does not read `odue` here), so a `-100000` due sorts first.
#[test]
fn due_sort_is_one_timeline_cards() {
    let (mut col, nt, today) = due_sort_collection();
    let today = i64::from(today);
    let ids: Vec<CardId> = [
        "new",
        "learn early",
        "review today",
        "learn later",
        "tomorrow",
        "filtered",
    ]
    .iter()
    .map(|front| {
        let n = add(&mut col, nt, front, "", &[]);
        col.card_ids_of_note(n).unwrap()[0]
    })
    .collect();
    let [
        new,
        learn_early,
        review_today,
        learn_later,
        tomorrow,
        filtered,
    ] = ids[..]
    else {
        unreachable!()
    };
    place(&mut col, new, CardType::New, CardQueue::New, 5);
    place(
        &mut col,
        learn_early,
        CardType::Learn,
        CardQueue::Learn,
        NOW - 7_200,
    );
    place(
        &mut col,
        review_today,
        CardType::Review,
        CardQueue::Review,
        today,
    );
    place(
        &mut col,
        learn_later,
        CardType::Learn,
        CardQueue::Learn,
        NOW + 3_600,
    );
    place(
        &mut col,
        tomorrow,
        CardType::Review,
        CardQueue::Review,
        today + 1,
    );
    edit(&mut col, filtered, |card| {
        card.ctype = CardType::Review;
        card.queue = CardQueue::Review;
        card.due = -100_000;
        card.original_due = i32::try_from(today).unwrap();
        card.original_deck_id = DeckId(1);
    });
    let want: Vec<i64> = [
        filtered,
        new,
        learn_early,
        review_today,
        learn_later,
        tomorrow,
    ]
    .iter()
    .map(|c| c.0)
    .collect();
    let got = |col: &mut Collection, reverse| {
        col.browser_search("", BrowserMode::Cards, BrowserColumn::Due, reverse)
            .unwrap()
    };
    assert_eq!(got(&mut col, false), want);
    let mut reversed = want.clone();
    reversed.reverse();
    assert_eq!(got(&mut col, true), reversed);
    // The paged query sorts the same way.
    let page = col
        .browser_search_page("", BrowserMode::Cards, BrowserColumn::Due, false, 1, 3)
        .unwrap();
    assert_eq!(page.ids, want[1..4]);
}

/// ANALYSIS §17 (BROWSER-DUE-SORT-PARITY): notes mode sorts by the earliest one-timeline due
/// over the note's cards that are not new, not in a filtered deck and not suspended or buried
/// (Anki note_due_order.sql, rslib/src/search/mod.rs:430-433). A note with no such card sorts
/// first ascending and last descending; ties fall to the note id. Descending, the notes with no
/// due card are in ascending id order: Anki leaves their order to SQLite's sorter, and that is
/// the order a port of its query gives on the bundled SQLite (checked there only, ANALYSIS
/// §17). A note is keyed by all its cards, matched by the search or not, as Anki
/// (NOTES-DUE-SORT-EXACT; this replaced the matched-cards fallback of BROWSER-DUE-SORT-PARITY).
#[test]
fn due_sort_notes_mode_nulls_and_matched_cards() {
    let (mut col, nt, today) = due_sort_collection();
    let today = i64::from(today);
    // Note E is added first, so its id and its new card's position are the smallest.
    let notes: Vec<NoteId> = ["e", "a", "b", "c", "d"]
        .iter()
        .map(|front| add(&mut col, nt, front, "", &[]))
        .collect();
    let [e, a, b, c, d] = notes[..] else {
        unreachable!()
    };
    let first = |col: &Collection, n: NoteId| col.card_ids_of_note(n).unwrap()[0];
    // A: only a new card. B: one suspended review card due yesterday.
    let (b0, c0, d0, e0) = (
        first(&col, b),
        first(&col, c),
        first(&col, d),
        first(&col, e),
    );
    place(
        &mut col,
        b0,
        CardType::Review,
        CardQueue::Suspended,
        today - 1,
    );
    // C: a review card due tomorrow plus a learning card due in an hour.
    place(&mut col, c0, CardType::Review, CardQueue::Review, today + 1);
    sibling(&mut col, c0, CardType::Learn, CardQueue::Learn, NOW + 3_600);
    // D: a review card due today.
    place(&mut col, d0, CardType::Review, CardQueue::Review, today);
    // E: a new card plus a review sibling due in two days.
    sibling(&mut col, e0, CardType::Review, CardQueue::Review, today + 2);

    let sorted = |col: &mut Collection, search: &str, reverse| {
        col.browser_search(search, BrowserMode::Notes, BrowserColumn::Due, reverse)
            .unwrap()
    };
    let ids = |notes: &[NoteId]| notes.iter().map(|n| n.0).collect::<Vec<_>>();
    assert_eq!(sorted(&mut col, "", false), ids(&[a, b, d, c, e]));
    // NOTES-DUE-SORT-EXACT (golden change, was `e, c, d, b, a`): A and B have no key and come
    // last in ascending id order.
    assert_eq!(sorted(&mut col, "", true), ids(&[e, c, d, a, b]));
    // `is:new` matches only E's new card, yet E is keyed by its review sibling, as in Anki,
    // and sorts after A, which has no key (golden change, was `e, a` / `a, e`).
    assert_eq!(sorted(&mut col, "is:new", false), ids(&[a, e]));
    assert_eq!(sorted(&mut col, "is:new", true), ids(&[e, a]));
}

// BROWSER-DUE-HIDDEN-NEW (CCR-BROWSER-HIDDEN-1, ANALYSIS §17): Anki's `card_due_str`
// (anki-ref rslib/src/browser_table.rs:507-522) wraps the text of every kind in parentheses when
// `is_undue_queue` (queue < 0: suspended, sched-buried, user-buried), new and filtered included:
// "(New #n)" and "((filtered))". The cell carries that as `hidden`.

/// The Due cell of fixture card b (a new card) after setting its queue, with its position.
fn new_card_due_with_queue(queue: CardQueue) -> (CellValue, i32) {
    let mut f = Fixture::new();
    edit(&mut f.col, f.b, |card| card.queue = queue);
    let position = f.col.get_card(f.b).unwrap().unwrap().due;
    (f.cells(f.b, &[BrowserColumn::Due]).remove(0), position)
}

#[test]
fn browser_due_of_a_suspended_new_card_is_hidden() {
    let (cell, position) = new_card_due_with_queue(CardQueue::Suspended);
    assert_eq!(
        cell,
        CellValue::New {
            position,
            hidden: true
        }
    );
}

#[test]
fn browser_due_of_a_sched_buried_new_card_is_hidden() {
    let (cell, position) = new_card_due_with_queue(CardQueue::SchedBuried);
    assert_eq!(
        cell,
        CellValue::New {
            position,
            hidden: true
        }
    );
}

#[test]
fn browser_due_of_a_user_buried_new_card_is_hidden() {
    let (cell, position) = new_card_due_with_queue(CardQueue::UserBuried);
    assert_eq!(
        cell,
        CellValue::New {
            position,
            hidden: true
        }
    );
}

#[test]
fn browser_due_of_a_queued_new_card_is_not_hidden() {
    let (cell, position) = new_card_due_with_queue(CardQueue::New);
    assert_eq!(
        cell,
        CellValue::New {
            position,
            hidden: false
        }
    );
}

/// `is_new_type_or_queue`: a review-type card left in the new queue shows "New #n", unwrapped.
#[test]
fn browser_due_of_a_review_type_card_in_the_new_queue_is_new_and_not_hidden() {
    let mut f = Fixture::new();
    edit(&mut f.col, f.a, |card| {
        card.queue = CardQueue::New;
        card.due = 7;
    });
    assert_eq!(
        f.cells(f.a, &[BrowserColumn::Due]),
        [CellValue::New {
            position: 7,
            hidden: false
        }]
    );
}

/// Moves card `id` into a new filtered deck, then applies `change`.
fn into_filtered(f: &mut Fixture, id: CardId, change: impl FnOnce(&mut Card)) {
    let filtered = f.col.add_deck("Filt").unwrap().output;
    let today = f.today;
    edit(&mut f.col, id, |card| {
        card.original_deck_id = card.deck_id;
        card.original_due = today + 3;
        card.deck_id = filtered;
        change(card);
    });
}

#[test]
fn browser_due_of_a_suspended_filtered_card_is_hidden() {
    let mut f = Fixture::new();
    let a = f.a;
    into_filtered(&mut f, a, |card| card.queue = CardQueue::Suspended);
    assert_eq!(
        f.cells(a, &[BrowserColumn::Due]),
        [CellValue::Filtered { hidden: true }]
    );
}

#[test]
fn browser_due_of_a_user_buried_filtered_card_is_hidden() {
    let mut f = Fixture::new();
    let a = f.a;
    into_filtered(&mut f, a, |card| card.queue = CardQueue::UserBuried);
    assert_eq!(
        f.cells(a, &[BrowserColumn::Due]),
        [CellValue::Filtered { hidden: true }]
    );
}

#[test]
fn browser_due_of_a_queued_filtered_card_is_not_hidden() {
    let mut f = Fixture::new();
    let a = f.a;
    into_filtered(&mut f, a, |_| {});
    assert_eq!(
        f.cells(a, &[BrowserColumn::Due]),
        [CellValue::Filtered { hidden: false }]
    );
}

/// The filtered check comes before the new check (browser_table.rs:509-512).
#[test]
fn browser_due_of_a_suspended_new_card_in_a_filtered_deck_is_hidden_filtered() {
    let mut f = Fixture::new();
    let b = f.b;
    into_filtered(&mut f, b, |card| card.queue = CardQueue::Suspended);
    assert_eq!(
        f.cells(b, &[BrowserColumn::Due]),
        [CellValue::Filtered { hidden: true }]
    );
}

/// Owner (2026-12-05): an intraday learning card keeps Jade's Learning marker; queue 1 is never
/// undue, so nothing is hidden.
#[test]
fn browser_due_of_a_learn_queue_card_stays_learning() {
    let mut f = Fixture::new();
    edit(&mut f.col, f.b, |card| {
        card.ctype = CardType::Learn;
        card.queue = CardQueue::Learn;
        card.due = i32::try_from(NOW + 60).unwrap();
    });
    assert_eq!(f.cells(f.b, &[BrowserColumn::Due]), [CellValue::Learning]);
}

/// Notes mode (Anki `note_due_str`, browser_table.rs:557-565) skips new, filtered and undue
/// cards and never wraps: a note with only a suspended new card and a buried filtered card is
/// empty.
#[test]
fn browser_notes_due_ignores_hidden_new_and_filtered_cards() {
    let mut f = Fixture::new();
    edit(&mut f.col, f.b, |card| card.queue = CardQueue::Suspended);
    let filtered = f.col.add_deck("Filt").unwrap().output;
    let mut buried = f.col.get_card(f.b).unwrap().unwrap();
    buried.id = CardId(0);
    buried.template_idx = 1;
    buried.ctype = CardType::Review;
    buried.queue = CardQueue::UserBuried;
    buried.due = f.today + 2;
    buried.original_deck_id = buried.deck_id;
    buried.original_due = f.today + 2;
    buried.deck_id = filtered;
    f.col
        .transact(Op::AddNote, |col| col.add_card(&mut buried))
        .unwrap();
    let rows = f
        .col
        .browser_rows(&[f.notes[1].0], BrowserMode::Notes, &[BrowserColumn::Due])
        .unwrap();
    assert_eq!(rows[0].cells[0].value, CellValue::Empty);
}

/// A cell shows the file's name, not the encoded path a web view needs (Anki encodes only in
/// `prepare_card_text_for_display`, qt/aqt/main.py:640-643).
#[test]
fn question_cell_shows_media_names_as_written() {
    let mut f = Fixture::new();
    let nt = f.col.get_note(f.notes[0]).unwrap().unwrap().notetype_id;
    let note = add(&mut f.col, nt, r#"<img src="Q #1 50%.png">"#, "x", &[]);
    let card = f.col.card_ids_of_note(note).unwrap()[0];
    let rows = f
        .col
        .browser_rows(&[card.0], BrowserMode::Cards, &[BrowserColumn::Question])
        .unwrap();
    assert_eq!(rows[0].cells[0].value, t("Q #1 50%.png"));
}
