//! Note and card row storage tests (P01.07, ANALYSIS §3.2, §3.3).

use crate::cards::{Card, CardData, CardQueue, CardType};
use crate::collection::Collection;
use crate::error::AppErrorKind;
use crate::ids::{CardId, DeckId, NoteId, NotetypeId, Usn};
use crate::notes::{GUID_ALPHABET, Note};
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::time::{FixedClock, TimestampSecs};

// 2024-03-10T15:30:00Z
const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

/// Adds a two-field note type whose sort field is `sort_idx`.
fn add_notetype(col: &mut Collection, sort_idx: u32) -> NotetypeId {
    let mut nt = Notetype {
        name: format!("Type {sort_idx}"),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    nt.config.sort_field_idx = sort_idx;
    in_trx(col, |col| col.add_notetype_inner(&mut nt));
    nt.id
}

fn in_trx<T>(
    col: &mut Collection,
    f: impl FnOnce(&mut Collection) -> crate::error::Result<T>,
) -> T {
    col.storage.begin_trx().unwrap();
    let out = f(col).unwrap();
    col.storage.commit_trx().unwrap();
    out
}

fn note(ntid: NotetypeId, fields: &[&str], tags: &[&str]) -> Note {
    Note {
        notetype_id: ntid,
        mtime: TimestampSecs(123),
        usn: Usn(4),
        fields: fields.iter().map(|f| (*f).to_owned()).collect(),
        tags: tags.iter().map(|t| (*t).to_owned()).collect(),
        ..Note::default()
    }
}

fn raw<T: rusqlite::types::FromSql>(col: &Collection, sql: &str) -> T {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn note_round_trips_with_padded_tags_and_derived_columns() {
    let mut col = col();
    let ntid = add_notetype(&mut col, 0);
    let mut n = note(ntid, &["<b>test</b>", "back"], &["a", "b::c"]);
    in_trx(&mut col, |col| col.add_note_only(&mut n));
    // The note type took `NOW` ms; ids come from the injected clock and never repeat.
    assert_eq!(n.id.0, NOW * 1000 + 1, "id from the injected clock");
    assert_eq!(n.sort_field.as_deref(), Some("test"));
    assert_eq!(n.checksum, Some(2_840_236_005), "csum(\"test\") golden");
    assert!(!n.guid.is_empty());

    assert_eq!(col.get_note(n.id).unwrap().unwrap(), n);
    let sql = format!(
        "SELECT tags, flds, flags, data, mod, usn FROM notes WHERE id = {}",
        n.id
    );
    let row: (String, String, i64, String, i64, i64) = col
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
            ))
        })
        .unwrap();
    assert_eq!(
        row,
        (
            " a b::c ".into(),
            "<b>test</b>\x1fback".into(),
            0,
            String::new(),
            123,
            4
        )
    );
    assert!(col.get_note(NoteId(1)).unwrap().is_none());
}

#[test]
fn empty_tags_are_stored_as_an_empty_string() {
    let mut col = col();
    let ntid = add_notetype(&mut col, 0);
    let mut n = note(ntid, &["x", ""], &[]);
    in_trx(&mut col, |col| col.add_note_only(&mut n));
    assert_eq!(raw::<String>(&col, "SELECT tags FROM notes"), "");
    assert!(col.get_note(n.id).unwrap().unwrap().tags.is_empty());
}

#[test]
fn sort_field_follows_the_notetype_and_sorts_numerically() {
    let mut col = col();
    let ntid = add_notetype(&mut col, 1);
    for back in ["10", "9", "<i>abc</i>", "100"] {
        let mut n = note(ntid, &["front", back], &[]);
        in_trx(&mut col, |col| col.add_note_only(&mut n));
        assert_eq!(n.checksum, Some(crate::notes::field_checksum("front")));
    }
    // `sfld` has integer affinity: numbers are stored as numbers and sort numerically.
    let order: Vec<String> = col
        .storage
        .db()
        .prepare("SELECT CAST(sfld AS TEXT) FROM notes ORDER BY sfld")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(order, ["9", "10", "100", "abc"]);
    assert_eq!(
        raw::<String>(&col, "SELECT typeof(sfld) FROM notes LIMIT 1"),
        "integer"
    );
    let first = col
        .storage
        .db()
        .query_row("SELECT min(id) FROM notes", [], |r| r.get(0));
    let note = col.get_note(NoteId(first.unwrap())).unwrap().unwrap();
    assert_eq!(note.sort_field.as_deref(), Some("10"), "read back as text");
}

/// SORTFIELD-RAW-INDEX: sync, schema11 and package import store `sort_field_idx` raw, so a note
/// type can point past its last field until its next save clamps it. Like Anki
/// (`rslib/src/notes/mod.rs:209-218`, `.get(idx)` then empty), such a note gets `sfld` "" and
/// `csum` still comes from the first field (ANALYSIS §11.3).
#[test]
fn fill_sort_field_out_of_range_idx_is_empty_like_anki() {
    let mut nt = Notetype {
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        ..Notetype::default()
    };
    nt.config.sort_field_idx = 5;
    let mut n = note(nt.id, &["<b>front</b>", "back"], &[]);
    crate::storage::fill_sort_field_and_checksum(&mut n, &nt);
    assert_eq!(n.sort_field.as_deref(), Some(""));
    assert_eq!(
        n.checksum,
        Some(crate::notes::field_checksum("<b>front</b>"))
    );
}

#[test]
fn media_filenames_are_kept_in_sort_field_and_checksum() {
    let mut col = col();
    let ntid = add_notetype(&mut col, 0);
    let mut n = note(ntid, &[r#"<img src="a.jpg">"#, ""], &[]);
    in_trx(&mut col, |col| col.add_note_only(&mut n));
    assert_eq!(n.sort_field.as_deref(), Some(" a.jpg "));
    assert_eq!(n.checksum, Some(1_196_959_972));
}

#[test]
fn update_recomputes_derived_columns_and_keeps_flags_and_data() {
    let mut col = col();
    let ntid = add_notetype(&mut col, 0);
    let mut n = note(ntid, &["old", "b"], &["t"]);
    in_trx(&mut col, |col| col.add_note_only(&mut n));
    col.storage
        .db()
        .execute("UPDATE notes SET flags = 2, data = 'x'", [])
        .unwrap();
    let mut edited = n.clone();
    edited.fields[0] = "new".into();
    edited.tags = vec!["u".into(), "v".into()];
    edited.sort_field = Some("stale".into());
    edited.checksum = Some(1);
    in_trx(&mut col, |col| col.update_note_only(&edited));
    let loaded = col.get_note(n.id).unwrap().unwrap();
    assert_eq!(loaded.fields, ["new", "b"]);
    assert_eq!(loaded.tags, ["u", "v"]);
    assert_eq!(loaded.sort_field.as_deref(), Some("new"));
    assert_eq!(loaded.checksum, Some(crate::notes::field_checksum("new")));
    assert_eq!(raw::<i64>(&col, "SELECT flags FROM notes"), 2);
    assert_eq!(raw::<String>(&col, "SELECT data FROM notes"), "x");
    assert_eq!(raw::<String>(&col, "SELECT tags FROM notes"), " u v ");
}

#[test]
fn note_write_errors() {
    let mut col = col();
    let ntid = add_notetype(&mut col, 0);
    let mut n = note(ntid, &["a", "b"], &[]);
    in_trx(&mut col, |col| col.add_note_only(&mut n));

    let mut dup = n.clone();
    let err = col.add_note_only(&mut dup).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);

    let mut missing = n.clone();
    missing.id = NoteId(5);
    let err = col.update_note_only(&missing).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);

    let mut orphan = note(NotetypeId(999), &["a"], &[]);
    let err = col.add_note_only(&mut orphan).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(raw::<i64>(&col, "SELECT count() FROM notes"), 1);
}

#[test]
fn explicit_note_id_and_guid_are_kept() {
    let mut col = col();
    let ntid = add_notetype(&mut col, 0);
    let mut n = note(ntid, &["a", "b"], &[]);
    n.id = NoteId(42);
    n.guid = "abc".into();
    in_trx(&mut col, |col| col.add_note_only(&mut n));
    let loaded = col.get_note(NoteId(42)).unwrap().unwrap();
    assert_eq!(loaded.guid, "abc");
}

#[test]
fn generated_guids_use_the_base91_alphabet() {
    let mut seen = std::collections::HashSet::new();
    for _ in 0..500 {
        let guid = crate::notes::new_guid();
        assert!((1..=10).contains(&guid.len()), "{guid}");
        assert!(guid.chars().all(|c| GUID_ALPHABET.contains(c)), "{guid}");
        seen.insert(guid);
    }
    assert!(seen.len() > 490, "GUIDs are random");
}

fn card(nid: NoteId, ord: u16) -> Card {
    Card {
        note_id: nid,
        deck_id: DeckId(1),
        template_idx: ord,
        ctype: CardType::Review,
        queue: CardQueue::UserBuried,
        due: -20,
        interval: 30,
        ease_factor: 2500,
        reps: 7,
        lapses: 2,
        remaining_steps: 2002,
        original_due: 0,
        original_deck_id: DeckId(0),
        flags: 3,
        data: CardData::from_json(r#"{"s":12.5,"d":4.2,"lrt":1710000000}"#),
        ..Card::default()
    }
}

#[test]
fn cards_round_trip_every_column() {
    let mut col = col();
    let nid = NoteId(10);
    let mut second = card(nid, 1);
    let mut first = card(nid, 0);
    first.usn = Usn(7);
    in_trx(&mut col, |col| {
        col.add_card(&mut second)?;
        col.add_card(&mut first)
    });
    assert!(first.id > second.id);
    assert_eq!(first.mtime, TimestampSecs(NOW));
    assert_eq!(first.usn, Usn::PENDING);
    assert_eq!(col.get_card(first.id).unwrap().unwrap(), first);
    assert_eq!(
        col.get_cards_of_note(nid).unwrap(),
        [first.clone(), second.clone()]
    );
    assert_eq!(col.card_ids_of_note(nid).unwrap(), [first.id, second.id]);
    assert!(col.get_cards_of_note(NoteId(11)).unwrap().is_empty());

    let sql = format!(
        "SELECT type, queue, left, data FROM cards WHERE id = {}",
        first.id
    );
    let row: (i64, i64, i64, String) = col
        .storage
        .db()
        .query_row(&sql, [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap();
    assert_eq!(
        row,
        (2, -3, 2002, r#"{"s":12.5,"d":4.2,"lrt":1710000000}"#.into())
    );
}

#[test]
fn update_card_stamps_mtime_and_usn() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    let mut c = card(NoteId(1), 0);
    c.data = CardData::default();
    in_trx(&mut col, |col| col.add_card(&mut c));
    clock.advance_millis(5_000);
    let mut edited = c.clone();
    edited.queue = CardQueue::Suspended;
    edited.usn = Usn(9);
    in_trx(&mut col, |col| col.update_card(&edited));
    let loaded = col.get_card(c.id).unwrap().unwrap();
    assert_eq!(loaded.queue, CardQueue::Suspended);
    assert_eq!(loaded.mtime, TimestampSecs(NOW + 5));
    assert_eq!(loaded.usn, Usn::PENDING);
    assert_eq!(raw::<String>(&col, "SELECT data FROM cards"), "");

    let mut missing = c.clone();
    missing.id = CardId(1);
    assert_eq!(
        col.update_card(&missing).unwrap_err().kind,
        AppErrorKind::NotFound
    );
    let mut dup = c.clone();
    assert_eq!(
        col.add_card(&mut dup).unwrap_err().kind,
        AppErrorKind::Conflict
    );
}

#[test]
fn unreadable_card_columns_are_db_errors_and_bad_data_is_tolerated() {
    let mut col = col();
    let mut c = card(NoteId(1), 0);
    in_trx(&mut col, |col| col.add_card(&mut c));
    col.storage
        .db()
        .execute("UPDATE cards SET data = '{\"pos\":\"x\"'", [])
        .unwrap();
    assert_eq!(
        col.get_card(c.id).unwrap().unwrap().data,
        CardData::default()
    );
    col.storage
        .db()
        .execute("UPDATE cards SET queue = 9", [])
        .unwrap();
    assert_eq!(col.get_card(c.id).unwrap_err().kind, AppErrorKind::Db);
    col.storage
        .db()
        .execute("UPDATE cards SET queue = 0, ivl = -1", [])
        .unwrap();
    assert_eq!(col.get_card(c.id).unwrap_err().kind, AppErrorKind::Db);
}
