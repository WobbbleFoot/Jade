//! Statistics lifecycle (STATS-LIFECYCLE-a): a card's revlog is deleted with the card, in the
//! same op, and one undo restores it. Deck statistics derive from revlog, so they follow.

use crate::Collection;
use crate::decks::RemoveDeckCards;
use crate::ids::{CardId, DeckId, NoteId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig};
use crate::ops::Op;
use crate::stats::InsightsPeriod;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

type Dump = Vec<(i64, i64, i64, i64, i64, i64, i64, i64, i64)>;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn int(col: &Collection, sql: &str) -> i64 {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

fn add_revlog(col: &Collection, id: i64, cid: i64) {
    col.storage
        .db()
        .execute(
            "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
             VALUES (?1, ?2, 0, 3, 3, 1, 2500, 4000, 1)",
            rusqlite::params![id, cid],
        )
        .unwrap();
}

/// Raw note with one card (id `nid*10`) in `deck`, plus `answers` revlog rows (4 s each).
fn note_card(col: &Collection, nid: i64, deck: DeckId, answers: i64) -> CardId {
    let cid = nid * 10;
    let db = col.storage.db();
    db.execute(
        "INSERT INTO notes VALUES (?1, ?2, 1, 0, 0, '', 'a', 'a', 0, 0, '')",
        rusqlite::params![nid, format!("g{nid}")],
    )
    .unwrap();
    db.execute(
        "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, \
         lapses, left, odue, odid, flags, data) \
         VALUES (?1, ?2, ?3, 0, 0, 0, 2, 2, 5, 3, 2500, 1, 0, 0, 0, 0, 0, '')",
        rusqlite::params![cid, nid, deck.0],
    )
    .unwrap();
    for i in 0..answers {
        add_revlog(col, (NOW - 100 + cid * 1000 + i) * 1000, cid);
    }
    CardId(cid)
}

fn revlog_of(col: &Collection, cid: CardId) -> i64 {
    int(
        col,
        &format!("SELECT count() FROM revlog WHERE cid = {}", cid.0),
    )
}

fn revlog_dump(col: &Collection) -> Dump {
    let mut stmt = col
        .storage
        .db()
        .prepare(
            "SELECT id, cid, usn, ease, ivl, lastIvl, factor, time, type FROM revlog ORDER BY id",
        )
        .unwrap();
    stmt.query_map([], |r| {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
            r.get(6)?,
            r.get(7)?,
            r.get(8)?,
        ))
    })
    .unwrap()
    .collect::<rusqlite::Result<Dump>>()
    .unwrap()
}

#[test]
fn removing_a_deck_and_subdeck_deletes_their_cards_revlog_and_undo_restores_it() {
    let mut col = col();
    let parent = col.add_deck("Lang").unwrap().output;
    let child = col.add_deck("Lang::Sub").unwrap().output;
    let other = col.add_deck("Other").unwrap().output;
    let a = note_card(&col, 1, parent, 2);
    let b = note_card(&col, 2, child, 3);
    let keep = note_card(&col, 3, other, 4);
    let before = revlog_dump(&col);

    col.remove_decks(&[parent], RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(revlog_of(&col, a), 0);
    assert_eq!(revlog_of(&col, b), 0);
    assert_eq!(revlog_of(&col, keep), 4, "other decks keep their history");

    col.undo().unwrap();
    assert_eq!(
        revlog_dump(&col),
        before,
        "one undo restores revlog exactly"
    );
    assert_eq!(int(&col, "SELECT count() FROM cards"), 3);
}

#[test]
fn moving_cards_out_of_a_removed_deck_keeps_their_revlog() {
    let mut col = col();
    let src = col.add_deck("Src").unwrap().output;
    let dst = col.add_deck("Dst").unwrap().output;
    let c = note_card(&col, 1, src, 2);
    col.remove_decks(&[src], RemoveDeckCards::MoveTo(dst))
        .unwrap();
    assert_eq!(revlog_of(&col, c), 2);
}

#[test]
fn remove_cards_and_remove_notes_delete_only_those_cards_revlog() {
    let mut col = col();
    let d = col.add_deck("D").unwrap().output;
    let c1 = note_card(&col, 1, d, 2);
    let c2 = note_card(&col, 2, d, 3);
    let c3 = note_card(&col, 3, d, 1);
    let before = revlog_dump(&col);

    col.transact(Op::RemoveNotes, |col| col.remove_cards(&[c1]))
        .unwrap();
    assert_eq!(revlog_of(&col, c1), 0);
    assert_eq!(revlog_of(&col, c2), 3);
    col.undo().unwrap();
    assert_eq!(revlog_dump(&col), before);

    col.remove_notes(&[NoteId(2)]).unwrap();
    assert_eq!(revlog_of(&col, c2), 0);
    assert_eq!(revlog_of(&col, c3), 1);
    col.undo().unwrap();
    assert_eq!(revlog_dump(&col), before);
}

fn two_template_notetype(col: &mut Collection) -> NotetypeId {
    let tpl = |n: &str, q: &str| CardTemplate {
        name: n.into(),
        config: CardTemplateConfig {
            q_format: q.into(),
            a_format: "{{FrontSide}}".into(),
            ..CardTemplateConfig::default()
        },
        ..CardTemplate::default()
    };
    let mut nt = Notetype {
        name: "Two".into(),
        config: NotetypeConfig::default(),
        fields: ["Front", "Back"]
            .iter()
            .map(|n| NoteField {
                name: (*n).into(),
                ..NoteField::default()
            })
            .collect(),
        templates: vec![tpl("A", "{{Front}}"), tpl("B", "{{Back}}")],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

#[test]
fn removing_a_template_deletes_its_cards_revlog_and_undo_restores_it() {
    let mut col = col();
    let nt = two_template_notetype(&mut col);
    let mut note = Note {
        notetype_id: nt,
        fields: vec!["f".into(), "b".into()],
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    let cards = col.get_cards_of_note(note.id).unwrap();
    assert_eq!(cards.len(), 2);
    for c in &cards {
        add_revlog(&col, NOW * 1000 + i64::from(c.template_idx), c.id.0);
    }
    let before = revlog_dump(&col);
    let mut edited = col.get_notetype(nt).unwrap().unwrap();
    edited.templates.truncate(1);
    col.update_notetype(edited).unwrap();
    assert_eq!(int(&col, "SELECT count() FROM revlog"), 1);
    col.undo().unwrap();
    assert_eq!(revlog_dump(&col), before);
}

#[test]
fn removing_empty_cards_deletes_their_revlog_too() {
    let mut col = col();
    let nt = two_template_notetype(&mut col);
    // Template B renders from Back; with Back empty its card is empty.
    let mut note = Note {
        notetype_id: nt,
        fields: vec!["f".into(), "b".into()],
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    for c in col.get_cards_of_note(note.id).unwrap() {
        add_revlog(&col, NOW * 1000 + i64::from(c.template_idx), c.id.0);
    }
    let mut stored = col.get_note(note.id).unwrap().unwrap();
    stored.fields[1] = String::new();
    col.update_note(&mut stored).unwrap();
    let ids: Vec<CardId> = col
        .empty_cards_report()
        .unwrap()
        .into_iter()
        .flat_map(|n| n.card_ids)
        .collect();
    assert_eq!(ids.len(), 1, "the Back-only card is empty");
    let before = revlog_dump(&col);
    col.remove_empty_cards(&ids).unwrap();
    assert_eq!(int(&col, "SELECT count() FROM revlog"), 1);
    col.undo().unwrap();
    assert_eq!(revlog_dump(&col), before);
}

#[test]
fn deck_statistics_follow_deletions_and_a_new_deck_is_empty() {
    let mut col = col();
    let fresh = col.add_deck("Fresh").unwrap().output;
    let node = |col: &Collection, id: DeckId| {
        col.insights_tree(InsightsPeriod::Week)
            .unwrap()
            .nodes
            .into_iter()
            .find(|n| n.deck_id == id)
            .unwrap()
    };
    let n = node(&col, fresh);
    assert_eq!((n.card_count, n.time_total_ms, n.time_today_ms), (0, 0, 0));
    assert_eq!(n.retention.reviews_current, 0);
    assert!(n.retention.current.is_none() && n.mastery.is_none());
    let di = col
        .deck_insights(fresh, InsightsPeriod::Week, true)
        .unwrap();
    assert_eq!((di.time_7d_ms, di.time_30d_ms, di.forecast_30), (0, 0, 0));

    let d = col.add_deck("Study").unwrap().output;
    let c1 = note_card(&col, 1, d, 2);
    note_card(&col, 2, d, 3);
    assert_eq!(node(&col, d).time_total_ms, 20_000);
    assert_eq!(node(&col, d).card_count, 2);

    col.transact(Op::RemoveNotes, |col| col.remove_cards(&[c1]))
        .unwrap();
    let n = node(&col, d);
    assert_eq!((n.card_count, n.time_total_ms), (1, 12_000));
    col.undo().unwrap();
    assert_eq!(node(&col, d).time_total_ms, 20_000);

    col.remove_decks(&[d], RemoveDeckCards::Delete).unwrap();
    assert!(
        col.insights_tree(InsightsPeriod::Week)
            .unwrap()
            .nodes
            .iter()
            .all(|n| n.deck_id != d)
    );
    assert_eq!(int(&col, "SELECT count() FROM revlog"), 0);
}
