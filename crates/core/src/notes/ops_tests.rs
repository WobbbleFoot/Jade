//! Note operation tests (P02.07, ANALYSIS §3.2, §11.5).

use super::*;
use crate::ids::DeckId;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, NotetypeConfig, NotetypeKind};
use crate::time::FixedClock;

const NOW: i64 = 1_710_000_000;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn add_notetype(
    col: &mut Collection,
    kind: NotetypeKind,
    fields: &[&str],
    fronts: &[&str],
) -> NotetypeId {
    let mut nt = Notetype {
        name: "Test".into(),
        config: NotetypeConfig {
            kind,
            ..NotetypeConfig::default()
        },
        fields: fields
            .iter()
            .map(|&name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .collect(),
        templates: fronts
            .iter()
            .enumerate()
            .map(|(i, &front)| CardTemplate {
                name: format!("Card {}", i + 1),
                config: CardTemplateConfig {
                    q_format: front.into(),
                    a_format: "{{FrontSide}}".into(),
                    ..CardTemplateConfig::default()
                },
                ..CardTemplate::default()
            })
            .collect(),
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn basic(col: &mut Collection) -> NotetypeId {
    add_notetype(
        col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &["{{Front}}", "{{Back}}"],
    )
}

fn cloze(col: &mut Collection) -> NotetypeId {
    add_notetype(
        col,
        NotetypeKind::Cloze,
        &["Text", "Extra"],
        &["{{cloze:Text}}"],
    )
}

fn note(ntid: NotetypeId, fields: &[&str]) -> Note {
    Note {
        notetype_id: ntid,
        fields: fields.iter().map(|&f| f.to_owned()).collect(),
        ..Note::default()
    }
}

fn add(col: &mut Collection, mut n: Note) -> Note {
    col.add_note(&mut n, DeckId::DEFAULT).unwrap();
    n
}

fn count(col: &Collection, sql: &str) -> i64 {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn add_note_normalises_registers_tags_and_generates_cards() {
    let mut col = col();
    let nt = basic(&mut col);
    let mut n = note(nt, &["<b>Cafe\u{301}</b>\x01", "back"]);
    n.tags = vec!["Foo".into()];
    let out = col.add_note(&mut n, DeckId::DEFAULT).unwrap();
    assert!(out.changes.notes && out.changes.cards);
    assert_eq!(out.output, n.id);
    let stored = col.get_note(n.id).unwrap().unwrap();
    assert_eq!(stored.fields[0], "<b>Caf\u{e9}</b>");
    assert_eq!(stored.sort_field.as_deref(), Some("Caf\u{e9}"));
    assert_eq!(stored.checksum, Some(field_checksum("<b>Caf\u{e9}</b>")));
    assert_eq!(stored.mtime.0, NOW);
    assert_eq!(stored.usn, Usn::PENDING);
    assert!(!stored.guid.is_empty());
    assert_eq!(col.card_ids_of_note(n.id).unwrap().len(), 2);
    assert_eq!(count(&col, "SELECT count() FROM tags WHERE tag = 'Foo'"), 1);

    // An existing tag's case wins.
    let mut second = note(nt, &["x", ""]);
    second.tags = vec!["foo".into()];
    col.add_note(&mut second, DeckId::DEFAULT).unwrap();
    assert_eq!(second.tags, vec!["Foo".to_owned()]);
    assert_eq!(col.card_ids_of_note(second.id).unwrap().len(), 1);
}

#[test]
fn add_notes_is_one_undoable_op() {
    let mut col = col();
    let nt = basic(&mut col);
    let mut requests = vec![
        AddNoteRequest {
            note: note(nt, &["a", ""]),
            deck_id: DeckId::DEFAULT,
        },
        AddNoteRequest {
            note: note(nt, &["b", ""]),
            deck_id: DeckId::DEFAULT,
        },
    ];
    let out = col.add_notes(&mut requests).unwrap();
    assert_eq!(out.output.len(), 2);
    assert_eq!(count(&col, "SELECT count() FROM notes"), 2);
    col.undo().unwrap();
    assert_eq!(count(&col, "SELECT count() FROM notes"), 0);
    assert_eq!(count(&col, "SELECT count() FROM cards"), 0);
}

#[test]
fn field_count_is_fixed_like_anki() {
    let mut col = col();
    let nt = basic(&mut col);
    let short = add(&mut col, note(nt, &["only"]));
    assert_eq!(short.fields, vec!["only", ""]);
    let long = add(&mut col, note(nt, &["a", "b", "c"]));
    assert_eq!(long.fields, vec!["a", "bc"]);
}

#[test]
fn unchanged_update_is_a_noop() {
    let mut col = col();
    let nt = basic(&mut col);
    let n = add(&mut col, note(nt, &["front", "back"]));
    let undo_before = col.undo_status();
    let mut same = n.clone();
    same.mtime = TimestampSecs(5);
    let out = col.update_note(&mut same).unwrap();
    assert!(out.changes.is_empty());
    assert_eq!(same, col.get_note(n.id).unwrap().unwrap());
    assert_eq!(col.undo_status(), undo_before);
}

#[test]
fn update_saves_generates_cards_additively_and_undoes() {
    let mut col = col();
    let nt = basic(&mut col);
    let n = add(&mut col, note(nt, &["front", ""]));
    assert_eq!(col.card_ids_of_note(n.id).unwrap().len(), 1);
    let mut edited = n.clone();
    edited.fields[1] = "back".into();
    let out = col.update_note(&mut edited).unwrap();
    assert!(out.changes.notes && out.changes.cards);
    assert_eq!(col.card_ids_of_note(n.id).unwrap().len(), 2);
    // Emptying the field never deletes cards.
    edited.fields[1] = String::new();
    col.update_note(&mut edited).unwrap();
    assert_eq!(col.card_ids_of_note(n.id).unwrap().len(), 2);
    col.undo().unwrap();
    col.undo().unwrap();
    assert_eq!(col.get_note(n.id).unwrap().unwrap(), n);
    assert_eq!(col.card_ids_of_note(n.id).unwrap().len(), 1);
}

#[test]
fn update_rejects_missing_note_and_notetype_change() {
    let mut col = col();
    let nt = basic(&mut col);
    let other = cloze(&mut col);
    let mut missing = note(nt, &["x", ""]);
    missing.id = NoteId(42);
    assert!(col.update_note(&mut missing).is_err());
    let mut n = add(&mut col, note(nt, &["x", ""]));
    n.notetype_id = other;
    assert!(col.update_note(&mut n).is_err());
}

#[test]
fn remove_notes_deletes_cards_with_graves_and_undoes() {
    let mut col = col();
    let nt = basic(&mut col);
    let n = add(&mut col, note(nt, &["a", "b"]));
    let out = col.remove_notes(&[n.id, NoteId(999)]).unwrap();
    assert_eq!(out.output, 2);
    assert_eq!(count(&col, "SELECT count() FROM notes"), 0);
    assert_eq!(count(&col, "SELECT count() FROM graves"), 3);
    col.undo().unwrap();
    assert_eq!(count(&col, "SELECT count() FROM cards"), 2);
    assert_eq!(count(&col, "SELECT count() FROM graves"), 0);
}

#[test]
fn duplicate_check_uses_csum_then_exact_stripped_text_within_notetype() {
    let mut col = col();
    let nt = basic(&mut col);
    let other = basic(&mut col);
    let existing = add(&mut col, note(nt, &["<b>dog</b>", ""]));
    assert_eq!(
        col.note_fields_check(&note(nt, &["dog", ""])).unwrap(),
        NoteFieldsState::Duplicate
    );
    // The note itself is not its own duplicate.
    assert_eq!(
        col.note_fields_check(&existing).unwrap(),
        NoteFieldsState::Normal
    );
    // Other note type, different text.
    assert_eq!(
        col.note_fields_check(&note(other, &["dog", ""])).unwrap(),
        NoteFieldsState::Normal
    );
    assert_eq!(
        col.note_fields_check(&note(nt, &["Dog", ""])).unwrap(),
        NoteFieldsState::Normal
    );
    // Same csum, different text: a forged checksum collision is not a duplicate.
    col.storage
        .db()
        .execute(
            "UPDATE notes SET csum = ?1, flds = 'cat\x1f'",
            [i64::from(field_checksum("dog"))],
        )
        .unwrap();
    assert_eq!(
        col.note_fields_check(&note(nt, &["dog", ""])).unwrap(),
        NoteFieldsState::Normal
    );
}

#[test]
fn fields_check_empty_and_cloze_states() {
    let mut col = col();
    let nt = basic(&mut col);
    let cz = cloze(&mut col);
    let check = |col: &Collection, n: Note| col.note_fields_check(&n).unwrap();
    assert_eq!(
        check(&col, note(nt, &[" <br> ", "x"])),
        NoteFieldsState::Empty
    );
    assert_eq!(check(&col, note(nt, &[])), NoteFieldsState::Empty);
    assert_eq!(
        check(&col, note(nt, &["{{c1::x}}", ""])),
        NoteFieldsState::NotetypeNotCloze
    );
    assert_eq!(
        check(&col, note(cz, &["plain", ""])),
        NoteFieldsState::MissingCloze
    );
    assert_eq!(
        check(&col, note(cz, &["{{c1::a}}", "{{c2::b}}"])),
        NoteFieldsState::FieldNotCloze
    );
    assert_eq!(
        check(&col, note(cz, &["{{c1::a}}", ""])),
        NoteFieldsState::Normal
    );
}

#[test]
fn find_duplicates_groups_stripped_values() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = add(&mut col, note(nt, &["x", "<i>same</i>"]));
    let b = add(&mut col, note(nt, &["y", " same "]));
    add(&mut col, note(nt, &["z", "unique"]));
    add(&mut col, note(nt, &["w", ""]));
    add(&mut col, note(nt, &["v", ""]));
    let groups = col.find_duplicates(nt, "Back", "").unwrap();
    assert_eq!(
        groups,
        vec![DuplicateGroup {
            text: "same".into(),
            note_ids: vec![a.id, b.id],
        }]
    );
    assert!(col.find_duplicates(nt, "Nope", "").is_err());
}

#[test]
fn find_duplicates_honours_search() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = add(&mut col, note(nt, &["alpha", "same"]));
    let b = add(&mut col, note(nt, &["beta", "same"]));
    let c = add(&mut col, note(nt, &["alpha2", "same"]));
    // Search narrows the candidates to notes whose Front starts with "alpha".
    let groups = col.find_duplicates(nt, "Back", "front:alpha*").unwrap();
    assert_eq!(
        groups,
        vec![DuplicateGroup {
            text: "same".into(),
            note_ids: vec![a.id, c.id],
        }]
    );
    // A search matching only one of them yields no group.
    assert!(
        col.find_duplicates(nt, "Back", "front:beta")
            .unwrap()
            .is_empty()
    );
    // A search matching nothing yields no groups.
    assert!(
        col.find_duplicates(nt, "Back", "front:zzz")
            .unwrap()
            .is_empty()
    );
    let all = col.find_duplicates(nt, "Back", "").unwrap();
    assert_eq!(all[0].note_ids, vec![a.id, b.id, c.id]);
}

#[test]
fn new_note_sizes_fields_and_keeps_sticky_values() {
    let mut col = col();
    let nt = basic(&mut col);
    let fresh = col.new_note(nt).unwrap();
    assert_eq!(fresh.fields, vec!["", ""]);
    assert_eq!(fresh.notetype_id, nt);
    let mut notetype = col.get_notetype(nt).unwrap().unwrap();
    notetype.fields[1].config.sticky = true;
    col.transact(Op::UpdateNotetype, |col| {
        col.update_notetype_inner(&notetype)
    })
    .unwrap();
    add(&mut col, note(nt, &["first", "kept"]));
    assert_eq!(col.new_note(nt).unwrap().fields, vec!["", "kept"]);
    assert!(col.new_note(NotetypeId(12345)).is_err());
}
