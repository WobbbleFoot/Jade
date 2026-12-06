//! Revlog tests (P01.09, ANALYSIS §3.4): exact `type` integers, the interval sign convention,
//! row round trips, id assignment and graves on card/note deletion (ANALYSIS §2).

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::error::AppErrorKind;
use crate::ids::{DeckId, NoteId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::scheduler::answering::CardAnswer;
use crate::scheduler::states::Rating;
use crate::storage::{revlog_kind_from_i64, revlog_kind_to_i64};
use crate::time::{FixedClock, TimestampMillis};

// 2024-03-10T15:30:00Z
const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn in_trx<T>(col: &mut Collection, f: impl FnOnce(&mut Collection) -> Result<T>) -> T {
    col.storage.begin_trx().unwrap();
    let out = f(col).unwrap();
    col.storage.commit_trx().unwrap();
    out
}

fn int(col: &Collection, sql: &str) -> i64 {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

fn graves(col: &Collection, kind: i64) -> Vec<i64> {
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT oid FROM graves WHERE type = ?1 AND usn = -1 ORDER BY oid")
        .unwrap();
    stmt.query_map([kind], |r| r.get(0))
        .unwrap()
        .collect::<rusqlite::Result<Vec<i64>>>()
        .unwrap()
}

fn entry(card: i64, kind: RevlogReviewKind) -> RevlogEntry {
    RevlogEntry {
        card_id: CardId(card),
        usn: Usn(9),
        button_chosen: 3,
        interval: -600,
        last_interval: 4,
        ease_factor: 2500,
        taken_millis: 60_000,
        review_kind: kind,
        ..RevlogEntry::default()
    }
}

/// Inserts a card row for note `nid` straight through storage (no notes needed).
fn put_card(col: &Collection, id: i64, nid: i64, ord: u16) {
    col.storage
        .put_card(&Card {
            id: CardId(id),
            note_id: NoteId(nid),
            deck_id: DeckId(1),
            template_idx: ord,
            ..Card::default()
        })
        .unwrap();
}

/// Inserts a minimal note row (fields are irrelevant to deletion).
fn put_note(col: &Collection, id: i64) {
    col.storage
        .db()
        .execute(
            "INSERT INTO notes VALUES (?1, ?2, 1, 0, 0, '', 'f', 'f', 0, 0, '')",
            rusqlite::params![id, format!("g{id}")],
        )
        .unwrap();
}

#[test]
fn interval_sign_convention() {
    let e = RevlogEntry {
        interval: 3,
        last_interval: -600,
        ..Default::default()
    };
    assert_eq!(e.interval_secs(), 259_200);
    assert_eq!(e.last_interval_secs(), 600);
}

#[test]
fn interval_sign_convention_edges() {
    let e = RevlogEntry {
        interval: 0,
        last_interval: -1,
        ..Default::default()
    };
    assert_eq!(e.interval_secs(), 0, "0 = no interval (new card)");
    assert_eq!(e.last_interval_secs(), 1);
    let e = RevlogEntry {
        interval: i32::MAX,
        last_interval: i32::MIN,
        ..Default::default()
    };
    assert_eq!(e.interval_secs(), i64::from(i32::MAX) * 86_400);
    assert_eq!(
        e.last_interval_secs(),
        2_147_483_648,
        "no overflow at i32::MIN"
    );
    let e = RevlogEntry {
        interval: 1,
        last_interval: -86_400,
        ..Default::default()
    };
    assert_eq!(
        e.interval_secs(),
        e.last_interval_secs(),
        "1 day = 86 400 s"
    );
}

#[test]
fn review_kind_integers_match_anki() {
    let expected = [
        (RevlogReviewKind::Learning, 0),
        (RevlogReviewKind::Review, 1),
        (RevlogReviewKind::Relearning, 2),
        (RevlogReviewKind::Filtered, 3),
        (RevlogReviewKind::Manual, 4),
        (RevlogReviewKind::Rescheduled, 5),
    ];
    for (kind, value) in expected {
        assert_eq!(revlog_kind_to_i64(kind), value);
        assert_eq!(revlog_kind_from_i64(value), Some(kind));
    }
    assert_eq!(revlog_kind_from_i64(6), None);
    assert_eq!(revlog_kind_from_i64(-1), None);
}

#[test]
fn revlog_round_trips_every_column() {
    let mut col = col();
    let kinds = [
        RevlogReviewKind::Learning,
        RevlogReviewKind::Review,
        RevlogReviewKind::Relearning,
        RevlogReviewKind::Filtered,
        RevlogReviewKind::Manual,
        RevlogReviewKind::Rescheduled,
    ];
    let mut added = Vec::new();
    for (i, kind) in kinds.into_iter().enumerate() {
        let mut e = entry(42, kind);
        e.button_chosen = u8::try_from(i % 5).unwrap();
        e.interval = if i % 2 == 0 { -600 } else { 21 };
        e.ease_factor = 1100;
        let id = in_trx(&mut col, |col| col.add_revlog_entry(&mut e));
        assert_eq!(id, e.id);
        assert_eq!(e.usn, Usn::PENDING, "stamped -1");
        added.push(e);
    }
    let sql = format!(
        "SELECT cid, usn, ease, ivl, lastIvl, factor, time, type FROM revlog WHERE id = {}",
        added[1].id
    );
    let raw: (i64, i64, i64, i64, i64, i64, i64, i64) = col
        .storage
        .db()
        .query_row(&sql, [], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
            ))
        })
        .unwrap();
    assert_eq!(raw, (42, -1, 1, 21, 4, 1100, 60_000, 1));
    assert_eq!(col.get_revlog_for_card(CardId(42)).unwrap(), added);
    assert!(col.get_revlog_for_card(CardId(43)).unwrap().is_empty());
}

#[test]
fn revlog_ids_are_answer_millis_and_unique() {
    let mut col = col();
    let mut first = entry(1, RevlogReviewKind::Review);
    let mut second = entry(1, RevlogReviewKind::Review);
    in_trx(&mut col, |col| col.add_revlog_entry(&mut first));
    in_trx(&mut col, |col| col.add_revlog_entry(&mut second));
    assert_eq!(first.id.0, NOW * 1000, "id = injected clock ms");
    assert_eq!(second.id.0, NOW * 1000 + 1, "same ms → bumped");

    // A row already in the table (e.g. imported) is skipped by the generator…
    let mut imported = entry(2, RevlogReviewKind::Manual);
    imported.id = RevlogId(NOW * 1000 + 2);
    col.storage.put_revlog(&imported).unwrap();
    let mut third = entry(1, RevlogReviewKind::Review);
    in_trx(&mut col, |col| col.add_revlog_entry(&mut third));
    assert_eq!(third.id.0, NOW * 1000 + 3);

    // …and an explicit id that is taken is bumped, never overwriting history.
    let mut explicit = entry(3, RevlogReviewKind::Learning);
    explicit.id = first.id;
    in_trx(&mut col, |col| col.add_revlog_entry(&mut explicit));
    assert_eq!(explicit.id.0, NOW * 1000 + 4);
    assert_eq!(
        col.storage.get_revlog_entry(first.id).unwrap().unwrap(),
        first
    );
    assert_eq!(int(&col, "SELECT count() FROM revlog"), 5);

    // Free explicit ids are kept.
    let mut free = entry(3, RevlogReviewKind::Learning);
    free.id = RevlogId(1_000);
    in_trx(&mut col, |col| col.add_revlog_entry(&mut free));
    assert_eq!(free.id.0, 1_000);
    let history: Vec<i64> = col
        .get_revlog_for_card(CardId(3))
        .unwrap()
        .iter()
        .map(|e| e.id.0)
        .collect();
    assert_eq!(history, [1_000, NOW * 1000 + 4], "oldest first");
}

// ---- a taken id becomes max(id)+1 (REVLOG-ID-BUMP-MAX) ----
// anki-ref rslib/src/storage/revlog/add.sql: `CASE WHEN ?1 AND ?2 IN (SELECT id FROM revlog)
// THEN (SELECT max(id) + 1 FROM revlog) ELSE ?2 END`, uniquify = true for new entries only
// (rslib/src/revlog/undo.rs:30-35).

/// Rows at `ids` straight through storage (e.g. imported, or dated ahead by another device).
fn put_rows(col: &Collection, ids: &[i64]) {
    for &id in ids {
        let mut row = entry(99, RevlogReviewKind::Review);
        row.id = RevlogId(id);
        col.storage.put_revlog(&row).unwrap();
    }
}

#[test]
fn taken_explicit_id_becomes_max_plus_one() {
    let mut col = col();
    put_rows(&col, &[1_000, 5_000]);
    let mut e = entry(1, RevlogReviewKind::Review);
    e.id = RevlogId(1_000);
    in_trx(&mut col, |col| col.add_revlog_entry(&mut e));
    assert_eq!(
        e.id.0, 5_001,
        "add.sql: taken → max(id)+1, not the next free id"
    );
    assert_eq!(int(&col, "SELECT count() FROM revlog"), 3);
    assert_eq!(
        int(&col, "SELECT cid FROM revlog WHERE id = 1000"),
        99,
        "kept"
    );
}

#[test]
fn id_zero_takes_the_clock_and_on_collision_max_plus_one() {
    let clock = FixedClock::at_secs(1);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    clock.set(TimestampMillis(1_000));
    put_rows(&col, &[1_000, 5_000]);
    let mut e = entry(1, RevlogReviewKind::Manual);
    in_trx(&mut col, |col| col.add_revlog_entry(&mut e));
    assert_eq!(e.id.0, 5_001, "now (1000) is taken → max(id)+1");
}

#[test]
fn free_id_is_kept_even_below_a_higher_row() {
    let mut col = col();
    put_rows(&col, &[1_000, 5_000]);
    let mut explicit = entry(1, RevlogReviewKind::Review);
    explicit.id = RevlogId(2_000);
    in_trx(&mut col, |col| col.add_revlog_entry(&mut explicit));
    assert_eq!(explicit.id.0, 2_000, "Anki jumps only on a collision");

    let clock = FixedClock::at_secs(1);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    clock.set(TimestampMillis(3_000));
    put_rows(&col, &[1_000, 5_000]);
    let mut auto = entry(1, RevlogReviewKind::Manual);
    in_trx(&mut col, |col| col.add_revlog_entry(&mut auto));
    assert_eq!(auto.id.0, 3_000, "id 0 → the clock's ms when free");
}

#[test]
fn answer_whose_time_is_taken_is_logged_at_max_plus_one() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    let mut nt = Notetype {
        name: "Basic".into(),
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
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    let mut note = Note {
        notetype_id: nt.id,
        fields: vec!["x".into()],
        ..Note::default()
    };
    let mut card = Card {
        deck_id: DeckId(1),
        ctype: CardType::New,
        queue: CardQueue::New,
        due: 1,
        ..Card::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        card.note_id = note.id;
        col.add_card(&mut card)
    })
    .unwrap();

    let at = NOW * 1000;
    // A row at the answer's ms and a later one (another device's clock ran ahead).
    let future = at + 86_400_000;
    put_rows(&col, &[at, future]);

    let states = col.get_scheduling_states(card.id).unwrap();
    col.answer_card(&CardAnswer {
        card_id: card.id,
        current_state: states.current,
        new_state: states.good,
        rating: Rating::Good,
        answered_at: TimestampMillis(at),
        milliseconds_taken: 1_000,
        custom_data: None,
    })
    .unwrap();
    let logged = col.get_revlog_for_card(card.id).unwrap();
    assert_eq!(logged.len(), 1);
    assert_eq!(
        logged[0].id.0,
        future + 1,
        "answering takes max(id)+1 like Anki"
    );
}

#[test]
fn unreadable_time_and_type_fall_back_like_anki() {
    let col = col();
    col.storage
        .db()
        .execute(
            "INSERT INTO revlog VALUES (5, 7, 0, 3, 1, 0, 2500, -5, 9)",
            [],
        )
        .unwrap();
    let got = col.get_revlog_for_card(CardId(7)).unwrap();
    assert_eq!(got[0].taken_millis, 0);
    assert_eq!(got[0].review_kind, RevlogReviewKind::Learning);

    col.storage
        .db()
        .execute("INSERT INTO revlog VALUES (6, 8, 0, 3, 1, 0, -1, 0, 1)", [])
        .unwrap();
    let err = col.get_revlog_for_card(CardId(8)).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Db, "negative factor");
}

// ---- graves (ANALYSIS §2: oid, type 0 card / 1 note / 2 deck, usn -1) ----

#[test]
fn remove_cards_graves_cards_and_orphaned_notes() {
    let mut col = col();
    put_note(&col, 1);
    put_note(&col, 2);
    put_card(&col, 11, 1, 0);
    put_card(&col, 12, 1, 1);
    put_card(&col, 21, 2, 0);
    let mut review = entry(11, RevlogReviewKind::Review);
    in_trx(&mut col, |col| col.add_revlog_entry(&mut review));

    // Note 1 loses both cards → graved; note 2 keeps card 21 → kept. Missing id 99 is skipped.
    in_trx(&mut col, |col| {
        col.remove_cards(&[CardId(12), CardId(99), CardId(11)])
    });
    assert_eq!(graves(&col, 0), [11, 12]);
    assert_eq!(graves(&col, 1), [1]);
    assert_eq!(int(&col, "SELECT count() FROM cards"), 1);
    assert_eq!(int(&col, "SELECT count() FROM notes WHERE id = 2"), 1);
    assert_eq!(int(&col, "SELECT count() FROM notes WHERE id = 1"), 0);
    assert!(
        col.get_revlog_for_card(CardId(11)).unwrap().is_empty(),
        "revlog is deleted with its card (STATS-LIFECYCLE-a; Anki keeps it)"
    );

    in_trx(&mut col, |col| col.remove_cards(&[CardId(21)]));
    assert_eq!(graves(&col, 0), [11, 12, 21]);
    assert_eq!(graves(&col, 1), [1, 2]);
    assert_eq!(int(&col, "SELECT count() FROM graves WHERE usn != -1"), 0);
}

#[test]
fn deleting_a_note_deletes_its_cards_and_graves_both() {
    let col = col();
    put_note(&col, 1);
    put_note(&col, 2);
    put_card(&col, 11, 1, 0);
    put_card(&col, 12, 1, 1);
    put_card(&col, 21, 2, 0);
    col.storage.begin_trx().unwrap();
    let removed = col
        .storage
        .remove_note_with_cards(NoteId(1), Usn::PENDING)
        .unwrap();
    col.storage.commit_trx().unwrap();
    assert_eq!(removed, 2);
    assert_eq!(graves(&col, 0), [11, 12]);
    assert_eq!(graves(&col, 1), [1]);
    assert_eq!(int(&col, "SELECT count() FROM notes"), 1);
    assert_eq!(int(&col, "SELECT count() FROM cards"), 1);

    // A missing note removes nothing and writes no grave.
    let removed = col
        .storage
        .remove_note_with_cards(NoteId(9), Usn::PENDING)
        .unwrap();
    assert_eq!(removed, 0);
    assert_eq!(int(&col, "SELECT count() FROM graves"), 3);
}

#[test]
fn failed_transaction_leaves_no_revlog_or_graves() {
    let mut col = col();
    put_note(&col, 1);
    put_card(&col, 11, 1, 0);
    col.storage.begin_trx().unwrap();
    col.add_revlog_entry(&mut entry(11, RevlogReviewKind::Review))
        .unwrap();
    col.remove_cards(&[CardId(11)]).unwrap();
    col.storage.rollback_trx().unwrap();
    assert_eq!(int(&col, "SELECT count() FROM revlog"), 0);
    assert_eq!(int(&col, "SELECT count() FROM graves"), 0);
    assert_eq!(int(&col, "SELECT count() FROM cards"), 1);
    assert_eq!(int(&col, "SELECT count() FROM notes"), 1);
}
