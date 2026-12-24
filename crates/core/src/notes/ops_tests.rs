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

// NOTE-UPDATE-LASTDECK (includes ADD-LASTDECK-WRITE): adding a note records the note type's last
// deck, the deck's last note type and the current note type (Anki rslib/src/notes/mod.rs:389-391);
// a saved note's new cards go to the note type's last deck, else Default (notes/mod.rs:432-455 ->
// notetype/cardgen.rs:243-249).

fn deck(col: &mut Collection, name: &str) -> DeckId {
    col.add_deck(name).unwrap().output
}

fn make_filtered(col: &mut Collection, name: &str) -> DeckId {
    use crate::decks::{DeckKind, FilteredDeck};
    let id = deck(col, name);
    let kind = DeckKind::Filtered(FilteredDeck {
        reschedule: true,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    });
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&kind).unwrap(), id.0],
        )
        .unwrap();
    id
}

fn config(col: &Collection, key: &str) -> Option<serde_json::Value> {
    col.get_config_json(key).unwrap()
}

fn last_deck_key(ntid: NotetypeId) -> String {
    format!("_nt_{}_lastDeck", ntid.0)
}

fn last_notetype_key(did: DeckId) -> String {
    format!("_deck_{}_lastNotetype", did.0)
}

/// `(ord, did)` of the note's cards in ord order.
fn card_decks(col: &Collection, nid: NoteId) -> Vec<(i64, i64)> {
    col.storage
        .db()
        .prepare("SELECT ord, did FROM cards WHERE nid = ?1 ORDER BY ord")
        .unwrap()
        .query_map([nid.0], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn adding_records_last_deck_last_notetype_and_current_notetype_and_undo_removes_them() {
    let mut col = col();
    let nt = basic(&mut col);
    let other = cloze(&mut col);
    let a = deck(&mut col, "A");
    // The current note type is another one, so the add must change it.
    col.transact(Op::UpdateConfig, |col| {
        col.set_config(crate::config::ConfigKey::CurrentNotetypeId, &other)
    })
    .unwrap();
    let cur_before = config(&col, "curModel");
    assert_eq!(config(&col, &last_deck_key(nt)), None);
    assert_eq!(config(&col, &last_notetype_key(a)), None);

    let mut n = note(nt, &["front", ""]);
    col.add_note(&mut n, a).unwrap();
    // Numbers, the JSON Anki writes for a `DeckId` / `NotetypeId` (serde transparent i64).
    assert_eq!(
        config(&col, &last_deck_key(nt)),
        Some(serde_json::json!(a.0))
    );
    assert_eq!(
        config(&col, &last_notetype_key(a)),
        Some(serde_json::json!(nt.0))
    );
    assert_eq!(config(&col, "curModel"), Some(serde_json::json!(nt.0)));

    col.undo().unwrap();
    assert_eq!(config(&col, &last_deck_key(nt)), None);
    assert_eq!(config(&col, &last_notetype_key(a)), None);
    assert_eq!(config(&col, "curModel"), cur_before);
}

#[test]
fn add_notes_batch_last_deck_is_the_last_note_added() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = deck(&mut col, "A");
    let b = deck(&mut col, "B");
    let mut requests = vec![
        AddNoteRequest {
            note: note(nt, &["a", ""]),
            deck_id: a,
        },
        AddNoteRequest {
            note: note(nt, &["b", ""]),
            deck_id: b,
        },
    ];
    col.add_notes(&mut requests).unwrap();
    assert_eq!(
        config(&col, &last_deck_key(nt)),
        Some(serde_json::json!(b.0))
    );
    assert_eq!(
        config(&col, &last_notetype_key(a)),
        Some(serde_json::json!(nt.0))
    );
    assert_eq!(
        config(&col, &last_notetype_key(b)),
        Some(serde_json::json!(nt.0))
    );
}

/// A note of a three-template type with cards 1 and 2 in decks A and B (no shared deck); card 3
/// is generated by filling `Extra`. The current deck is D.
fn split_note(col: &mut Collection) -> (NotetypeId, Note, DeckId, DeckId, DeckId) {
    let nt = add_notetype(
        col,
        NotetypeKind::Normal,
        &["Front", "Back", "Extra"],
        &["{{Front}}", "{{Back}}", "{{Extra}}"],
    );
    let a = deck(col, "A");
    let b = deck(col, "B");
    let d = deck(col, "D");
    let mut n = note(nt, &["f", "b", ""]);
    col.add_note(&mut n, a).unwrap();
    col.storage
        .db()
        .execute(
            "UPDATE cards SET did = ?1 WHERE nid = ?2 AND ord = 1",
            rusqlite::params![b.0, n.id.0],
        )
        .unwrap();
    col.set_current_deck(d).unwrap();
    (nt, n, a, b, d)
}

fn fill_extra(col: &mut Collection, n: &Note) -> i64 {
    let mut edited = n.clone();
    edited.fields[2] = "extra".into();
    col.update_note(&mut edited).unwrap();
    let decks = card_decks(col, n.id);
    assert_eq!(decks.len(), 3);
    decks[2].1
}

#[test]
fn update_puts_a_new_card_in_the_notetypes_last_deck_not_the_current_deck() {
    let mut col = col();
    let (nt, n, _a, _b, d) = split_note(&mut col);
    let c = deck(&mut col, "C");
    col.set_config_json(&last_deck_key(nt), serde_json::json!(c.0))
        .unwrap();
    let got = fill_extra(&mut col, &n);
    assert_ne!(got, d.0, "not the current deck");
    assert_eq!(got, c.0);
}

#[test]
fn update_without_a_last_deck_puts_a_new_card_in_default() {
    let mut col = col();
    let (nt, n, ..) = split_note(&mut col);
    col.remove_config(&last_deck_key(nt)).unwrap();
    assert_eq!(fill_extra(&mut col, &n), DeckId::DEFAULT.0);
}

#[test]
fn update_with_a_filtered_last_deck_puts_a_new_card_in_default() {
    let mut col = col();
    let (nt, n, ..) = split_note(&mut col);
    let f = make_filtered(&mut col, "F");
    col.set_config_json(&last_deck_key(nt), serde_json::json!(f.0))
        .unwrap();
    assert_eq!(fill_extra(&mut col, &n), DeckId::DEFAULT.0);
}

#[test]
fn update_keeps_a_new_card_with_its_siblings_shared_deck() {
    let mut col = col();
    let (nt, n, a, _b, _d) = split_note(&mut col);
    col.storage
        .db()
        .execute(
            "UPDATE cards SET did = ?1 WHERE nid = ?2",
            rusqlite::params![a.0, n.id.0],
        )
        .unwrap();
    let c = deck(&mut col, "C");
    col.set_config_json(&last_deck_key(nt), serde_json::json!(c.0))
        .unwrap();
    assert_eq!(fill_extra(&mut col, &n), a.0);
}

#[test]
fn update_puts_a_new_card_in_its_templates_deck_override_first() {
    let mut col = col();
    let (nt, n, ..) = split_note(&mut col);
    let o = deck(&mut col, "Override");
    let c = deck(&mut col, "C");
    let mut ntype = col.get_notetype(nt).unwrap().unwrap();
    ntype.templates[2].config.target_deck_id = Some(o);
    col.update_notetype(ntype).unwrap();
    col.set_config_json(&last_deck_key(nt), serde_json::json!(c.0))
        .unwrap();
    assert_eq!(fill_extra(&mut col, &n), o.0);
}

// NOTE-UPDATE-LAYOUT-GUARD: a save carries the field names its editor rendered; a stale
// layout is refused (Conflict) before any write, so the values never land in the wrong field.

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|&n| n.to_owned()).collect()
}

/// Edits the stored note type with `edit` and saves it through the schema op.
fn edit_notetype(col: &mut Collection, ntid: NotetypeId, edit: impl FnOnce(&mut Notetype)) {
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    edit(&mut nt);
    col.update_notetype(nt).unwrap();
}

/// Fields Front, Back → Back, Extra (same count).
fn replace_front_with_extra(nt: &mut Notetype) {
    nt.fields.remove(0);
    nt.fields.push(NoteField {
        name: "Extra".into(),
        ..NoteField::default()
    });
    // Keep both card fronts valid (each needs a field of its own).
    nt.templates[0].config.q_format = "{{Back}}".into();
    nt.templates[1].config.q_format = "{{Extra}}".into();
}

fn assert_refused_as_conflict(col: &mut Collection, stale: &Note, rendered: &[&str]) {
    let stored = col.get_note(stale.id).unwrap().unwrap();
    let undo_before = col.undo_status();
    let mut edited = stale.clone();
    edited.fields[0] = "typed in the editor".into();
    let err = col
        .update_note_checked(&mut edited, &names(rendered), None)
        .unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::Conflict, "{err:?}");
    assert_eq!(
        col.get_note(stale.id).unwrap().unwrap(),
        stored,
        "nothing written"
    );
    assert_eq!(col.undo_status(), undo_before, "no undo entry");
}

#[test]
fn checked_update_refuses_a_save_after_a_field_reorder() {
    let mut col = col();
    let nt = basic(&mut col);
    let opened = add(&mut col, note(nt, &["front", "back"]));
    edit_notetype(&mut col, nt, |nt| nt.fields.swap(0, 1));
    assert_refused_as_conflict(&mut col, &opened, &["Front", "Back"]);
}

#[test]
fn checked_update_refuses_a_save_after_a_field_rename() {
    let mut col = col();
    let nt = basic(&mut col);
    let opened = add(&mut col, note(nt, &["front", "back"]));
    edit_notetype(&mut col, nt, |nt| nt.fields[1].name = "Answer".into());
    assert_refused_as_conflict(&mut col, &opened, &["Front", "Back"]);
}

#[test]
fn checked_update_refuses_a_save_after_remove_and_add_of_the_same_count() {
    let mut col = col();
    let nt = basic(&mut col);
    let opened = add(&mut col, note(nt, &["front", "back"]));
    edit_notetype(&mut col, nt, replace_front_with_extra);
    assert_refused_as_conflict(&mut col, &opened, &["Front", "Back"]);
}

#[test]
fn checked_update_with_the_current_layout_saves_and_undoes() {
    let mut col = col();
    let nt = basic(&mut col);
    let n = add(&mut col, note(nt, &["front", "back"]));
    let mut edited = n.clone();
    edited.fields[1] = "changed".into();
    let out = col
        .update_note_checked(&mut edited, &names(&["Front", "Back"]), None)
        .unwrap();
    assert!(out.changes.notes);
    assert_eq!(col.get_note(n.id).unwrap().unwrap().fields[1], "changed");
    col.undo().unwrap();
    assert_eq!(col.get_note(n.id).unwrap().unwrap(), n);
}

#[test]
fn checked_update_saves_after_an_unrelated_notetype_edit() {
    // Template/CSS edits bump the note type's mtime; the guard compares names, not mtimes.
    let mut col = col();
    let nt = basic(&mut col);
    let opened = add(&mut col, note(nt, &["front", "back"]));
    edit_notetype(&mut col, nt, |nt| {
        nt.templates[0].config.q_format = "<b>{{Front}}</b>".into();
        nt.config.css.push_str(".card { color: red; }");
    });
    let mut edited = opened.clone();
    edited.fields[0] = "still saves".into();
    col.update_note_checked(&mut edited, &names(&["Front", "Back"]), None)
        .unwrap();
    assert_eq!(
        col.get_note(opened.id).unwrap().unwrap().fields[0],
        "still saves"
    );
}

#[test]
fn checked_update_of_a_legacy_note_with_an_extra_field_saves_through_fix_field_count() {
    // A synced/legacy note whose field count differs from its note type (before Check
    // Database): the editor sends its stored fields with the note type's current names. The
    // guard compares the layout (names) only; the count is fixed as before (extras merged into
    // the last field, like `field_count_is_fixed_like_anki`). Anki's count refusal on this
    // path is UPDATE-FIELD-COUNT-PARITY (queued).
    let mut col = col();
    let nt = basic(&mut col);
    let mut legacy = add(&mut col, note(nt, &["front", "back"]));
    legacy.fields.push("extra".into());
    col.update_note_only(&legacy).unwrap();
    let mut edited = col.get_note(legacy.id).unwrap().unwrap();
    assert_eq!(edited.fields.len(), 3, "stored with an extra field");
    edited.fields[0] = "x".into();
    col.update_note_checked(&mut edited, &names(&["Front", "Back"]), None)
        .unwrap();
    assert_eq!(
        col.get_note(legacy.id).unwrap().unwrap().fields,
        vec!["x", "backextra"]
    );
}

// NOTE-ADD-LAYOUT-GUARD: the same check for a new note typed against field names the note type
// no longer has.

/// The add is refused before any write: no note, card, tag, last-deck config or undo entry.
fn assert_add_refused_as_conflict(col: &mut Collection, ntid: NotetypeId, rendered: &[&str]) {
    let a = deck(col, "A");
    let undo_before = col.undo_status();
    let rows = |col: &Collection| {
        ["notes", "cards", "tags", "config"]
            .map(|table| count(col, &format!("SELECT count(*) FROM {table}")))
    };
    let rows_before = rows(col);
    let mut typed = note(ntid, &["front", "back"]);
    typed.tags = vec!["new-tag".into()];
    let err = col
        .add_note_checked(&mut typed, a, &names(rendered))
        .unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::Conflict, "{err:?}");
    assert_eq!(rows(col), rows_before, "nothing written");
    assert_eq!(config(col, &last_deck_key(ntid)), None);
    assert_eq!(config(col, &last_notetype_key(a)), None);
    assert_eq!(col.undo_status(), undo_before, "no undo entry");
}

#[test]
fn checked_add_refuses_after_a_field_reorder() {
    let mut col = col();
    let nt = basic(&mut col);
    edit_notetype(&mut col, nt, |nt| nt.fields.swap(0, 1));
    assert_add_refused_as_conflict(&mut col, nt, &["Front", "Back"]);
}

#[test]
fn checked_add_refuses_after_a_field_rename() {
    let mut col = col();
    let nt = basic(&mut col);
    edit_notetype(&mut col, nt, |nt| nt.fields[1].name = "Answer".into());
    assert_add_refused_as_conflict(&mut col, nt, &["Front", "Back"]);
}

#[test]
fn checked_add_refuses_after_remove_and_add_of_the_same_count() {
    let mut col = col();
    let nt = basic(&mut col);
    edit_notetype(&mut col, nt, replace_front_with_extra);
    assert_add_refused_as_conflict(&mut col, nt, &["Front", "Back"]);
}

#[test]
fn checked_add_with_the_current_layout_adds_and_undoes() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = deck(&mut col, "A");
    let mut n = note(nt, &["front", "back"]);
    let out = col
        .add_note_checked(&mut n, a, &names(&["Front", "Back"]))
        .unwrap();
    assert!(out.changes.notes);
    let stored = col.get_note(out.output).unwrap().unwrap();
    assert_eq!(stored.fields, vec!["front", "back"]);
    assert_eq!(card_decks(&col, out.output), vec![(0, a.0), (1, a.0)]);
    assert_eq!(
        config(&col, &last_deck_key(nt)),
        Some(serde_json::json!(a.0))
    );
    col.undo().unwrap();
    assert!(col.get_note(out.output).unwrap().is_none());
}

#[test]
fn checked_add_after_an_unrelated_notetype_edit() {
    let mut col = col();
    let nt = basic(&mut col);
    edit_notetype(&mut col, nt, |nt| {
        nt.templates[0].config.q_format = "<b>{{Front}}</b>".into();
        nt.config.css.push_str(".card { color: red; }");
    });
    let mut n = note(nt, &["front", "back"]);
    col.add_note_checked(&mut n, DeckId::DEFAULT, &names(&["Front", "Back"]))
        .unwrap();
    assert_eq!(count(&col, "SELECT count(*) FROM notes"), 1);
}

// NOTE-BASE: a save goes on top of what is stored now, so it undoes nobody else's change.

fn content(n: &Note) -> NoteContent {
    NoteContent {
        fields: n.fields.clone(),
        tags: n.tags.clone(),
    }
}

/// What an import, another window or a queued op writes meanwhile.
fn elsewhere(col: &mut Collection, id: NoteId, fields: &[&str], tags: &[&str]) {
    let mut n = col.get_note(id).unwrap().unwrap();
    n.fields = names(fields);
    n.tags = names(tags);
    col.update_note(&mut n).unwrap();
}

/// A Basic note as an editor opened it.
fn opened(col: &mut Collection, tags: &[&str]) -> Note {
    let nt = basic(col);
    let mut n = note(nt, &["front", "back"]);
    n.tags = names(tags);
    let n = add(col, n);
    col.get_note(n.id).unwrap().unwrap()
}

/// Saves `opened` with `edit` applied, as an editor that last read `opened`.
fn save_edit(col: &mut Collection, opened: &Note, edit: impl FnOnce(&mut Note)) -> Note {
    let mut edited = opened.clone();
    edit(&mut edited);
    col.update_note_checked(
        &mut edited,
        &names(&["Front", "Back"]),
        Some(&content(opened)),
    )
    .unwrap();
    col.get_note(opened.id).unwrap().unwrap()
}

#[test]
fn a_save_keeps_what_was_changed_elsewhere_in_other_fields_and_tags() {
    let mut col = col();
    let n = opened(&mut col, &["old", "both"]);
    elsewhere(
        &mut col,
        n.id,
        &["front", "their back"],
        &["both", "theirs"],
    );
    let got = save_edit(&mut col, &n, |n| {
        n.fields[0] = "mine".into();
        n.tags = names(&["old", "both", "own"]);
    });
    assert_eq!(got.fields, ["mine", "their back"]);
    // `old` was removed there and only kept here; `own` was added here.
    assert_eq!(got.tags, ["both", "own", "theirs"]);
    assert_eq!(
        got.checksum,
        Some(field_checksum("mine")),
        "derived columns follow the merged fields"
    );
}

#[test]
fn a_field_changed_on_both_sides_takes_the_editors_text_and_undo_is_one_step() {
    let mut col = col();
    let n = opened(&mut col, &[]);
    elsewhere(&mut col, n.id, &["their front", "their back"], &["theirs"]);
    let theirs = col.get_note(n.id).unwrap().unwrap();
    let got = save_edit(&mut col, &n, |n| n.fields[0] = "mine".into());
    assert_eq!(got.fields, ["mine", "their back"]);
    assert_eq!(got.tags, ["theirs"]);
    col.undo().unwrap();
    assert_eq!(col.get_note(n.id).unwrap().unwrap(), theirs);
}

#[test]
fn a_tag_removed_in_the_editor_goes_whatever_its_spelling() {
    let mut col = col();
    // Registered in lower case, so that is how it is stored; the editor still has what was typed.
    let mut n = opened(&mut col, &["biology", "caf\u{e9}"]);
    n.tags = names(&["Biology", "cafe\u{301}"]);
    elsewhere(
        &mut col,
        n.id,
        &["front", "back"],
        &["biology", "caf\u{e9}", "theirs"],
    );
    let got = save_edit(&mut col, &n, |n| n.tags.clear());
    assert_eq!(got.tags, ["theirs"]);
}

#[test]
fn a_tag_added_on_both_sides_is_there_once_as_registered() {
    let mut col = col();
    let n = opened(&mut col, &[]);
    elsewhere(&mut col, n.id, &["front", "back"], &["biology"]);
    let got = save_edit(&mut col, &n, |n| n.tags = names(&["BIOLOGY", "own"]));
    assert_eq!(got.tags, ["biology", "own"]);
}

#[test]
fn a_tag_renamed_elsewhere_does_not_come_back() {
    let mut col = col();
    let n = opened(&mut col, &["lang"]);
    elsewhere(&mut col, n.id, &["front", "back"], &["language"]);
    let got = save_edit(&mut col, &n, |n| n.fields[1] = "mine".into());
    assert_eq!(got.tags, ["language"]);
}

#[test]
fn a_save_with_nothing_edited_writes_nothing_over_a_change_elsewhere() {
    let mut col = col();
    let n = opened(&mut col, &["old"]);
    elsewhere(&mut col, n.id, &["their front", "their back"], &["theirs"]);
    let theirs = col.get_note(n.id).unwrap().unwrap();
    let undo = col.undo_status();
    let mut same = n.clone();
    let out = col
        .update_note_checked(&mut same, &names(&["Front", "Back"]), Some(&content(&n)))
        .unwrap();
    assert!(!out.changes.notes);
    assert_eq!(col.get_note(n.id).unwrap().unwrap(), theirs);
    assert_eq!(col.undo_status(), undo, "no undo entry");
}

#[test]
fn the_same_edit_made_elsewhere_writes_nothing() {
    let mut col = col();
    let n = opened(&mut col, &[]);
    elsewhere(&mut col, n.id, &["same", "back"], &["t"]);
    let theirs = col.get_note(n.id).unwrap().unwrap();
    let got = save_edit(&mut col, &n, |n| {
        n.fields[0] = "same".into();
        n.tags = names(&["T"]);
    });
    assert_eq!(got, theirs);
}

#[test]
fn a_note_of_another_type_by_now_is_a_conflict() {
    let mut col = col();
    let n = opened(&mut col, &[]);
    let other = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &["{{Front}}"],
    );
    let mut moved = n.clone();
    moved.notetype_id = other;
    col.update_note_only(&moved).unwrap();
    let mut edited = n.clone();
    edited.fields[0] = "mine".into();
    let err = col
        .update_note_checked(&mut edited, &names(&["Front", "Back"]), Some(&content(&n)))
        .unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::Conflict, "{err:?}");
    assert_eq!(
        col.get_note(n.id).unwrap().unwrap().fields,
        ["front", "back"]
    );
}

#[test]
fn a_note_stored_with_an_extra_field_saves_again_and_again() {
    // Its first save fixes the count in the collection; the editor goes on with what it sent.
    let mut col = col();
    let mut legacy = opened(&mut col, &[]);
    legacy.fields.push("extra".into());
    col.update_note_only(&legacy).unwrap();
    let mut read = col.get_note(legacy.id).unwrap().unwrap();
    for (typed, back) in [("one", "backextra"), ("two", "backextra")] {
        let base = content(&read);
        read.fields[0] = typed.into();
        let mut sent = read.clone();
        col.update_note_checked(&mut sent, &names(&["Front", "Back"]), Some(&base))
            .unwrap();
        assert_eq!(
            col.get_note(legacy.id).unwrap().unwrap().fields,
            [typed, back]
        );
    }
}
