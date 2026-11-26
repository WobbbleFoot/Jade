//! Schema operation tests (P02.08, ANALYSIS §11, §23).

use super::*;
use crate::ids::DeckId;
use crate::notes::Note;
use crate::time::FixedClock;

const NOW: i64 = 1_710_000_000;

fn col() -> Collection {
    col_with_clock().0
}

fn col_with_clock() -> (Collection, FixedClock) {
    let clock = FixedClock::at_secs(NOW);
    (Collection::new_in_memory(clock.clone()).unwrap(), clock)
}

fn template(name: &str, front: &str) -> CardTemplate {
    CardTemplate {
        name: name.into(),
        config: CardTemplateConfig {
            q_format: front.into(),
            a_format: "{{FrontSide}}<hr id=answer>{{Back}}".into(),
            ..CardTemplateConfig::default()
        },
        ..CardTemplate::default()
    }
}

fn field(name: &str) -> NoteField {
    NoteField {
        name: name.into(),
        ..NoteField::default()
    }
}

fn basic_reversed(col: &mut Collection) -> NotetypeId {
    let nt = Notetype {
        name: "Basic (and reversed)".into(),
        fields: vec![field("Front"), field("Back")],
        templates: vec![
            template("Card 1", "{{Front}}"),
            template("Card 2", "{{Back}}"),
        ],
        ..Notetype::default()
    };
    col.add_notetype(nt).unwrap().output
}

fn add(col: &mut Collection, ntid: NotetypeId, fields: &[&str]) -> NoteId {
    let mut note = Note {
        notetype_id: ntid,
        fields: fields.iter().map(|&f| f.to_owned()).collect(),
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    note.id
}

fn fields(col: &Collection, nid: NoteId) -> Vec<String> {
    col.get_note(nid).unwrap().unwrap().fields
}

fn ords(col: &Collection, nid: NoteId) -> Vec<u16> {
    let mut ords: Vec<_> = col
        .get_cards_of_note(nid)
        .unwrap()
        .into_iter()
        .map(|c| c.template_idx)
        .collect();
    ords.sort_unstable();
    ords
}

#[test]
fn reordering_fields_keeps_data_aligned_and_bumps_schema() {
    let (mut col, clock) = col_with_clock();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["front", "back"]);
    let scm = col.schema_modified().unwrap();
    clock.advance_secs(10);

    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields.swap(0, 1);
    nt.fields.push(field("Extra"));
    col.update_notetype(nt).unwrap();

    let nt = col.get_notetype(ntid).unwrap().unwrap();
    let names: Vec<_> = nt.fields.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["Back", "Front", "Extra"]);
    assert_eq!(fields(&col, nid), ["back", "front", ""]);
    // Sort field follows "Front" (now index 1); sfld recomputed.
    assert_eq!(nt.config.sort_field_idx, 1);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.sort_field.as_deref(), Some("front"));
    assert!(col.schema_modified().unwrap() > scm);
}

#[test]
fn renaming_a_field_updates_templates_and_keeps_untouched_text() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates[0].config.q_format = "{{#Front}}{{text:Front}}{{/Front}} {{ Back }}".into();
    nt.templates[1].config.q_format = "{{=<% %>=}}<%Back%>".into();
    col.update_notetype(nt).unwrap();
    let scm = col.schema_modified().unwrap();

    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields[0].name = "Question".into();
    col.update_notetype(nt).unwrap();

    let nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(
        nt.templates[0].config.q_format,
        "{{#Question}}{{text:Question}}{{/Question}} {{Back}}"
    );
    // No reference to the renamed field: text kept byte-for-byte.
    assert_eq!(nt.templates[1].config.q_format, "{{=<% %>=}}<%Back%>");
    // A rename alone is not a schema change.
    assert_eq!(col.schema_modified().unwrap(), scm);
}

#[test]
fn removing_a_field_drops_its_data_and_references() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["f", "b"]);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields.remove(1);
    col.update_notetype(nt).unwrap();
    let nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(fields(&col, nid), ["f"]);
    assert_eq!(
        nt.templates[0].config.a_format,
        "{{FrontSide}}<hr id=answer>"
    );
}

#[test]
fn template_removal_and_reorder_remap_cards() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["f", "b"]);
    let cards = col.get_cards_of_note(nid).unwrap();
    let card2 = cards.iter().find(|c| c.template_idx == 1).unwrap().id;

    // Reorder: Card 2 first.
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates.swap(0, 1);
    assert_eq!(col.notetype_update_card_removals(&nt).unwrap(), 0);
    col.update_notetype(nt).unwrap();
    let moved = col
        .get_cards_of_note(nid)
        .unwrap()
        .into_iter()
        .find(|c| c.id == card2)
        .unwrap();
    assert_eq!(moved.template_idx, 0);

    // Remove the (now) second template: its card goes.
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates.truncate(1);
    assert_eq!(col.notetype_update_card_removals(&nt).unwrap(), 1);
    col.update_notetype(nt).unwrap();
    let left = col.get_cards_of_note(nid).unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].id, card2);

    // Adding a template generates cards for existing notes.
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates.push(template("Card 3", "{{Front}}!"));
    col.update_notetype(nt).unwrap();
    assert_eq!(ords(&col, nid), [0, 1]);
}

#[test]
fn update_is_undoable() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["f", "b"]);
    let before = col.get_notetype(ntid).unwrap().unwrap();
    let mut nt = before.clone();
    nt.fields.swap(0, 1);
    nt.fields[0].name = "Answer".into();
    nt.templates.truncate(1);
    col.update_notetype(nt).unwrap();
    assert_eq!(fields(&col, nid), ["b", "f"]);
    col.undo().unwrap();
    assert_eq!(col.get_notetype(ntid).unwrap().unwrap(), before);
    assert_eq!(fields(&col, nid), ["f", "b"]);
    assert_eq!(ords(&col, nid), [0, 1]);
}

#[test]
fn bad_ords_are_rejected() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields[1].ord = Some(0);
    assert!(col.update_notetype(nt).is_err());
}

#[test]
fn change_notetype_maps_fields_and_templates() {
    let (mut col, clock) = col_with_clock();
    let from = basic_reversed(&mut col);
    let to = col
        .add_notetype(Notetype {
            name: "Three".into(),
            fields: vec![field("A"), field("B"), field("C")],
            templates: vec![template("T1", "{{A}}"), template("T2", "{{B}}")],
            ..Notetype::default()
        })
        .unwrap()
        .output;
    let nid = add(&mut col, from, &["front", "back"]);
    let card2 = col
        .get_cards_of_note(nid)
        .unwrap()
        .into_iter()
        .find(|c| c.template_idx == 1)
        .unwrap()
        .id;
    let scm = col.schema_modified().unwrap();
    clock.advance_secs(10);

    // A ← Back, B ← nothing (Front dropped), C ← nothing; T1 ← Card 2, T2 ← nothing.
    col.change_notetype(ChangeNotetypeRequest {
        note_ids: vec![nid],
        old_notetype_id: from,
        new_notetype_id: to,
        new_fields: vec![Some(1), None, None],
        new_templates: Some(vec![Some(1), None]),
    })
    .unwrap();

    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.notetype_id, to);
    assert_eq!(note.fields, ["back", "", ""]);
    let cards = col.get_cards_of_note(nid).unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!((cards[0].id, cards[0].template_idx), (card2, 0));
    assert!(col.schema_modified().unwrap() > scm);

    col.undo().unwrap();
    assert_eq!(fields(&col, nid), ["front", "back"]);
    assert_eq!(ords(&col, nid), [0, 1]);
}

#[test]
fn change_notetype_rejects_notes_of_another_type() {
    let mut col = col();
    let a = basic_reversed(&mut col);
    let b = basic_reversed(&mut col);
    let nid = add(&mut col, b, &["x", "y"]);
    let err = col.change_notetype(ChangeNotetypeRequest {
        note_ids: vec![nid],
        old_notetype_id: a,
        new_notetype_id: b,
        new_fields: vec![Some(0), Some(1)],
        new_templates: None,
    });
    assert!(err.is_err());
    assert_eq!(fields(&col, nid), ["x", "y"]);
}

#[test]
fn clone_and_remove_notetype() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["f", "b"]);
    let copy = col.clone_notetype(ntid, "Copy").unwrap().output;
    let cloned = col.get_notetype(copy).unwrap().unwrap();
    assert_eq!(cloned.name, "Copy");
    assert_eq!(cloned.fields.len(), 2);
    assert_eq!(cloned.templates.len(), 2);

    col.remove_notetype(ntid).unwrap();
    assert!(col.get_notetype(ntid).unwrap().is_none());
    assert!(col.get_note(nid).unwrap().is_none());
    assert!(col.get_cards_of_note(nid).unwrap().is_empty());

    col.undo().unwrap();
    assert!(col.get_notetype(ntid).unwrap().is_some());
    assert_eq!(ords(&col, nid), [0, 1]);
}
