//! Schema operation tests (P02.08, ANALYSIS §11, §23).

use super::*;
use crate::ids::{CardId, DeckId};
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
    // The draft's position of "Front", as the manager sends it (SORTFIELD-REORDER-IDX; this
    // test used to leave Front's original ord 0 here).
    nt.config.sort_field_idx = 1;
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

/// Anki re-serialises every template that parses once any field is renamed or removed
/// (mod.rs:560-608, `template_to_string`), even one that doesn't mention the field: spacing is
/// normalised and legacy `<% %>` syntax becomes `{{ }}`. (Before NOTETYPE-SAVE-VALIDATION round
/// 1, untouched templates kept their text; changed to match Anki, finding 3.)
#[test]
fn renaming_a_field_rewrites_every_template_in_standard_syntax() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates[0].config.q_format = "{{#Front}}{{text:Front}}{{/Front}} {{ Back }}".into();
    nt.templates[1].config.q_format = "{{=<% %>=}}<% Back %>".into();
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
    assert_eq!(nt.templates[1].config.q_format, "{{Back}}");
    // A rename alone is not a schema change.
    assert_eq!(col.schema_modified().unwrap(), scm);
}

/// Round 1, finding 3: the duplicate check sees the re-serialised fronts, so two fronts that
/// differ only in spacing become duplicates once a rename normalises them, as in Anki.
#[test]
fn a_rename_that_normalises_two_fronts_into_one_is_refused_as_a_duplicate() {
    let mut col = col();
    let ntid = col
        .add_notetype(Notetype {
            name: "Spaced".into(),
            fields: vec![field("Front"), field("Back"), field("Extra")],
            templates: vec![
                template("Card 1", "{{Front}}"),
                template("Card 2", "{{ Front }}"),
            ],
            ..Notetype::default()
        })
        .unwrap()
        .output;
    let before = col.get_notetype(ntid).unwrap().unwrap();
    let mut nt = before.clone();
    nt.fields[2].name = "More".into();
    let err = col.update_notetype(nt).unwrap_err();
    let details = err.details.expect("card type error details");
    assert_eq!(
        (
            details["reason"].clone(),
            details["template"].clone(),
            details["duplicateOf"].clone()
        ),
        (
            serde_json::json!("duplicate"),
            serde_json::json!(1),
            serde_json::json!(0)
        )
    );
    assert_eq!(col.get_notetype(ntid).unwrap().unwrap(), before);
}

/// Round 1, finding 2: removing the only field of a front adds the first remaining field to it
/// (Anki `add_missing_field_replacement`, mod.rs:567-574), so the save goes through.
#[test]
fn removing_basic_front_gives_the_front_the_first_remaining_field() {
    let mut col = col();
    let basic = col.stock_notetype(StockNotetypeKind::Basic).unwrap();
    let ntid = col.add_notetype(basic).unwrap().output;
    let nid = add(&mut col, ntid, &["f", "b"]);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields.remove(0);
    col.update_notetype(nt).unwrap();

    let nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(nt.templates[0].config.q_format, "{{Back}}");
    assert_eq!(
        nt.templates[0].config.a_format,
        "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}"
    );
    assert_eq!(fields(&col, nid), ["b"]);
    assert_eq!(ords(&col, nid), [0]);
}

/// Round 1, finding 2, cloze: both sides need a cloze, so each gets `{{cloze:first field}}`
/// (Anki mod.rs:567-583).
#[test]
fn removing_cloze_text_gives_both_sides_a_cloze_of_the_first_remaining_field() {
    let mut col = col();
    let cloze = col.stock_notetype(StockNotetypeKind::Cloze).unwrap();
    let ntid = col.add_notetype(cloze).unwrap().output;
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields.remove(0);
    col.update_notetype(nt).unwrap();

    let nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(nt.templates[0].config.q_format, "{{cloze:Back Extra}}");
    assert_eq!(
        nt.templates[0].config.a_format,
        "<br>\n{{Back Extra}}{{cloze:Back Extra}}"
    );
}

/// Round 1, finding 2: browser formats are renamed, repaired and re-serialised like the card
/// templates (Anki mod.rs:596-607).
#[test]
fn browser_formats_are_rewritten_and_repaired_like_the_templates() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates[0].config.q_format_browser = "{{Front}}".into();
    nt.templates[0].config.a_format_browser = "{{ Back }} {{#Front}}+{{/Front}}".into();
    nt.templates[1].config.q_format_browser = "{{ Back }}".into();
    nt.templates[1].config.q_format = "Reverse {{Back}}{{Front}}".into();
    col.update_notetype(nt).unwrap();

    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields.remove(0);
    col.update_notetype(nt).unwrap();

    let nt = col.get_notetype(ntid).unwrap().unwrap();
    let browser = |i: usize| {
        let c = &nt.templates[i].config;
        (c.q_format_browser.as_str(), c.a_format_browser.as_str())
    };
    assert_eq!(browser(0), ("{{Back}}", "{{Back}} +"));
    assert_eq!(browser(1), ("{{Back}}", ""));
}

/// Deviation from Anki (round 1, recorded in ANALYSIS §11.7): an empty browser format means
/// "use the card template", so the repair leaves it empty. Anki parses "" as an empty template
/// and appends `{{first field}}` to it, which changes the browser's question column. This pin
/// passes before and after the port; it guards the deviation.
#[test]
fn empty_browser_formats_stay_empty_when_a_field_is_removed() {
    let mut col = col();
    let cloze = col.stock_notetype(StockNotetypeKind::Cloze).unwrap();
    let ntid = col.add_notetype(cloze).unwrap().output;
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields.remove(1);
    col.update_notetype(nt).unwrap();

    let nt = col.get_notetype(ntid).unwrap().unwrap();
    let c = &nt.templates[0].config;
    assert_eq!(
        (c.q_format_browser.as_str(), c.a_format_browser.as_str()),
        ("", "")
    );
    assert_eq!(c.a_format, "{{cloze:Text}}<br>\n");
}

#[test]
fn removing_a_field_drops_its_data_and_references() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["f", "b"]);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields.remove(1);
    // Card 2's front was only {{Back}}: the same save must give it a field, or the template
    // checks refuse it (ANALYSIS §11.7; Anki refuses it too, as a duplicate of Card 1).
    nt.templates[1].config.q_format = "Reverse: {{Front}}".into();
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

/// With the field ords unchanged, a different `sort_field_idx` alone still marks the schema
/// modified (Anki `rslib/src/notetype/schemachange.rs:76-79`; SORTFIELD-SCHEMA-PARITY), and
/// every note's sfld follows the new sort field.
#[test]
fn changing_only_the_sort_field_bumps_schema_and_rewrites_sfld() {
    let (mut col, clock) = col_with_clock();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["front", "back"]);
    let scm = col.schema_modified().unwrap();
    clock.advance_secs(10);

    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.config.sort_field_idx = 1;
    col.update_notetype(nt).unwrap();

    assert!(col.schema_modified().unwrap() > scm);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.sort_field.as_deref(), Some("back"));
}

/// An out-of-range sort field is clamped to the last field on save (Anki `reposition_sort_idx`,
/// rslib/src/notetype/mod.rs:347-366). Parity correction (SORTFIELD-CLAMP-PARITY): this case
/// used to expect a clamp to 0 and no schema change; from field 0 the sort field now moves.
#[test]
fn an_out_of_range_sort_field_clamps_to_the_last_field() {
    let (mut col, clock) = col_with_clock();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["front", "back"]);
    let scm = col.schema_modified().unwrap();
    clock.advance_secs(10);

    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(nt.config.sort_field_idx, 0);
    nt.config.sort_field_idx = 9;
    col.update_notetype(nt).unwrap();

    assert!(col.schema_modified().unwrap() > scm);
    let nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(nt.config.sort_field_idx, 1);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.sort_field.as_deref(), Some("back"));
}

/// The old intent of the test above: on a type whose sort field is already the last field, an
/// out-of-range index clamps to that same field, so nothing moved and the schema is untouched.
#[test]
fn an_out_of_range_sort_field_that_clamps_to_the_same_field_is_not_a_schema_change() {
    let (mut col, clock) = col_with_clock();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["front", "back"]);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.config.sort_field_idx = 1;
    col.update_notetype(nt).unwrap();
    clock.advance_secs(10);
    let scm = col.schema_modified().unwrap();
    clock.advance_secs(10);

    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.config.sort_field_idx = 9;
    col.update_notetype(nt).unwrap();

    assert_eq!(col.schema_modified().unwrap(), scm);
    let nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(nt.config.sort_field_idx, 1);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.sort_field.as_deref(), Some("back"));
}

/// SORTFIELD-REORDER-IDX: `update_notetype` reads `sort_field_idx` as a position in the incoming
/// draft, as the note types manager sends it (`reorderFields`, `removeField` and the sort-field
/// switch in app/src/features/notetypes). Each case saves a draft shaped like that payload: saved
/// fields keep their `ord`, a new field has none.
fn save_draft(edit: impl FnOnce(&mut Notetype)) -> (Collection, NotetypeId, NoteId) {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["front", "back"]);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    edit(&mut nt);
    col.update_notetype(nt).unwrap();
    (col, ntid, nid)
}

fn sort_state(col: &Collection, ntid: NotetypeId, nid: NoteId) -> (u32, Option<String>) {
    let nt = col.get_notetype(ntid).unwrap().unwrap();
    let note = col.get_note(nid).unwrap().unwrap();
    (nt.config.sort_field_idx, note.sort_field)
}

/// (a) Moving Back above Front: the manager keeps the sort field on Front, now position 1.
#[test]
fn reveals_bug_a_plain_reorder_moves_the_sort_field_to_another_field() {
    let (col, ntid, nid) = save_draft(|nt| {
        nt.fields.swap(0, 1);
        nt.config.sort_field_idx = 1;
    });
    assert_eq!(sort_state(&col, ntid, nid), (1, Some("front".into())));
}

/// (b) A new field picked as the sort field in the same draft has no `ord` to name it by.
#[test]
fn reveals_bug_a_new_field_picked_as_sort_field_falls_back_to_the_first() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    let nid = add(&mut col, ntid, &["front", "back"]);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.fields.push(field("Extra"));
    nt.config.sort_field_idx = 2;
    col.update_notetype(nt).unwrap();
    let mut note = col.get_note(nid).unwrap().unwrap();
    note.fields[2] = "extra".into();
    col.update_note(&mut note).unwrap();
    assert_eq!(sort_state(&col, ntid, nid), (2, Some("extra".into())));
}

/// (c) Reorder and pick another existing field: Back, now at position 0.
#[test]
fn reveals_bug_a_reorder_plus_new_pick_sorts_by_the_wrong_field() {
    let (col, ntid, nid) = save_draft(|nt| {
        nt.fields.swap(0, 1);
        nt.config.sort_field_idx = 0;
    });
    assert_eq!(sort_state(&col, ntid, nid), (0, Some("back".into())));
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
    let mut three = Notetype {
        name: "Three".into(),
        fields: vec![field("A"), field("B"), field("C")],
        templates: vec![template("T1", "{{A}}"), template("T2", "{{B}}")],
        ..Notetype::default()
    };
    // The helper's back names {{Back}}, which "Three" doesn't have (template checks, §11.7).
    for t in &mut three.templates {
        t.config.a_format = "{{FrontSide}}<hr id=answer>{{C}}".into();
    }
    let to = col.add_notetype(three).unwrap().output;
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
        current_schema: col.schema_modified().unwrap(),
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
        current_schema: col.schema_modified().unwrap(),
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

// NOTETYPE-LAST-STOCK: after a removal Anki re-adds stock Basic when no note type is left and
// always resets the current note type to `get_all_notetype_names()[0]`
// (rslib/src/notetype/mod.rs:806-812). NOTETYPE-FIRST-BY-NAME: that is the first by NAME
// (unicase), not by id: storage/notetype/get_notetype_names.sql has no ORDER BY and SQLite
// answers it from the covering index idx_notetypes_name (storage/upgrades/schema15_upgrade.sql:27).
// Real Anki 26.09.4 (cached package; also seen on 26.11) on 2026-12-16, types added as Zeta,
// Alpha, Mid: the query returns Alpha, Mid,
// Zeta ('SCAN notetypes USING COVERING INDEX idx_notetypes_name'), and removing the current Mid
// sets curModel to Alpha.

/// A collection without the stock note types, then the named types added in this order (so in
/// ascending id order).
fn col_with_only(names: &[&str]) -> (Collection, Vec<NotetypeId>) {
    let mut col = col();
    col.remove_all_notetypes_for_test().unwrap();
    let ids = names
        .iter()
        .map(|name| {
            let nt = Notetype {
                name: (*name).into(),
                fields: vec![field("Front"), field("Back")],
                templates: vec![template("Card 1", "{{Front}}")],
                ..Notetype::default()
            };
            col.add_notetype(nt).unwrap().output
        })
        .collect::<Vec<_>>();
    (col, ids)
}

fn set_current(col: &Collection, id: NotetypeId) {
    col.storage
        .set_config_text("curModel", &id.0.to_string(), Usn(0), TimestampSecs(0))
        .unwrap();
}

/// Name, field names, template (name, front, back), CSS.
type Shape = (String, Vec<String>, Vec<(String, String, String)>, String);

/// What makes a type "stock Basic".
fn shape(nt: &Notetype) -> Shape {
    (
        nt.name.clone(),
        nt.fields.iter().map(|f| f.name.clone()).collect(),
        nt.templates
            .iter()
            .map(|t| {
                (
                    t.name.clone(),
                    t.config.q_format.clone(),
                    t.config.a_format.clone(),
                )
            })
            .collect(),
        nt.config.css.clone(),
    )
}

fn all_ids(col: &Collection) -> Vec<NotetypeId> {
    let mut ids: Vec<_> = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .map(|n| n.id)
        .collect();
    ids.sort();
    ids
}

#[test]
fn removing_the_last_notetype_adds_stock_basic_and_makes_it_current() {
    let (mut col, ids) = col_with_only(&["Only"]);
    let only = ids[0];
    set_current(&col, only);
    let out = col.remove_notetype(only).unwrap();

    let left = all_ids(&col);
    assert_eq!(left.len(), 1, "one note type left: {left:?}");
    let stock = col.get_notetype(left[0]).unwrap().unwrap();
    let expected = col.stock_notetype(StockNotetypeKind::Basic).unwrap();
    assert_eq!(shape(&stock), shape(&expected));
    assert_eq!(col.current_notetype_id().unwrap(), Some(stock.id));
    assert!(out.changes.notetypes, "changes: {:?}", out.changes);
    assert!(out.changes.config, "changes: {:?}", out.changes);
}

#[test]
fn undo_of_removing_the_last_notetype_restores_it_and_drops_stock_basic() {
    let (mut col, ids) = col_with_only(&["Only"]);
    let only = ids[0];
    let nid = add(&mut col, only, &["f", "b"]);
    set_current(&col, only);
    let aux = format!("_nt_{}_lastDeck", only.0);
    col.storage
        .set_config_text(&aux, "1", Usn(0), TimestampSecs(0))
        .unwrap();
    col.remove_notetype(only).unwrap();
    assert_ne!(all_ids(&col), vec![only]);

    col.undo().unwrap();
    assert_eq!(all_ids(&col), vec![only]);
    assert_eq!(fields(&col, nid), ["f", "b"]);
    assert_eq!(ords(&col, nid), [0]);
    assert_eq!(col.current_notetype_id().unwrap(), Some(only));
    assert_eq!(
        col.storage.get_config_text(&aux).unwrap().as_deref(),
        Some("1")
    );
}

#[test]
fn removing_a_non_current_notetype_resets_current_to_the_first_by_name() {
    let (mut col, ids) = col_with_only(&["Zeta", "Alpha", "Mid"]);
    assert!(ids[0] < ids[1] && ids[1] < ids[2]);
    set_current(&col, ids[0]);
    col.remove_notetype(ids[2]).unwrap();
    // Left: Zeta (lowest id) and Alpha; the first by name is Alpha.
    assert_eq!(col.current_notetype_id().unwrap(), Some(ids[1]));
}

#[test]
fn removing_the_current_notetype_picks_the_first_by_name_not_by_id() {
    let (mut col, ids) = col_with_only(&["Zeta", "Alpha", "Mid"]);
    set_current(&col, ids[2]);
    col.remove_notetype(ids[2]).unwrap();
    // By id it would be "Zeta" (ids[0]); real Anki gives "Alpha" (see the note above).
    assert_eq!(col.current_notetype_id().unwrap(), Some(ids[1]));
}

#[test]
fn the_first_by_name_ignores_case() {
    // The column is COLLATE unicase (0001_initial.sql), as the reference's
    // (schema15_upgrade.sql:22), so "alpha" sorts before "Beta" and "ZETA".
    let (mut col, ids) = col_with_only(&["ZETA", "Beta", "alpha", "Mid"]);
    set_current(&col, ids[3]);
    col.remove_notetype(ids[3]).unwrap();
    assert_eq!(col.current_notetype_id().unwrap(), Some(ids[2]));
}

// NOTE-UPDATE-LASTDECK: the user ops' new cards. Saving a note type passes no target deck, so they
// go to Default (Anki rslib/src/notetype/schemachange.rs:158-161 -> notetype/cardgen.rs:269-290,
// `None` at :286); changing the note type uses the new type's last deck, else Default
// (notetypechange.rs:265-266). Neither uses the current deck.

fn deck(col: &mut Collection, name: &str) -> DeckId {
    col.add_deck(name).unwrap().output
}

fn card_deck(col: &Collection, nid: NoteId, ord: u16) -> DeckId {
    col.get_cards_of_note(nid)
        .unwrap()
        .into_iter()
        .find(|c| c.template_idx == ord)
        .unwrap()
        .deck_id
}

#[test]
fn saving_a_notetype_puts_generated_cards_in_default_not_the_current_deck() {
    let mut col = col();
    let ntid = basic_reversed(&mut col);
    // Back is empty, so the note has card 1 only (in Default).
    let nid = add(&mut col, ntid, &["f", ""]);
    let a = deck(&mut col, "A");
    let current = deck(&mut col, "Current");
    col.set_current_deck(current).unwrap();
    let last = deck(&mut col, "Last");
    col.set_config_json(
        &format!("_nt_{}_lastDeck", ntid.0),
        serde_json::json!(last.0),
    )
    .unwrap();
    // Card 3 joins card 1 in Default (their shared deck); moved to A, the two share no deck, so
    // card 4 has no shared deck to follow.
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates.push(template("Card 3", "{{Front}}!"));
    col.update_notetype(nt).unwrap();
    assert_eq!(ords(&col, nid), [0, 2]);
    let card3 = col
        .get_cards_of_note(nid)
        .unwrap()
        .into_iter()
        .find(|c| c.template_idx == 2)
        .unwrap()
        .id;
    col.set_deck(&[card3], a).unwrap();
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates.push(template("Card 4", "{{Front}}?"));
    col.update_notetype(nt).unwrap();
    assert_eq!(ords(&col, nid), [0, 2, 3]);
    assert_eq!(card_deck(&col, nid, 3), DeckId::DEFAULT);
}

fn change_to_basic_reversed(col: &mut Collection) -> (NotetypeId, NotetypeId, NoteId) {
    let from = basic_reversed(col);
    let to = basic_reversed(col);
    // The change maps no old card to a new one, so both are deleted and card generation gives
    // the note new ones, with no sibling deck to follow.
    let nid = add(col, from, &["f", "b"]);
    let current = deck(col, "Current");
    col.set_current_deck(current).unwrap();
    (from, to, nid)
}

fn change(col: &mut Collection, from: NotetypeId, to: NotetypeId, nid: NoteId) {
    col.change_notetype(ChangeNotetypeRequest {
        current_schema: col.schema_modified().unwrap(),
        note_ids: vec![nid],
        old_notetype_id: from,
        new_notetype_id: to,
        new_fields: vec![Some(0), Some(1)],
        new_templates: Some(vec![None, None]),
    })
    .unwrap();
}

#[test]
fn changing_the_notetype_puts_new_cards_in_the_new_types_last_deck() {
    let mut col = col();
    let (from, to, nid) = change_to_basic_reversed(&mut col);
    let last = deck(&mut col, "Last");
    col.set_config_json(&format!("_nt_{}_lastDeck", to.0), serde_json::json!(last.0))
        .unwrap();
    change(&mut col, from, to, nid);
    assert_eq!(ords(&col, nid), [0, 1]);
    assert_eq!(card_deck(&col, nid, 0), last);
    assert_eq!(card_deck(&col, nid, 1), last);
}

#[test]
fn changing_the_notetype_without_a_last_deck_puts_new_cards_in_default() {
    let mut col = col();
    let (from, to, nid) = change_to_basic_reversed(&mut col);
    col.remove_config(&format!("_nt_{}_lastDeck", to.0))
        .unwrap();
    change(&mut col, from, to, nid);
    assert_eq!(ords(&col, nid), [0, 1]);
    assert_eq!(card_deck(&col, nid, 0), DeckId::DEFAULT);
    assert_eq!(card_deck(&col, nid, 1), DeckId::DEFAULT);
}

// NOTETYPE-SAFE: a draft loaded before the stored note type changed (undo, another window) must
// not be saved over it, and cards without a card type outlive card type edits.

/// "ABC": fields A, B, C, card types per field; one note a/b/c.
fn abc(col: &mut Collection, clock: &FixedClock) -> (NotetypeId, NoteId) {
    let mut nt = Notetype {
        name: "ABC".into(),
        fields: vec![field("A"), field("B"), field("C")],
        templates: ["A", "B", "C"]
            .map(|f| template(&format!("Card {f}"), &format!("{f}: {{{{{f}}}}}")))
            .into(),
        ..Notetype::default()
    };
    for t in &mut nt.templates {
        t.config.a_format = "{{FrontSide}}".into();
    }
    let ntid = col.add_notetype(nt).unwrap().output;
    let nid = add(col, ntid, &["a", "b", "c"]);
    clock.advance_secs(10);
    (ntid, nid)
}

/// Saves `edit`, loads the note type again as the manager does, undoes the save, then saves a
/// CSS tweak made on that loaded copy.
fn save_css_after_undo(edit: impl FnOnce(&mut Notetype)) {
    let (mut col, clock) = col_with_clock();
    let (ntid, nid) = abc(&mut col, &clock);
    let before = col.get_notetype(ntid).unwrap().unwrap();
    let mut nt = before.clone();
    edit(&mut nt);
    col.update_notetype(nt).unwrap();
    let mut loaded = col.get_notetype(ntid).unwrap().unwrap();
    clock.advance_secs(10);
    col.undo().unwrap();

    loaded.config.css.push_str("/* tweak */");
    let saved = col.update_notetype(loaded);
    assert_eq!(
        (fields(&col, nid).join(" "), ords(&col, nid)),
        ("a b c".into(), vec![0, 1, 2])
    );
    let err = saved.unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::Conflict);
    assert_eq!(err.details.unwrap()["code"], "notetypeChanged");
    assert_eq!(col.get_notetype(ntid).unwrap().unwrap(), before);
}

#[test]
fn reveals_bug_a_draft_loaded_before_undo_shifts_the_fields() {
    save_css_after_undo(|nt| drop(nt.fields.remove(0)));
}

/// The stored fields the draft still names line up here; only the last one would go.
#[test]
fn reveals_bug_a_draft_loaded_before_undo_drops_the_last_field() {
    save_css_after_undo(|nt| drop(nt.fields.pop()));
}

#[test]
fn reveals_bug_a_draft_loaded_before_undo_deletes_a_card_types_cards() {
    save_css_after_undo(|nt| drop(nt.templates.pop()));
}

/// Gives the note a reviewed card at ord 3, one past the three card types, as an `.apkg` import
/// can (ANALYSIS §20.1, orphan cards).
fn orphan(col: &mut Collection, nid: NoteId) -> CardId {
    let mut card = col.get_cards_of_note(nid).unwrap().remove(0);
    card.id = CardId(0);
    card.template_idx = 3;
    card.reps = 7;
    col.add_card(&mut card).unwrap();
    card.id
}

fn ord_and_reps(col: &Collection, nid: NoteId, cid: CardId) -> Option<(u16, u32)> {
    let cards = col.get_cards_of_note(nid).unwrap();
    let card = cards.into_iter().find(|c| c.id == cid)?;
    Some((card.template_idx, card.reps))
}

/// Anki removes only cards of ords `0..previous_len` (rslib/src/notetype/schemachange.rs:37),
/// so the card keeps its history and becomes the added card type's.
#[test]
fn reveals_bug_adding_a_card_type_deletes_a_card_without_one() {
    let (mut col, clock) = col_with_clock();
    let (ntid, nid) = abc(&mut col, &clock);
    let cid = orphan(&mut col, nid);
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    let mut added = template("Card 4", "{{A}} {{B}}");
    added.config.a_format = "{{FrontSide}}".into();
    nt.templates.push(added);
    assert_eq!(col.notetype_update_card_removals(&nt).unwrap(), 0);
    col.update_notetype(nt).unwrap();
    assert_eq!(ord_and_reps(&col, nid, cid), Some((3, 7)));
    assert_eq!(ords(&col, nid), [0, 1, 2, 3]);
}

#[test]
fn reveals_bug_reordering_or_removing_card_types_deletes_a_card_without_one() {
    for remove in [false, true] {
        let (mut col, clock) = col_with_clock();
        let (ntid, nid) = abc(&mut col, &clock);
        let cid = orphan(&mut col, nid);
        let mut nt = col.get_notetype(ntid).unwrap().unwrap();
        if remove {
            nt.templates.remove(0);
        } else {
            nt.templates.swap(0, 1);
        }
        let counted = col.notetype_update_card_removals(&nt).unwrap();
        assert_eq!(counted, u32::from(remove));
        col.update_notetype(nt).unwrap();
        assert_eq!(ord_and_reps(&col, nid, cid), Some((3, 7)), "{remove}");
    }
}

/// Changes a note of "From" (Front, Back; Forward, Reverse) to a type with these names, with the
/// default mapping: its fields after, and the new ords of the old cards that are left.
fn change_by_default(new_fields: &[&str], new_templates: &[&str]) -> (Vec<String>, Vec<u16>) {
    let mut col = col();
    let make = |name: &str, fields: &[&str], templates: &[&str]| Notetype {
        name: name.into(),
        fields: fields.iter().map(|f| field(f)).collect(),
        templates: templates
            .iter()
            .enumerate()
            .map(|(i, t)| {
                let mut t = template(t, &format!("{i} {{{{{}}}}}", fields[0]));
                t.config.a_format = "{{FrontSide}}".into();
                t
            })
            .collect(),
        ..Notetype::default()
    };
    let from = col
        .add_notetype(make("From", &["Front", "Back"], &["Forward", "Reverse"]))
        .unwrap()
        .output;
    let to = col
        .add_notetype(make("To", new_fields, new_templates))
        .unwrap()
        .output;
    let nid = add(&mut col, from, &["front", "back"]);
    let before = col.get_cards_of_note(nid).unwrap();
    let defaults = col.notetype_change_defaults(from, to).unwrap();
    col.change_notetype(ChangeNotetypeRequest {
        current_schema: defaults.current_schema,
        note_ids: vec![nid],
        old_notetype_id: from,
        new_notetype_id: to,
        new_fields: defaults.new_fields,
        new_templates: defaults.new_templates,
    })
    .unwrap();
    let after = col.get_cards_of_note(nid).unwrap();
    // Where the old Forward and Reverse cards are now.
    let ords = before
        .iter()
        .filter_map(|old| after.iter().find(|c| c.id == old.id))
        .map(|c| c.template_idx)
        .collect();
    (fields(&col, nid), ords)
}

/// Anki rslib/src/notetype/notetypechange.rs:122-210.
#[test]
fn change_defaults_match_by_name_then_fill_the_gaps_in_order() {
    let swapped = change_by_default(&["Back", "Front"], &["Reverse", "Forward"]);
    assert_eq!(swapped, (vec!["back".into(), "front".into()], vec![1, 0]));
    // "New" comes first but Back is taken by name, so it gets the unused Front.
    let gap = change_by_default(&["New", "Back", "Third"], &["New", "Forward"]);
    assert_eq!(
        gap,
        (
            vec!["front".into(), "back".into(), String::new()],
            vec![1, 0]
        )
    );
    // Names compare exactly, as Anki's map keys do: "back" isn't "Back".
    let case = change_by_default(&["back", "x"], &["Forward"]);
    assert_eq!(case, (vec!["front".into(), "back".into()], vec![0]));
}

#[test]
fn change_defaults_leave_card_types_out_when_either_side_is_cloze() {
    let col = col();
    let id = |kind| {
        let name = col.stock_notetype(kind).unwrap().name;
        col.get_notetype_by_name(&name).unwrap().unwrap().id
    };
    let (basic, cloze) = (id(StockNotetypeKind::Basic), id(StockNotetypeKind::Cloze));
    let to = col.notetype_change_defaults(basic, cloze).unwrap();
    // Front, Back to Text, Back Extra: no name in common, so in order.
    assert_eq!(to.new_fields, [Some(0), Some(1)]);
    assert_eq!(to.new_templates, None);
    let from = col.notetype_change_defaults(cloze, basic).unwrap();
    assert_eq!(from.new_templates, None);
    let same = col.notetype_change_defaults(basic, basic).unwrap();
    assert_eq!(same.new_templates, Some(vec![Some(0)]));
}

// NOTETYPE-SAFE: Change Note Type's mapping names positions in the layout it was made for, and
// cards without a card type outlive it.

/// The default mapping from "ABC" to a copy of it, as the dialog holds it.
fn change_request(
    col: &mut Collection,
    ntid: NotetypeId,
    nid: NoteId,
    to: NotetypeId,
) -> ChangeNotetypeRequest {
    let defaults = col.notetype_change_defaults(ntid, to).unwrap();
    ChangeNotetypeRequest {
        current_schema: defaults.current_schema,
        note_ids: vec![nid],
        old_notetype_id: ntid,
        new_notetype_id: to,
        new_fields: defaults.new_fields,
        new_templates: defaults.new_templates,
    }
}

fn swap_first_fields(col: &mut Collection, id: NotetypeId) {
    let mut nt = col.get_notetype(id).unwrap().unwrap();
    nt.fields.swap(0, 1);
    col.update_notetype(nt).unwrap();
}

/// Confirms a mapping after the fields of the source or target type moved. Anki refuses it
/// ("schema changed", rslib/src/notetype/notetypechange.rs:216-219).
fn confirm_a_stale_mapping(swap_target: bool) {
    let (mut col, clock) = col_with_clock();
    let (from, nid) = abc(&mut col, &clock);
    let to = col.clone_notetype(from, "Copy").unwrap().output;
    let request = change_request(&mut col, from, nid, to);
    clock.advance_secs(10);
    swap_first_fields(&mut col, if swap_target { to } else { from });
    let before = fields(&col, nid);
    let changed = col.change_notetype(request);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!((note.notetype_id, &note.fields), (from, &before));
    let err = changed.unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::Conflict);
    assert_eq!(err.details.unwrap()["code"], "notetypeChanged");
    // A mapping made for what is stored now goes through.
    let request = change_request(&mut col, from, nid, to);
    col.change_notetype(request).unwrap();
}

#[test]
fn reveals_bug_change_notetype_applies_a_mapping_of_an_older_source_layout() {
    confirm_a_stale_mapping(false);
}

#[test]
fn reveals_bug_change_notetype_applies_a_mapping_of_an_older_target_layout() {
    confirm_a_stale_mapping(true);
}

/// The mapping was made while the fields were swapped; undo swaps them back.
#[test]
fn reveals_bug_change_notetype_applies_a_mapping_made_before_undo() {
    let (mut col, clock) = col_with_clock();
    let (from, nid) = abc(&mut col, &clock);
    let to = col.clone_notetype(from, "Copy").unwrap().output;
    clock.advance_secs(10);
    swap_first_fields(&mut col, from);
    let request = change_request(&mut col, from, nid, to);
    col.undo().unwrap();
    let changed = col.change_notetype(request);
    assert_eq!(fields(&col, nid), ["a", "b", "c"]);
    assert_eq!(
        changed.unwrap_err().kind,
        crate::error::AppErrorKind::Conflict
    );
}

/// Anki's `TemplateMap.removed` covers only `0..old_template_count`
/// (rslib/src/notetype/notetypechange.rs:64-66), so the card keeps its ord and history, whether
/// card types move, go, or the new type has one more at its ord.
#[test]
fn reveals_bug_change_notetype_deletes_a_card_without_a_card_type() {
    for map in [
        vec![Some(0), Some(1), Some(2)],
        vec![Some(1), Some(0), None],
        vec![Some(0), Some(1), Some(2), None],
    ] {
        let (mut col, clock) = col_with_clock();
        let (from, nid) = abc(&mut col, &clock);
        let cid = orphan(&mut col, nid);
        let mut target = col.get_notetype(from).unwrap().unwrap();
        target.id = NotetypeId(0);
        target.name = "Target".into();
        if map.len() == 4 {
            let mut added = template("Card 4", "{{A}} {{B}}");
            added.config.a_format = "{{FrontSide}}".into();
            target.templates.push(added);
        }
        let to = col.add_notetype(target).unwrap().output;
        let stored = col.get_card(cid).unwrap().unwrap();
        clock.advance_secs(10);
        let mut request = change_request(&mut col, from, nid, to);
        request.new_templates = Some(map.clone());
        col.change_notetype(request).unwrap();
        assert_eq!(ord_and_reps(&col, nid, cid), Some((3, 7)), "{map:?}");
        assert_eq!(ords(&col, nid), [0, 1, 2, 3], "{map:?}");
        // Not rewritten: Anki touches only the remapped cards.
        assert_eq!(col.get_card(cid).unwrap().unwrap(), stored, "{map:?}");
    }
}
