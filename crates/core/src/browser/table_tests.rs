//! Browser table tests (P06.03, ANALYSIS §17): column metadata, SQL sort per column, row
//! cells and states in both modes, and the 200k-card first-page budget.

use std::time::Instant;

use super::*;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::search::SearchOrder;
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

    fn cells(&mut self, id: CardId, columns: &[BrowserColumn]) -> Vec<String> {
        let rows = self
            .col
            .browser_rows(&[id.0], BrowserMode::Cards, columns)
            .unwrap();
        rows[0].cells.iter().map(|c| c.text.clone()).collect()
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
    assert_eq!(&a[..3], ["apple", "apple", "red fruit"]);
    assert_eq!(a[3], "Default");
    let due = f.col.timing_today().unwrap();
    assert_eq!(a[4].len(), 10, "a local date: {}", a[4]);
    let _ = due;
    assert_eq!(&a[5..9], ["10d", "250%", "5", "1"]);
    assert_eq!(&a[9..], ["Basic", "Card 1", "fruit", "1"]);

    let b = f.cells(f.b, &[C::Due, C::Interval, C::Ease, C::Position]);
    assert!(b[0].starts_with("New #"), "{}", b[0]);
    assert_eq!(&b[1..3], ["(new)", "(new)"]);
    assert!(!b[3].is_empty());

    // Suspended: date in parentheses.
    let c = f.cells(f.c, &[C::Due]);
    assert!(c[0].starts_with('(') && c[0].ends_with(')'), "{}", c[0]);

    // Learning and filtered markers.
    let today = f.today;
    edit(&mut f.col, f.b, |card| {
        card.ctype = CardType::Learn;
        card.queue = CardQueue::Learn;
        card.due = i32::try_from(NOW + 60).unwrap();
    });
    assert_eq!(
        f.cells(f.b, &[C::Due, C::Interval]),
        ["(learning)", "(learning)"]
    );
    let filtered = f.col.add_deck("Filt").unwrap().output;
    edit(&mut f.col, f.a, |card| {
        card.original_deck_id = card.deck_id;
        card.original_due = today + 3;
        card.deck_id = filtered;
    });
    assert_eq!(
        f.cells(f.a, &[C::Due, C::Deck]),
        ["(filtered)", "Filt (Default)"]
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
    assert_eq!(
        rows[0].cells[1].text.chars().count(),
        MAX_CELL_CHARS + 1
    );
    assert!(rows[0].cells[1].text.ends_with('…'));
}

#[test]
fn browser_templates_are_used_for_the_question() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let nt = notetype(&mut col, "Q: {{Front}}");
    let n = add(&mut col, nt, "front", "back", &[]);
    let cid = col.card_ids_of_note(n).unwrap()[0];
    let rows = col
        .browser_rows(&[cid.0], BrowserMode::Cards, &[BrowserColumn::Question])
        .unwrap();
    assert_eq!(rows[0].cells[0].text, "Q: front");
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
    f.col
        .transact(Op::AddNote, |col| col.add_card(&mut extra))
        .unwrap();
    use BrowserColumn as C;
    let rows = f
        .col
        .browser_rows(
            &[f.notes[0].0, f.notes[1].0, f.notes[2].0],
            BrowserMode::Notes,
            &[C::SortField, C::CardCount, C::Interval, C::Reps, C::Ease],
        )
        .unwrap();
    let text = |r: usize| -> Vec<String> { rows[r].cells.iter().map(|c| c.text.clone()).collect() };
    assert_eq!(text(0), ["apple", "2", "15d", "8", "250%"]);
    assert_eq!(text(1), ["banana", "1", "(new)", "0", "(new)"]);
    assert_eq!(rows[1].state, RowState::Marked);
    assert_eq!(rows[2].state, RowState::Suspended);
    // Notes-mode search returns note ids, sorted by card count.
    let ids = f
        .col
        .browser_search("", BrowserMode::Notes, C::CardCount, true)
        .unwrap();
    assert_eq!(ids[0], f.notes[0].0);
}

/// Budget (P06.03): 200k cards, search sorted by sort field + first page of rows < 150 ms.
/// The time is asserted in release builds only (`cargo test -p athena-core --release
/// browser_first_page_budget`); debug runs check the result.
#[test]
fn browser_first_page_budget() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let nt = notetype(&mut col, "");
    // Full size in release (the budget); a tenth in debug, which only checks the result.
    let n: i64 = if cfg!(debug_assertions) { 20_000 } else { 200_000 };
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
    for (label, order) in [("none", SearchOrder::None), ("reps", SearchOrder::Column { column: BrowserColumn::Reps, reverse: false }), ("sfld", SearchOrder::Column { column: BrowserColumn::SortField, reverse: false })] {
        let t = Instant::now();
        let n = col.search_cards("", order).unwrap().len();
        eprintln!("PROBE {label}: {n} {:?}", t.elapsed());
    }
    let start = Instant::now();
    let ids = col
        .browser_search("", BrowserMode::Cards, BrowserColumn::SortField, false)
        .unwrap();
    eprintln!("search: {:?}", start.elapsed());
    let rows = col
        .browser_rows(&ids[..50], BrowserMode::Cards, &columns)
        .unwrap();
    let elapsed = start.elapsed();
    assert_eq!(ids.len(), usize::try_from(n).unwrap());
    assert_eq!(rows.len(), 50);
    assert_eq!(rows[0].cells[0].text, "word0");
    eprintln!("browser first page: {elapsed:?}");
    if !cfg!(debug_assertions) {
        assert!(elapsed.as_millis() < 150, "first page took {elapsed:?}");
    }
}
