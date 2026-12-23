//! `search_positions` / `browser_index_of` (BROWSER-INDEX-OF): every answer must agree with the
//! position in the full sorted search (`browser_search`), on both the rank and the walk path.

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use super::positions::{PositionPath, RANK_MAX_IDS};
use super::sqlwriter::{OnePassForm, SearchMode, force_one_pass_form};
use crate::browser::{BrowserColumn, BrowserMode};
use crate::cards::Card;
use crate::collection::Collection;
use crate::error::AppErrorKind;
use crate::ids::{DeckId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::time::{FixedClock, TimestampSecs};

/// 2024-03-10 15:30 UTC.
const NOW: i64 = 1_710_084_600;
/// Sort-field values: case and accent ties, numbers that `notes.sfld` (integer affinity) stores
/// as INTEGER / REAL next to TEXT, an empty field and a space.
const SFLD: [&str; 10] = ["", "a", "A", "10", "9", "007", "1.5", "é", "É", "z z"];
const TAGS: [&str; 4] = ["t1", "t2", "T1", "x"];
/// `cards.data`: no memory state, stability (REAL, INTEGER, TEXT), original position, bad JSON,
/// whole memory states (BROWSER-SORT: Retrievability, and Ease as difficulty).
const DATA: [&str; 10] = [
    "",
    "{}",
    r#"{"s":1.5}"#,
    r#"{"s":2,"pos":3}"#,
    r#"{"pos":1}"#,
    "not json",
    r#"{"s":"txt"}"#,
    r#"{"s":1.5,"d":5.25,"lrt":1710000000}"#,
    r#"{"s":30,"d":9,"decay":0.2,"lrt":1700000000}"#,
    r#"{"s":4.75,"d":5.25}"#,
];
/// `-is:new` filters cards, so notes mode sorted by Due takes the one-pass keyed form
/// (NOTES-DUE-SORT-EXACT).
const SEARCHES: [&str; 6] = ["", "tag:t1", "deck:b", "a", "nomatchword", "-is:new"];
const MISSING: [i64; 5] = [0, -1, 999, i64::MAX, i64::MIN];

const EVERY_COLUMN: [BrowserColumn; 21] = [
    BrowserColumn::SortField,
    BrowserColumn::Question,
    BrowserColumn::Answer,
    BrowserColumn::Deck,
    BrowserColumn::Due,
    BrowserColumn::Interval,
    BrowserColumn::Ease,
    BrowserColumn::Stability,
    BrowserColumn::Retrievability,
    BrowserColumn::Reps,
    BrowserColumn::Lapses,
    BrowserColumn::CardCreated,
    BrowserColumn::CardModified,
    BrowserColumn::NoteModified,
    BrowserColumn::Notetype,
    BrowserColumn::Template,
    BrowserColumn::Tags,
    BrowserColumn::Position,
    BrowserColumn::Flag,
    BrowserColumn::OriginalPosition,
    BrowserColumn::CardCount,
];

struct World {
    col: Collection,
    cards: Vec<i64>,
    notes: Vec<i64>,
}

pub(super) fn notetype(
    col: &mut Collection,
    name: &str,
    fields: &[&str],
    templates: &[&str],
) -> NotetypeId {
    let mut nt = Notetype {
        name: name.into(),
        fields: fields
            .iter()
            .map(|n| NoteField {
                name: (*n).into(),
                ..NoteField::default()
            })
            .collect(),
        templates: templates
            .iter()
            .map(|n| CardTemplate {
                name: (*n).into(),
                ..CardTemplate::default()
            })
            .collect(),
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

pub(super) fn add_note(
    col: &mut Collection,
    ntid: NotetypeId,
    fields: Vec<String>,
    tags: Vec<String>,
    mtime: i64,
    cards: &[(DeckId, u16)],
) -> (i64, Vec<i64>) {
    let mut note = Note {
        mtime: TimestampSecs(mtime),
        notetype_id: ntid,
        fields,
        tags,
        ..Note::default()
    };
    let mut ids = Vec::new();
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        for &(deck_id, ord) in cards {
            let mut card = Card {
                note_id: note.id,
                deck_id,
                template_idx: ord,
                ..Card::default()
            };
            col.add_card(&mut card)?;
            ids.push(card.id.0);
        }
        Ok(())
    })
    .unwrap();
    (note.id.0, ids)
}

pub(super) fn pick<'a, T>(rng: &mut StdRng, items: &'a [T]) -> &'a T {
    &items[rng.random_range(0..items.len())]
}

/// A small random collection with many sort-key ties and mixed storage classes.
fn world(seed: u64) -> World {
    let mut rng = StdRng::seed_from_u64(seed);
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let two = notetype(&mut col, "Basic", &["Front", "Back"], &["Card 1", "Card 2"]);
    let one = notetype(&mut col, "vocab", &["Word"], &["Recognition"]);
    let decks = [
        col.add_deck("b").unwrap().output,
        col.add_deck("B").unwrap().output,
    ];
    let (mut cards, mut notes) = (Vec::new(), Vec::new());
    for _ in 0..30 {
        let front = (*pick(&mut rng, &SFLD)).to_string();
        let tags: Vec<String> = TAGS
            .iter()
            .filter(|_| rng.random_bool(0.3))
            .map(|t| (*t).to_string())
            .collect();
        let mtime = NOW - rng.random_range(0..3);
        let (ntid, fields, ords) = if rng.random_bool(0.5) {
            let ords: &[u16] = match rng.random_range(0..3) {
                0 => &[0],
                1 => &[1],
                _ => &[0, 1],
            };
            (two, vec![front, "x".to_string()], ords)
        } else {
            (one, vec![front], &[0][..])
        };
        let placed: Vec<(DeckId, u16)> =
            ords.iter().map(|&o| (*pick(&mut rng, &decks), o)).collect();
        let (nid, cids) = add_note(&mut col, ntid, fields, tags, mtime, &placed);
        notes.push(nid);
        cards.extend(cids);
    }
    for &cid in &cards {
        col.storage
            .db()
            .execute(
                "UPDATE cards SET type = ?1, queue = ?2, due = ?3, ivl = ?4, factor = ?5, \
                 reps = ?6, lapses = ?7, flags = ?8, mod = ?9, data = ?10 WHERE id = ?11",
                rusqlite::params![
                    rng.random_range(0..4),
                    rng.random_range(-3..5),
                    rng.random_range(-2..5),
                    rng.random_range(0..4),
                    *pick(&mut rng, &[0, 1300, 2500]),
                    rng.random_range(0..3),
                    rng.random_range(0..2),
                    rng.random_range(0..10),
                    rng.random_range(0..3),
                    *pick(&mut rng, &DATA),
                    cid
                ],
            )
            .unwrap();
    }
    World { col, cards, notes }
}

/// The answer read off the full sorted search.
fn expected(full: &[i64], targets: &[i64]) -> Vec<Option<u32>> {
    targets
        .iter()
        .map(|id| {
            full.iter()
                .position(|x| x == id)
                .map(|p| u32::try_from(p).unwrap())
        })
        .collect()
}

/// 1-12 targets mixing matches, non-matches, missing ids and duplicates.
fn targets(rng: &mut StdRng, full: &[i64], all: &[i64]) -> Vec<i64> {
    let n = rng.random_range(1..=12);
    let mut out: Vec<i64> = Vec::new();
    for _ in 0..n {
        let id = match rng.random_range(0..4) {
            0 if !full.is_empty() => *pick(rng, full),
            2 => *pick(rng, &MISSING),
            3 if !out.is_empty() => *pick(rng, &out),
            _ => *pick(rng, all),
        };
        out.push(id);
    }
    out
}

/// The positions of random targets in the full sorted search, on both paths, for the random
/// collection of `seed`: every mode, column, direction and search.
/// [`index_of_agrees_with_full_search`] has one test per seed, so nextest runs them side by side
/// (SLOW-TESTS).
fn check_index_of(seed: u64) {
    let (mut compared, mut found) = (0, 0);
    let mut w = world(seed);
    let mut rng = StdRng::seed_from_u64(seed ^ 0x00B1_D30F);
    for mode in [BrowserMode::Cards, BrowserMode::Notes] {
        let all = match mode {
            BrowserMode::Cards => w.cards.clone(),
            BrowserMode::Notes => w.notes.clone(),
        };
        for column in EVERY_COLUMN {
            for reverse in [false, true] {
                for search in SEARCHES {
                    let full = w.col.browser_search(search, mode, column, reverse).unwrap();
                    let ids = targets(&mut rng, &full, &all);
                    let want = expected(&full, &ids);
                    for strategy in [PositionPath::Rank, PositionPath::Walk] {
                        let ctx = format!(
                            "seed {seed} {mode:?} {column:?} reverse {reverse} \
                             search {search:?} {strategy:?} ids {ids:?}"
                        );
                        let (got, total) = w
                            .col
                            .search_positions(
                                search,
                                SearchMode::from(mode),
                                column,
                                reverse,
                                &ids,
                                Some(strategy),
                            )
                            .unwrap_or_else(|e| panic!("{ctx}: {e:?}"));
                        assert_eq!(got, want, "{ctx}");
                        assert_eq!(total as usize, full.len(), "{ctx}");
                        compared += 1;
                        found += usize::from(want.iter().any(Option::is_some));
                    }
                }
            }
        }
    }
    eprintln!("seed {seed}: compared={compared} found={found}");
    assert_eq!(compared, 2 * EVERY_COLUMN.len() * 2 * SEARCHES.len() * 2);
    // Not vacuous: most comparisons find a target (738 to 764 of 1008).
    assert!(found >= 700, "{found}");
}

/// [`check_index_of`] for the seeds 0 to 5.
mod index_of_agrees_with_full_search {
    use super::check_index_of;

    #[test]
    fn seed_0() {
        check_index_of(0);
    }

    #[test]
    fn seed_1() {
        check_index_of(1);
    }

    #[test]
    fn seed_2() {
        check_index_of(2);
    }

    #[test]
    fn seed_3() {
        check_index_of(3);
    }

    #[test]
    fn seed_4() {
        check_index_of(4);
    }

    #[test]
    fn seed_5() {
        check_index_of(5);
    }
}

#[test]
fn index_of_public_switches_path_above_cap() {
    assert_eq!(
        PositionPath::resolve(None, 1),
        PositionPath::Rank,
        "one id ranks"
    );
    assert_eq!(
        PositionPath::resolve(None, RANK_MAX_IDS),
        PositionPath::Rank
    );
    assert_eq!(
        PositionPath::resolve(None, RANK_MAX_IDS + 1),
        PositionPath::Walk
    );
    // A forced strategy is kept whatever the count.
    assert_eq!(
        PositionPath::resolve(Some(PositionPath::Rank), RANK_MAX_IDS + 1),
        PositionPath::Rank
    );
    assert_eq!(
        PositionPath::resolve(Some(PositionPath::Walk), 1),
        PositionPath::Walk
    );

    // The public API answers correctly just below and above the cap (duplicates count once).
    let mut w = world(42);
    let column = BrowserColumn::SortField;
    let full = w
        .col
        .browser_search("", BrowserMode::Cards, column, true)
        .unwrap();
    for n in [RANK_MAX_IDS, RANK_MAX_IDS + 1] {
        let mut ids: Vec<i64> = full.iter().rev().take(n).copied().collect();
        ids.push(ids[0]);
        let got = w
            .col
            .browser_index_of("", BrowserMode::Cards, column, true, &ids)
            .unwrap();
        assert_eq!(got.positions, expected(&full, &ids), "{n} ids");
        assert_eq!(got.total as usize, full.len());
    }
}

#[test]
fn index_of_empty_ids() {
    let mut w = world(7);
    for mode in [BrowserMode::Cards, BrowserMode::Notes] {
        let full = w
            .col
            .browser_search("tag:t1", mode, BrowserColumn::Due, false)
            .unwrap();
        let got = w
            .col
            .browser_index_of("tag:t1", mode, BrowserColumn::Due, false, &[])
            .unwrap();
        assert!(got.positions.is_empty());
        assert_eq!(got.total as usize, full.len(), "{mode:?}");
    }
}

#[test]
fn index_of_hostile_text_stays_a_parameter() {
    let mut w = world(3);
    let hostile = [
        "x'); DROP TABLE notes; --",
        "' OR 1=1 --",
        "?1 ?2 :a @b $c",
        "\"quoted\" `tick`",
    ];
    let vocab = w
        .col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .find(|n| n.name == "vocab")
        .unwrap()
        .id;
    let deck = w.col.add_deck("Hostile").unwrap().output;
    let mut planted = Vec::new();
    for text in hostile {
        let (_, cids) = add_note(
            &mut w.col,
            vocab,
            vec![text.to_string()],
            vec![],
            NOW,
            &[(deck, 0)],
        );
        planted.extend(cids);
    }
    let before = w
        .col
        .browser_search("", BrowserMode::Cards, BrowserColumn::SortField, false)
        .unwrap();
    // Hostile sort keys (bound back as parameters) on both paths.
    for strategy in [PositionPath::Rank, PositionPath::Walk] {
        for reverse in [false, true] {
            let full = w
                .col
                .browser_search("", BrowserMode::Cards, BrowserColumn::SortField, reverse)
                .unwrap();
            let (got, total) = w
                .col
                .search_positions(
                    "",
                    SearchMode::Cards,
                    BrowserColumn::SortField,
                    reverse,
                    &planted,
                    Some(strategy),
                )
                .unwrap();
            assert_eq!(got, expected(&full, &planted), "{strategy:?} {reverse}");
            assert_eq!(total as usize, full.len());
        }
    }
    // Hostile search text matches nothing and runs nothing.
    for search in [r#""x' OR 1=1 --""#, r#""'); DROP TABLE cards; --""#] {
        let got = w
            .col
            .browser_index_of(
                search,
                BrowserMode::Cards,
                BrowserColumn::Deck,
                false,
                &planted,
            )
            .unwrap();
        assert_eq!(got.total, 0, "{search}");
        assert!(got.positions.iter().all(Option::is_none), "{search}");
    }
    let after = w
        .col
        .browser_search("", BrowserMode::Cards, BrowserColumn::SortField, false)
        .unwrap();
    assert_eq!(before, after, "the tables survived");
}

#[test]
fn index_of_bad_search_is_search_error() {
    let mut w = world(1);
    let some = [w.cards[0]];
    for ids in [&some[..], &[]] {
        let err = w
            .col
            .browser_index_of(
                "(unclosed",
                BrowserMode::Cards,
                BrowserColumn::SortField,
                false,
                ids,
            )
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::SearchError);
        for strategy in [PositionPath::Rank, PositionPath::Walk] {
            let err = w
                .col
                .search_positions(
                    "(unclosed",
                    SearchMode::Notes,
                    BrowserColumn::Deck,
                    true,
                    ids,
                    Some(strategy),
                )
                .unwrap_err();
            assert_eq!(err.kind, AppErrorKind::SearchError);
        }
    }
}

/// ANALYSIS §17 (BROWSER-DUE-SORT-PARITY): the one-timeline Due sort, and `index_of` agrees
/// with it on both paths, in both modes and directions. Cards mode puts a learning card due in
/// an hour between today's and tomorrow's review cards; notes mode keys a note by its earliest
/// due card (a note with only new or suspended cards has no key: first ascending, and last
/// descending in ascending id order, NOTES-DUE-SORT-EXACT).
#[test]
fn index_of_due_one_timeline() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let nt = notetype(&mut col, "Basic", &["Front", "Back"], &["Card 1", "Card 2"]);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    // Per note: (type, queue, due) of each card, odid 0. Note 0: new; 1: suspended review due
    // yesterday; 2: review tomorrow + learning in an hour; 3: review today; 4: learning 2 h ago.
    let layout: [&[(i64, i64, i64)]; 5] = [
        &[(0, 0, 3)],
        &[(2, -1, today - 1)],
        &[(2, 2, today + 1), (1, 1, NOW + 3_600)],
        &[(2, 2, today)],
        &[(1, 1, NOW - 7_200)],
    ];
    let (mut notes, mut cards) = (Vec::new(), Vec::new());
    for (k, placed) in layout.iter().enumerate() {
        let ords: Vec<(DeckId, u16)> = (0..placed.len())
            .map(|o| (DeckId(1), u16::try_from(o).unwrap()))
            .collect();
        let (nid, cids) = add_note(
            &mut col,
            nt,
            vec![format!("n{k}"), String::new()],
            vec![],
            NOW,
            &ords,
        );
        for (cid, &(ctype, queue, due)) in cids.iter().zip(placed.iter()) {
            col.storage
                .db()
                .execute(
                    "UPDATE cards SET type = ?1, queue = ?2, due = ?3 WHERE id = ?4",
                    [ctype, queue, due, *cid],
                )
                .unwrap();
        }
        notes.push(nid);
        cards.push(cids);
    }
    let card_order = [
        cards[0][0], // new
        cards[1][0], // suspended review, yesterday (cards mode ignores the queue)
        cards[4][0], // learning, 2 h ago
        cards[3][0], // review today
        cards[2][1], // learning, in an hour
        cards[2][0], // review tomorrow
    ];
    let note_order = [notes[0], notes[1], notes[4], notes[3], notes[2]];
    for (mode, want) in [
        (BrowserMode::Cards, card_order.to_vec()),
        (BrowserMode::Notes, note_order.to_vec()),
    ] {
        for reverse in [false, true] {
            let full = col
                .browser_search("", mode, BrowserColumn::Due, reverse)
                .unwrap();
            let mut want = want.clone();
            if reverse {
                want.reverse();
                // NOTES-DUE-SORT-EXACT: the notes with no due card (0 and 1) come last in
                // ascending id order, not reversed, as a port of Anki's query orders them on
                // the bundled SQLite (golden change, was `notes[1], notes[0]`; ANALYSIS §17).
                if mode == BrowserMode::Notes {
                    want = vec![notes[2], notes[3], notes[4], notes[0], notes[1]];
                }
            }
            assert_eq!(full, want, "{mode:?} reverse {reverse}");
            for strategy in [PositionPath::Rank, PositionPath::Walk] {
                let (got, total) = col
                    .search_positions(
                        "",
                        SearchMode::from(mode),
                        BrowserColumn::Due,
                        reverse,
                        &want,
                        Some(strategy),
                    )
                    .unwrap();
                let ctx = format!("{mode:?} reverse {reverse} {strategy:?}");
                assert_eq!(got, expected(&full, &want), "{ctx}");
                assert_eq!(total as usize, full.len(), "{ctx}");
            }
        }
    }
}

/// Cards in decks and notes of note types that no longer exist all share the last name rank
/// (the `ELSE` of the rank CASE), so ties fall to the id. Every row is a target, on both paths,
/// in every mode and direction (BROWSER-INDEX-OF r1: the rank comparison as id sets).
#[test]
fn index_of_dangling_deck_and_notetype_ids() {
    let mut w = world(11);
    let db = w.col.storage.db();
    for (k, cid) in w.cards.iter().enumerate().filter(|(k, _)| k % 3 == 0) {
        let did = if k % 2 == 0 { 777_i64 } else { 778 };
        db.execute("UPDATE cards SET did = ?1 WHERE id = ?2", [did, *cid])
            .unwrap();
    }
    for (k, nid) in w.notes.iter().enumerate().filter(|(k, _)| k % 4 == 0) {
        let mid = if k % 8 == 0 { 555_i64 } else { 556 };
        db.execute("UPDATE notes SET mid = ?1 WHERE id = ?2", [mid, *nid])
            .unwrap();
    }
    for mode in [BrowserMode::Cards, BrowserMode::Notes] {
        let all = match mode {
            BrowserMode::Cards => w.cards.clone(),
            BrowserMode::Notes => w.notes.clone(),
        };
        for column in [BrowserColumn::Deck, BrowserColumn::Notetype] {
            for reverse in [false, true] {
                let full = w.col.browser_search("", mode, column, reverse).unwrap();
                for chunk in all.chunks(5) {
                    let want = expected(&full, chunk);
                    for strategy in [PositionPath::Rank, PositionPath::Walk] {
                        let (got, total) = w
                            .col
                            .search_positions(
                                "",
                                SearchMode::from(mode),
                                column,
                                reverse,
                                chunk,
                                Some(strategy),
                            )
                            .unwrap();
                        let ctx = format!("{mode:?} {column:?} {reverse} {strategy:?}");
                        assert_eq!(got, want, "{ctx}");
                        assert_eq!(total as usize, full.len(), "{ctx}");
                    }
                }
            }
        }
    }
}

/// NOTES-DUE-SORT-EXACT: notes mode by Due, as Anki. A note's key is its earliest due card,
/// whether the search matched that card or not (note 1 under `deck:b`); descending lists the
/// notes with no due card (new, suspended, in a filtered deck) last in ascending id order; tied
/// keys follow the id in the sort direction. `index_of` agrees on both paths.
#[test]
fn index_of_notes_due_desc_no_due_block() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let nt = notetype(&mut col, "Basic", &["Front", "Back"], &["Card 1", "Card 2"]);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let b = col.add_deck("b").unwrap().output;
    let c = col.add_deck("c").unwrap().output;
    let f = col.add_deck("f").unwrap().output;
    let none = DeckId(0);
    // (deck, type, queue, due, odid) of one card; each layout row is one note's cards.
    type Placed = (DeckId, i64, i64, i64, DeckId);
    let layout: [&[Placed]; 9] = [
        // 0: new in b (no key).
        &[(b, 0, 0, 1, none)],
        // 1: new in b, review yesterday in c (key: yesterday, also under `deck:b`).
        &[(b, 0, 0, 2, none), (c, 2, 2, today - 1, none)],
        // 2: review today in b, new in c (key: now).
        &[(b, 2, 2, today, none), (c, 0, 0, 3, none)],
        // 3: suspended review in b (no key).
        &[(b, 2, -1, today, none)],
        // 4: review today in c (key: now; not under `deck:b`).
        &[(c, 2, 2, today, none)],
        // 5: new in c, review tomorrow in b (key: tomorrow).
        &[(c, 0, 0, 4, none), (b, 2, 2, today + 1, none)],
        // 6: new in b (no key).
        &[(b, 0, 0, 5, none)],
        // 7: learning, due now, in b (key: now).
        &[(b, 1, 1, NOW, none)],
        // 8: review today in a filtered deck, from b (no key).
        &[(f, 2, 2, today, b)],
    ];
    let mut notes = Vec::new();
    for (k, placed) in layout.iter().enumerate() {
        let ords: Vec<(DeckId, u16)> = placed
            .iter()
            .enumerate()
            .map(|(o, p)| (p.0, u16::try_from(o).unwrap()))
            .collect();
        let (nid, cids) = add_note(
            &mut col,
            nt,
            vec![format!("n{k}"), String::new()],
            vec![],
            NOW,
            &ords,
        );
        for (cid, &(_, ctype, queue, due, odid)) in cids.iter().zip(placed.iter()) {
            col.storage
                .db()
                .execute(
                    "UPDATE cards SET type = ?1, queue = ?2, due = ?3, odid = ?4 WHERE id = ?5",
                    [ctype, queue, due, odid.0, *cid],
                )
                .unwrap();
        }
        notes.push(nid);
    }
    let asc = [0, 3, 6, 8, 1, 2, 4, 7, 5];
    let desc = [5, 7, 4, 2, 1, 0, 3, 6, 8];
    // r2: the form the count picks, then each one-pass form forced.
    let forms = [
        None,
        Some(OnePassForm::Having),
        Some(OnePassForm::MatchingNotes),
    ];
    for (search, form) in ["", "deck:b"]
        .into_iter()
        .flat_map(|s| forms.map(|form| (s, form)))
    {
        let _forced = force_one_pass_form(form);
        let matched = col
            .browser_search(
                search,
                BrowserMode::Notes,
                BrowserColumn::CardCreated,
                false,
            )
            .unwrap();
        assert!(matched.len() >= 7, "{search:?} {matched:?}");
        for (reverse, order) in [(false, asc), (true, desc)] {
            let want: Vec<i64> = order
                .iter()
                .map(|&k| notes[k])
                .filter(|id| matched.contains(id))
                .collect();
            let full = col
                .browser_search(search, BrowserMode::Notes, BrowserColumn::Due, reverse)
                .unwrap();
            let ctx = format!("{search:?} reverse {reverse} {form:?}");
            assert_eq!(full, want, "{ctx}");
            for strategy in [PositionPath::Rank, PositionPath::Walk] {
                let (got, total) = col
                    .search_positions(
                        search,
                        SearchMode::Notes,
                        BrowserColumn::Due,
                        reverse,
                        &notes,
                        Some(strategy),
                    )
                    .unwrap();
                assert_eq!(got, expected(&full, &notes), "{ctx} {strategy:?}");
                assert_eq!(total as usize, full.len(), "{ctx} {strategy:?}");
            }
        }
    }
}

/// NOTES-DUE-SORT-EXACT r1: a note id of `i64::MIN` with no due card, notes by Due descending.
/// The sort negates it in SQL (`-n.id`), where it overflows to a REAL (2^63) and so sorts first
/// in the no-due block; Rust cannot negate it as an integer, so the rank path hands the search
/// to the walk path, and both paths give the sort's positions.
#[test]
fn index_of_notes_due_desc_min_id() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let nt = notetype(&mut col, "Basic", &["Front", "Back"], &["Card 1"]);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let d = col.add_deck("d").unwrap().output;
    let mut notes = Vec::new();
    for k in 0..4 {
        let (nid, cids) = add_note(
            &mut col,
            nt,
            vec![format!("n{k}"), String::new()],
            vec![],
            NOW,
            &[(d, 0)],
        );
        // Notes 0 and 1: new (no key). Notes 2 and 3: review today (key: now).
        if k >= 2 {
            col.storage
                .db()
                .execute(
                    "UPDATE cards SET type = 2, queue = 2, due = ?1 WHERE id = ?2",
                    [today, cids[0]],
                )
                .unwrap();
        }
        notes.push(nid);
    }
    for (k, id) in [(0, i64::MIN), (2, i64::MIN + 1)] {
        let db = col.storage.db();
        db.execute("UPDATE cards SET nid = ?1 WHERE nid = ?2", [id, notes[k]])
            .unwrap();
        db.execute("UPDATE notes SET id = ?1 WHERE id = ?2", [id, notes[k]])
            .unwrap();
        notes[k] = id;
    }
    // Ascending: the no-due notes first by id, then the keyed ones by id. Descending: the keyed
    // ones by id descending, then the no-due block in ascending id order.
    let asc = vec![notes[0], notes[1], notes[2], notes[3]];
    let desc = vec![notes[3], notes[2], notes[0], notes[1]];
    for search in ["", "deck:d"] {
        for (reverse, want) in [(false, &asc), (true, &desc)] {
            let ctx = format!("{search:?} reverse {reverse}");
            let full = col
                .browser_search(search, BrowserMode::Notes, BrowserColumn::Due, reverse)
                .unwrap();
            assert_eq!(&full, want, "{ctx}");
            for strategy in [PositionPath::Rank, PositionPath::Walk] {
                let (got, total) = col
                    .search_positions(
                        search,
                        SearchMode::Notes,
                        BrowserColumn::Due,
                        reverse,
                        &notes,
                        Some(strategy),
                    )
                    .unwrap();
                assert_eq!(got, expected(&full, &notes), "{ctx} {strategy:?}");
                assert_eq!(total as usize, full.len(), "{ctx} {strategy:?}");
            }
        }
    }
}
