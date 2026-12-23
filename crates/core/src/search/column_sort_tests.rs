//! BROWSER-SORT: the browser sorts a column by the value the column shows, as Anki
//! (anki-ref `rslib/src/search/mod.rs:355-433`, the `note_*_order.sql` files and
//! `rslib/src/browser_table.rs`). ANALYSIS §17.

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use super::SearchOrder;
use super::positions_tests::{add_note, notetype, pick};
use super::sqlfuncs::plain_memory_data;
use super::sqlwriter::{OnePassForm, SearchMode, build_query, force_one_pass_form};
use crate::browser::{BrowserColumn, BrowserMode, CellValue};
use crate::cards::CardData;
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::ids::DeckId;
use crate::time::{FixedClock, TimestampSecs};

/// 2024-03-10 15:30 UTC.
const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

/// The one-pass form the match count picks, then each form forced.
const FORMS: [Option<OnePassForm>; 3] = [
    None,
    Some(OnePassForm::Having),
    Some(OnePassForm::MatchingNotes),
];

/// `(type, queue, due, ivl, factor, reps, lapses, mod, odue, odid, data)` of one card.
struct CardRow {
    ctype: i64,
    queue: i64,
    due: i64,
    ivl: i64,
    factor: i64,
    reps: i64,
    lapses: i64,
    mtime: i64,
    odue: i64,
    odid: i64,
    data: String,
}

impl Default for CardRow {
    fn default() -> Self {
        Self {
            ctype: 2,
            queue: 2,
            due: 0,
            ivl: 1,
            factor: 2500,
            reps: 1,
            lapses: 0,
            mtime: NOW,
            odue: 0,
            odid: 0,
            data: String::new(),
        }
    }
}

struct Sorted {
    col: Collection,
    /// Note ids and their card ids, in creation order.
    notes: Vec<(i64, Vec<i64>)>,
}

impl Sorted {
    fn sort(&mut self, search: &str, mode: BrowserMode, col: BrowserColumn, rev: bool) -> Vec<i64> {
        self.col.browser_search(search, mode, col, rev).unwrap()
    }

    fn card(&self, note: usize) -> i64 {
        self.notes[note].1[0]
    }

    fn note(&self, note: usize) -> i64 {
        self.notes[note].0
    }
}

fn empty(fsrs: bool) -> (Collection, crate::ids::NotetypeId, [DeckId; 2]) {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    col.set_bool(BoolKey::Fsrs, fsrs).unwrap();
    let nt = notetype(&mut col, "Basic", &["Front", "Back"], &["Card 1", "Card 2"]);
    let decks = [
        col.add_deck("a").unwrap().output,
        col.add_deck("b").unwrap().output,
    ];
    (col, nt, decks)
}

/// One note per entry; its first card is in deck `a`, its second in deck `b`.
fn collection(fsrs: bool, notes: &[Vec<CardRow>]) -> Sorted {
    let (mut col, nt, decks) = empty(fsrs);
    let mut ids = Vec::new();
    for (k, cards) in notes.iter().enumerate() {
        let placed: Vec<(DeckId, u16)> = (0..cards.len())
            .map(|o| (decks[o], u16::try_from(o).unwrap()))
            .collect();
        let fields = vec![format!("n{k}"), String::new()];
        let (nid, cids) = add_note(&mut col, nt, fields, vec![], NOW, &placed);
        for (cid, c) in cids.iter().zip(cards) {
            col.storage
                .db()
                .execute(
                    "UPDATE cards SET type = ?1, queue = ?2, due = ?3, ivl = ?4, factor = ?5, \
                     reps = ?6, lapses = ?7, mod = ?8, odue = ?9, odid = ?10, data = ?11 \
                     WHERE id = ?12",
                    rusqlite::params![
                        c.ctype, c.queue, c.due, c.ivl, c.factor, c.reps, c.lapses, c.mtime,
                        c.odue, c.odid, c.data, cid
                    ],
                )
                .unwrap();
        }
        ids.push((nid, cids));
    }
    Sorted { col, notes: ids }
}

/// A memory state last reviewed `days` ago.
fn memory(s: f64, d: f64, days: i64) -> String {
    format!(
        r#"{{"s":{s},"d":{d},"decay":0.5,"lrt":{}}}"#,
        NOW - days * DAY
    )
}

/// 60 notes of one or two cards in every state, with many tied values. Like real cards, a card
/// that was never reviewed has no interval, ease or memory state.
fn mixed(fsrs: bool, seed: u64) -> Sorted {
    let mut rng = StdRng::seed_from_u64(seed);
    let notes: Vec<Vec<CardRow>> = (0..60)
        .map(|_| {
            (0..rng.random_range(1..=2))
                .map(|_| {
                    let ctype = rng.random_range(0..4_i64);
                    let queue = match ctype {
                        0 => *pick(&mut rng, &[0, -1, -2]),
                        1 | 3 => *pick(&mut rng, &[1, 3, -1, -3]),
                        _ => *pick(&mut rng, &[2, -1, -2]),
                    };
                    let reviewed = ctype != 0;
                    let known = reviewed && rng.random_bool(0.8);
                    CardRow {
                        ctype,
                        queue,
                        due: rng.random_range(0..9),
                        ivl: if ctype >= 2 {
                            rng.random_range(1..40)
                        } else {
                            0
                        },
                        factor: if reviewed {
                            *pick(&mut rng, &[1300, 1850, 2500, 2650])
                        } else {
                            0
                        },
                        reps: if reviewed { rng.random_range(1..12) } else { 0 },
                        lapses: if reviewed { rng.random_range(0..5) } else { 0 },
                        mtime: NOW - DAY * rng.random_range(0..20),
                        data: if known {
                            let s = f64::from(rng.random_range(1..400_u32)) / 4.0;
                            let d = f64::from(rng.random_range(10..=100_u32)) / 10.0;
                            memory(s, d, rng.random_range(0..200))
                        } else {
                            String::new()
                        },
                        ..CardRow::default()
                    }
                })
                .collect()
        })
        .collect();
    collection(fsrs, &notes)
}

/// Finding 29: Retrievability sorts by the retrievability shown (Anki mod.rs:381-388), not by
/// the stability. A is stable but was last seen long ago, B is fragile and was seen today, C
/// has no memory state.
#[test]
fn retrievability_sorts_by_retrievability() {
    let row = |data: String| {
        vec![CardRow {
            data,
            ..CardRow::default()
        }]
    };
    let mut s = collection(
        true,
        &[
            row(memory(100.0, 5.0, 200)),
            row(memory(5.0, 5.0, 0)),
            row(String::new()),
        ],
    );
    for mode in [BrowserMode::Cards, BrowserMode::Notes] {
        let id = |k: usize| match mode {
            BrowserMode::Cards => s.card(k),
            BrowserMode::Notes => s.note(k),
        };
        let (a, b, c) = (id(0), id(1), id(2));
        let column = BrowserColumn::Retrievability;
        assert_eq!(s.sort("", mode, column, false), [c, a, b], "{mode:?}");
        assert_eq!(s.sort("", mode, column, true), [b, a, c], "{mode:?}");
        // Stability keeps its own order.
        let column = BrowserColumn::Stability;
        assert_eq!(s.sort("", mode, column, false), [c, b, a], "{mode:?}");
    }
}

/// Finding 29: a card in a filtered deck without a stored review time derives it from its
/// original due (`odue`), not from its place in the filtered deck, as Anki mod.rs:382.
#[test]
fn retrievability_sort_reads_the_original_due() {
    // Day numbers are small here (the collection is new), so dues are relative to day 0.
    let data = r#"{"s":10,"d":5}"#.to_string();
    // A was due 20 days ago (its filtered place says otherwise); B was due 5 days ago.
    let a = CardRow {
        due: -100_000,
        odue: -20,
        odid: 1,
        data: data.clone(),
        ..CardRow::default()
    };
    let b = CardRow {
        due: -5,
        data: data.clone(),
        ..CardRow::default()
    };
    // C was due 40 days ago.
    let c = CardRow {
        due: -40,
        data,
        ..CardRow::default()
    };
    let mut s = collection(true, &[vec![a], vec![b], vec![c]]);
    let want = [s.card(2), s.card(0), s.card(1)];
    let got = s.sort("", BrowserMode::Cards, BrowserColumn::Retrievability, false);
    assert_eq!(got, want);
}

/// Finding 30: with FSRS on the Ease column shows the difficulty, so it sorts by it (Anki's
/// Difficulty column, mod.rs:380); without FSRS it sorts by the ease factor (mod.rs:368).
#[test]
fn ease_sorts_by_difficulty_with_fsrs() {
    let row = |factor: i64, d: f64| {
        vec![CardRow {
            factor,
            data: memory(10.0, d, 1),
            ..CardRow::default()
        }]
    };
    let new = vec![CardRow {
        ctype: 0,
        queue: 0,
        factor: 0,
        ..CardRow::default()
    }];
    let notes = [row(1300, 2.0), row(2500, 9.0), row(1900, 5.0), new];
    let mut s = collection(true, &notes);
    for mode in [BrowserMode::Cards, BrowserMode::Notes] {
        let id = |s: &Sorted, k: usize| match mode {
            BrowserMode::Cards => s.card(k),
            BrowserMode::Notes => s.note(k),
        };
        let ids = |s: &Sorted, ks: [usize; 4]| ks.map(|k| id(s, k));
        s.col.set_bool(BoolKey::Fsrs, true).unwrap();
        let ease = BrowserColumn::Ease;
        // No difficulty (the new card) first ascending, last descending.
        let (asc, desc) = (ids(&s, [3, 0, 2, 1]), ids(&s, [1, 2, 0, 3]));
        assert_eq!(s.sort("", mode, ease, false), asc, "{mode:?} FSRS");
        assert_eq!(s.sort("", mode, ease, true), desc, "{mode:?} FSRS");
        s.col.set_bool(BoolKey::Fsrs, false).unwrap();
        // SM-2, cards mode: `c.type = 0 asc, c.factor asc`; notes mode: a note with no studied
        // card has no `sort_order` row, so it sorts first (note_ease_order.sql).
        let asc = match mode {
            BrowserMode::Cards => ids(&s, [0, 2, 1, 3]),
            BrowserMode::Notes => ids(&s, [3, 0, 2, 1]),
        };
        assert_eq!(s.sort("", mode, ease, false), asc, "{mode:?} SM-2");
    }
}

/// Finding 31, the audit's example: X's cards have 10 and 0 reps, Y's have 2 and 2. X shows 10
/// and Y shows 4, so descending lists X first, also when the search matches one card per note.
#[test]
fn notes_mode_reps_sort_by_the_sum() {
    let reps = |n: i64| CardRow {
        reps: n,
        lapses: n,
        ..CardRow::default()
    };
    let mut s = collection(true, &[vec![reps(10), reps(0)], vec![reps(2), reps(2)]]);
    let want = [s.note(0), s.note(1)];
    for column in [BrowserColumn::Reps, BrowserColumn::Lapses] {
        for form in FORMS {
            let _forced = force_one_pass_form(form);
            for search in ["", "deck:a", "deck:b"] {
                let got = s.sort(search, BrowserMode::Notes, column, true);
                assert_eq!(got, want, "{column:?} {search:?} {form:?}");
            }
        }
    }
}

/// Anki's notes-mode order for a column, ported literally: its `note_*_order.sql` fills
/// `sort_order`, then the notes query orders by `(select pos from sort_order where nid = n.id)`
/// (`mod.rs:391-433`; reverse swaps `asc` for `desc`, `:344-352`).
fn anki_note_order(col: &Collection, prepare: &str, search: &str, reverse: bool) -> Vec<i64> {
    let db = col.storage.db();
    db.execute_batch(prepare).unwrap();
    let nodes = super::parser::parse(search).unwrap();
    let (cards_sql, args) =
        build_query(col, &nodes, SearchMode::Cards, &SearchOrder::None).unwrap();
    let dir = if reverse { "desc" } else { "asc" };
    let sql = format!(
        "select distinct n.id from cards c, notes n where c.nid = n.id and c.id in ({cards_sql}) \
         order by (select pos from sort_order where nid = n.id) {dir}"
    );
    let ids = db
        .prepare(&sql)
        .unwrap()
        .query_map(rusqlite::params_from_iter(args.iter()), |row| row.get(0))
        .unwrap()
        .collect::<Result<Vec<i64>, _>>()
        .unwrap();
    db.execute_batch("DROP TABLE sort_order").unwrap();
    ids
}

macro_rules! anki_order {
    ($file:literal) => {
        include_str!(concat!(
            "../../../../tools/parity/anki-ref/rslib/src/search/",
            $file
        ))
    };
}

/// Finding 31: notes mode gives Anki's exact order for every column whose value sums, averages
/// or takes the latest over the note's cards, whichever of them the search matched.
#[test]
fn notes_mode_card_columns_match_anki_port() {
    let columns = [
        (BrowserColumn::Reps, anki_order!("note_reps_order.sql")),
        (BrowserColumn::Lapses, anki_order!("note_lapses_order.sql")),
        (
            BrowserColumn::Interval,
            anki_order!("note_interval_order.sql"),
        ),
        (BrowserColumn::Ease, anki_order!("note_ease_order.sql")),
        (
            BrowserColumn::CardModified,
            anki_order!("card_mod_order.sql"),
        ),
        (
            BrowserColumn::CardCount,
            anki_order!("note_cards_order.sql"),
        ),
    ];
    let mut wrong = Vec::new();
    // SM-2: Anki's Ease column is the ease factor.
    let s = mixed(false, 1);
    for (column, prepare) in columns {
        for search in ["", "deck:b", "is:review", "is:new", "-is:new", "n1"] {
            for (reverse, form) in [false, true]
                .into_iter()
                .flat_map(|r| FORMS.map(|form| (r, form)))
            {
                let _forced = force_one_pass_form(form);
                let want = anki_note_order(&s.col, prepare, search, reverse);
                assert!(want.len() > 5, "{search:?} matches {}", want.len());
                let order = SearchOrder::Column { column, reverse };
                let got = s.col.search_ids(search, SearchMode::Notes, &order).unwrap();
                if got != want {
                    wrong.push(format!("{column:?} {search:?} reverse={reverse} {form:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

/// Notes mode, Deck: by the number of decks the note's cards are in, then by the deck's name, as
/// the cell shows it (Anki `deck_str`, browser_table.rs:619-632, and note_decks_order.sql). For a
/// note in several decks Anki's `decks.pos` is a bare column of the group, so any of them; Jade
/// takes the first by name. The rest is Anki's order exactly.
#[test]
fn notes_mode_deck_sorts_by_the_number_of_decks_then_the_name() {
    let card = |o: usize| CardRow {
        reps: i64::try_from(o).unwrap(),
        ..CardRow::default()
    };
    let notes: Vec<Vec<CardRow>> = (0..24)
        .map(|k| (0..=k % 3 / 2).map(card).collect())
        .collect();
    let s = collection(true, &notes);
    let db = s.col.storage.db();
    let decks: Vec<i64> = db
        .prepare("SELECT DISTINCT did FROM cards ORDER BY did")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    // Every third note has two cards in two decks; the others one card, in deck a or b.
    for (k, (nid, _)) in s.notes.iter().enumerate().filter(|(k, _)| k % 3 == 1) {
        assert_eq!(s.notes[k].1.len(), 1);
        db.execute("UPDATE cards SET did = ?1 WHERE nid = ?2", [decks[1], *nid])
            .unwrap();
    }
    let several: Vec<i64> = s
        .notes
        .iter()
        .filter(|(_, cards)| cards.len() > 1)
        .map(|(nid, _)| *nid)
        .collect();
    assert_eq!((decks.len(), several.len()), (2, 8));
    let prepare = anki_order!("note_decks_order.sql");
    for search in ["", "deck:a", "deck:b", "n1"] {
        for reverse in [false, true] {
            for form in FORMS {
                let _forced = force_one_pass_form(form);
                let want = anki_note_order(&s.col, prepare, search, reverse);
                let order = SearchOrder::Column {
                    column: BrowserColumn::Deck,
                    reverse,
                };
                let got = s.col.search_ids(search, SearchMode::Notes, &order).unwrap();
                let case = format!("{search:?} reverse={reverse} {form:?}");
                let single = |ids: &[i64]| -> Vec<i64> {
                    let one = ids.iter().filter(|id| !several.contains(id));
                    one.copied().collect()
                };
                assert_eq!(single(&got), single(&want), "{case}");
                // The notes in two decks: after the others, first when reversed.
                let places = |ids: &[i64]| -> Vec<bool> {
                    ids.iter().map(|id| several.contains(id)).collect()
                };
                assert_eq!(places(&got), places(&want), "{case}");
                assert!(places(&got).contains(&true), "{case}");
            }
        }
    }
}

/// The number a cell shows, `None` when it shows none.
fn shown(value: &CellValue) -> Option<i64> {
    match value {
        CellValue::Number(n) => Some(i64::from(*n)),
        CellValue::Interval { days } | CellValue::Stability { days } => Some(i64::from(*days)),
        CellValue::Ease { percent }
        | CellValue::Difficulty { percent }
        | CellValue::Retrievability { percent } => Some(i64::from(*percent)),
        CellValue::Date(date) => date.replace('-', "").parse().ok(),
        _ => None,
    }
}

/// Findings 29-31: on every card-value column the numbers shown are in order, in both modes and
/// directions, with and without FSRS, for a whole and a card-filtering search.
#[test]
fn shown_values_are_in_sort_order() {
    let columns = [
        BrowserColumn::Interval,
        BrowserColumn::Ease,
        BrowserColumn::Stability,
        BrowserColumn::Retrievability,
        BrowserColumn::Reps,
        BrowserColumn::Lapses,
        BrowserColumn::CardModified,
    ];
    let mut wrong = Vec::new();
    for fsrs in [false, true] {
        let mut s = mixed(fsrs, 7);
        for mode in [BrowserMode::Cards, BrowserMode::Notes] {
            for column in columns {
                for (search, reverse) in [("", false), ("", true), ("deck:b", false)] {
                    let case = format!("fsrs={fsrs} {mode:?} {column:?} {search:?} {reverse}");
                    let ids = s.sort(search, mode, column, reverse);
                    let rows = s.col.browser_rows(&ids, mode, &[column]).unwrap();
                    let mut values: Vec<i64> = rows
                        .iter()
                        .filter_map(|row| shown(&row.cells[0].value))
                        .collect();
                    if reverse {
                        values.reverse();
                    }
                    let mut distinct = values.clone();
                    distinct.sort_unstable();
                    distinct.dedup();
                    assert!(distinct.len() > 2, "{case}: {values:?}");
                    if !values.is_sorted() {
                        wrong.push(case);
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

/// The first page of each card-value column takes the query plan of the Due page, which is in
/// budget (`browser_first_page` bench): the same scans and the same single temp B-tree.
#[test]
fn card_value_columns_plan_like_due() {
    let (col, _, _) = empty(true);
    assert!(col.storage.refresh_planner_stats(true).is_ok());
    let plan = |search: &str, mode: SearchMode, column: BrowserColumn| -> Vec<String> {
        let nodes = super::parser::parse(search).unwrap();
        let order = SearchOrder::Column {
            column,
            reverse: true,
        };
        let (sql, args) = build_query(&col, &nodes, mode, &order).unwrap();
        col.storage
            .db()
            .prepare(&format!("EXPLAIN QUERY PLAN {sql} LIMIT 50"))
            .unwrap()
            .query_map(rusqlite::params_from_iter(args.iter()), |row| row.get(3))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let columns = [
        BrowserColumn::Interval,
        BrowserColumn::Ease,
        BrowserColumn::Stability,
        BrowserColumn::Retrievability,
        BrowserColumn::Reps,
        BrowserColumn::Lapses,
        BrowserColumn::CardModified,
    ];
    for form in [OnePassForm::Having, OnePassForm::MatchingNotes] {
        let _forced = force_one_pass_form(Some(form));
        for mode in [SearchMode::Cards, SearchMode::Notes] {
            for search in ["", "deck:b", "is:learn", "tag:x"] {
                let due = plan(search, mode, BrowserColumn::Due);
                let sorts = due.iter().filter(|l| l.contains("FOR ORDER BY")).count();
                assert_eq!(sorts, 1, "{mode:?} {search:?}: {due:?}");
                for column in columns {
                    let got = plan(search, mode, column);
                    assert_eq!(got, due, "{mode:?} {column:?} {search:?} {form:?}");
                }
            }
        }
    }
}

/// The sort functions read `cards.data` by the rules of `CardData::from_json`, which the cells
/// use: the same stability, difficulty and retrievability, also for odd documents.
#[test]
fn sort_functions_agree_with_card_data() {
    let (col, _, _) = empty(true);
    let docs = [
        "",
        "{}",
        "not json",
        "[1]",
        "7",
        r#"{"s":12.5,"d":5.25}"#,
        r#"{"pos":3,"s":12.3457,"d":5.123,"dr":0.9,"decay":0.154,"lrt":1709000000}"#,
        r#"{"lrt":1709000000,"d":5,"s":40,"cd":"{\"s\":1,\"d\":2}"}"#,
        r#"{"cd":{"s":9,"d":9},"x":[1,{"s":2}],"s":3,"d":4}"#,
        r#"{"s":"12","d":5}"#,
        r#"{"s":null,"d":true}"#,
        r#"{"s":1e300,"d":5}"#,
        r#"{"s":7,"d":5,"decay":"x","lrt":1.5}"#,
        r#"{"s":7,"d":5,"lrt":"1709000000"}"#,
        r#"{"s":1,"s":2,"d":5}"#,
        r#"{"s":7,"d":5} trailing"#,
        r#"{"s":7,"d":5"#,
        r#"{"\u0073":7,"d":5}"#,
    ];
    let get = |sql: &str, doc: &str| -> Option<f64> {
        col.storage
            .db()
            .query_row(sql, [doc], |row| row.get(0))
            .unwrap()
    };
    let mut states = 0;
    for doc in docs {
        let data = CardData::from_json(doc);
        let s = get("SELECT fsrs_variable(?1, 's')", doc);
        assert_eq!(s, data.fsrs_stability.map(f64::from), "{doc}");
        let d = get("SELECT fsrs_variable(?1, 'd')", doc);
        assert_eq!(d, data.fsrs_difficulty.map(f64::from), "{doc}");
        let args = format!("(?1, 20, 9, 15, {}, {NOW})", NOW + DAY);
        let r = get(&format!("SELECT fsrs_retrievability{args}"), doc);
        let slow = get(&format!("SELECT extract_fsrs_retrievability{args}"), doc);
        assert_eq!(r, slow, "{doc}");
        states += usize::from(r.is_some());
    }
    assert!(states >= 6, "{states} documents have a memory state");
    let null: Option<f64> = col
        .storage
        .db()
        .query_row("SELECT fsrs_variable(NULL, 's')", [], |row| row.get(0))
        .unwrap();
    assert_eq!(null, None);
}

/// The four values the sort functions read.
fn memory_values(data: &CardData) -> (Option<f32>, Option<f32>, Option<f32>, Option<i64>) {
    let lrt = data.last_review_time.map(|t| t.0);
    (
        data.fsrs_stability,
        data.fsrs_difficulty,
        data.fsrs_decay,
        lrt,
    )
}

/// The FSRS sort keys read `cards.data` for every card of a page, so the form Jade and Anki
/// write takes the direct reader, not the JSON parser, with the same values.
#[test]
fn stored_card_data_takes_the_direct_reader() {
    let mut rng = StdRng::seed_from_u64(11);
    for _ in 0..5_000 {
        let data = CardData {
            original_position: rng.random_bool(0.5).then(|| rng.random_range(0..300_000)),
            fsrs_stability: Some(rng.random_range(0.01..36_500.0_f32)),
            fsrs_difficulty: Some(rng.random_range(1.0..=10.0_f32)),
            fsrs_desired_retention: rng.random_bool(0.5).then_some(0.9),
            fsrs_decay: rng.random_bool(0.8).then(|| rng.random_range(0.1..0.8_f32)),
            last_review_time: rng
                .random_bool(0.8)
                .then(|| TimestampSecs(NOW - rng.random_range(0..500 * DAY))),
            // The custom data an add-on stores is JSON text inside the JSON.
            custom_data: rng
                .random_bool(0.3)
                .then(|| r#"{"v":"reschedule","x":"\\"}"#.to_string()),
        };
        let doc = data.to_json();
        let direct = plain_memory_data(&doc).map(|d| memory_values(&d));
        assert_eq!(
            direct,
            Some(memory_values(&CardData::from_json(&doc))),
            "{doc}"
        );
    }
}

/// The direct reader gives the parser's values or steps aside, for every one-byte change of a
/// stored document and for numbers outside its range.
#[test]
fn direct_reader_never_differs_from_the_parser() {
    let docs = [
        r#"{"pos":3,"s":12.3457,"d":5.123,"dr":0.9,"decay":0.154,"lrt":1709000000,"cd":"{\"a\":1}"}"#,
        r#"{"s":0.0001,"d":10}"#,
        r#"{"s":123456789012345,"d":0.12345678901234,"decay":1.23456789012345}"#,
        r#"{"s":1234567890123456,"d":0.1234567890123456789}"#,
        r#"{"s":1e2,"d":-5,"lrt":-1}"#,
        r#"{"s":3,"d":4,"s":"x"}"#,
    ];
    let mut compared = 0;
    let mut check = |doc: &str| {
        if let Some(direct) = plain_memory_data(doc) {
            compared += 1;
            let parsed = memory_values(&CardData::from_json(doc));
            assert_eq!(memory_values(&direct), parsed, "{doc}");
            // An unreadable document has no values; the reader must not take it for a valid one.
            assert!(
                serde_json::from_str::<serde_json::Value>(doc).is_ok(),
                "{doc}"
            );
        }
    };
    for doc in docs {
        check(doc);
        for at in 0..doc.len() {
            let (head, tail) = (&doc[..at], &doc[at..]);
            check(head);
            check(&format!("{head}{}", &tail[1..]));
            for c in "\"\\{}[],:. 0159-+eEsdnu\n".chars() {
                check(&format!("{head}{c}{tail}"));
                check(&format!("{head}{c}{}", &tail[1..]));
            }
        }
    }
    assert!(
        compared > 500,
        "{compared} documents took the direct reader"
    );
}
