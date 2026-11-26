//! Bulk operations (P06.04): each op, its OpChanges and undo. ANALYSIS §17.

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::decks::{DeckKind, FilteredDeck};
use crate::error::AppErrorKind;
use crate::ids::NotetypeId;
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn basic(col: &mut Collection) -> NotetypeId {
    let mut nt = Notetype {
        name: "Basic".into(),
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
    nt.templates[0].config.q_format = "{{Front}}".into();
    nt.templates[0].config.a_format = "{{Back}}".into();
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn note(col: &mut Collection, nt: NotetypeId, front: &str, back: &str, tags: &[&str]) -> NoteId {
    let mut note = Note {
        notetype_id: nt,
        fields: vec![front.into(), back.into()],
        tags: tags.iter().map(|t| (*t).to_owned()).collect(),
        ..Note::default()
    };
    col.add_note(&mut note, DeckId(1)).unwrap();
    note.id
}

fn get(col: &Collection, id: NoteId) -> Note {
    col.get_note(id).unwrap().unwrap()
}

fn tags(col: &Collection, id: NoteId) -> Vec<String> {
    get(col, id).tags
}

fn first_card(col: &Collection, id: NoteId) -> Card {
    let cid = col.card_ids_of_note(id).unwrap()[0];
    col.get_card(cid).unwrap().unwrap()
}

fn assert_one_undo_restores(col: &mut Collection, before: &[Note], ids: &[NoteId]) {
    col.undo().unwrap();
    for (n, &id) in before.iter().zip(ids) {
        assert_eq!(&get(col, id), n);
    }
}

#[test]
fn set_deck_moves_cards_and_undoes() {
    let mut col = col();
    let nt = basic(&mut col);
    let n = note(&mut col, nt, "a", "b", &[]);
    let target = col.add_deck("Target").unwrap().output;
    let cid = first_card(&col, n).id;
    let out = col.set_deck(&[cid, cid], target).unwrap();
    assert_eq!(out.output, 1);
    assert!(out.changes.cards && out.changes.browser_table && out.changes.study_queues);
    assert_eq!(first_card(&col, n).deck_id, target);
    // Already there: no-op.
    assert_eq!(col.set_deck(&[cid], target).unwrap().output, 0);
    col.undo().unwrap();
    assert_eq!(first_card(&col, n).deck_id, DeckId(1));
}

#[test]
fn set_deck_takes_card_out_of_filtered_deck() {
    let mut col = col();
    let nt = basic(&mut col);
    let n = note(&mut col, nt, "a", "b", &[]);
    let filtered = col.add_deck("Filtered").unwrap().output;
    let target = col.add_deck("Target").unwrap().output;
    let mut card = first_card(&col, n);
    card.ctype = CardType::Review;
    card.queue = CardQueue::Review;
    card.interval = 5;
    card.original_deck_id = DeckId(1);
    card.original_due = 42;
    card.deck_id = filtered;
    card.due = -100_000;
    col.transact(Op::SetDueDate, |col| col.update_card(&card))
        .unwrap();
    col.set_deck(&[card.id], target).unwrap();
    let after = first_card(&col, n);
    assert_eq!(after.deck_id, target);
    assert_eq!(after.original_deck_id, DeckId(0));
    assert_eq!((after.due, after.original_due), (42, 0));
    assert_eq!(after.queue, CardQueue::Review);
}

#[test]
fn set_deck_rejects_filtered_target() {
    let mut col = col();
    let nt = basic(&mut col);
    let n = note(&mut col, nt, "a", "b", &[]);
    let filtered = col.add_deck("Filtered").unwrap().output;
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
            rusqlite::params![serde_json::to_string(&kind).unwrap(), filtered.0],
        )
        .unwrap();
    let cid = first_card(&col, n).id;
    let err = col.set_deck(&[cid], filtered).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    let err = col.set_deck(&[cid], DeckId(999)).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}

#[test]
fn add_remove_clear_tags_with_undo() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = note(&mut col, nt, "a", "b", &["Keep"]);
    let b = note(&mut col, nt, "c", "d", &["keep", "lang::de"]);
    let before = [get(&col, a), get(&col, b)];

    let out = col.add_tags_to_notes(&[a, b], "new KEEP").unwrap();
    assert_eq!(out.output, 2);
    assert!(out.changes.notes && out.changes.browser_table);
    assert_eq!(tags(&col, a), ["Keep", "new"]);
    // The registry canonicalises "keep" to the first spelling, "Keep".
    assert_eq!(tags(&col, b), ["Keep", "lang::de", "new"]);
    assert_one_undo_restores(&mut col, &before, &[a, b]);

    // Removal ignores case, matches children and `*` wildcards.
    let out = col.remove_tags_from_notes(&[a, b], "KEEP lang").unwrap();
    assert_eq!(out.output, 2);
    assert!(tags(&col, a).is_empty());
    assert!(tags(&col, b).is_empty());
    assert_one_undo_restores(&mut col, &before, &[a, b]);
    col.remove_tags_from_notes(&[b], "la*").unwrap();
    assert_eq!(tags(&col, b), ["Keep"]);
    assert_one_undo_restores(&mut col, &before, &[a, b]);

    let out = col.clear_note_tags(&[a, b]).unwrap();
    assert_eq!(out.output, 2);
    assert!(tags(&col, a).is_empty() && tags(&col, b).is_empty());
    assert_one_undo_restores(&mut col, &before, &[a, b]);
}

#[test]
fn find_and_replace_tag_literal_and_regex() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = note(&mut col, nt, "a", "b", &["lang::de", "x.y"]);
    let before = [get(&col, a)];

    // Literal: the dot is not a wildcard; case-insensitive by default.
    let out = col
        .find_and_replace_tag(&[a], "X.Y", "z", false, false)
        .unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(tags(&col, a), ["lang::de", "z"]);
    assert_one_undo_restores(&mut col, &before, &[a]);

    let out = col
        .find_and_replace_tag(&[a], r"^lang::(\w+)$", "language::$1", true, true)
        .unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(tags(&col, a), ["language::de", "x.y"]);

    // match_case: no match.
    let out = col
        .find_and_replace_tag(&[a], "LANGUAGE", "q", false, true)
        .unwrap();
    assert_eq!(out.output, 0);
}

#[test]
fn toggle_mark_marks_all_unless_all_marked() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = note(&mut col, nt, "a", "b", &["marked"]);
    let b = note(&mut col, nt, "c", "d", &[]);
    let out = col.toggle_mark_notes(&[a, b]).unwrap();
    assert_eq!(out.op, Op::ToggleMark);
    assert_eq!(out.output, 1);
    assert_eq!(tags(&col, b), ["marked"]);
    let out = col.toggle_mark_notes(&[a, b]).unwrap();
    assert_eq!(out.output, 2);
    assert!(tags(&col, a).is_empty() && tags(&col, b).is_empty());
    col.undo().unwrap();
    assert_eq!(tags(&col, a), ["marked"]);
    assert_eq!(tags(&col, b), ["marked"]);
}

#[test]
fn find_and_replace_fields_regex_capture_groups() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = note(&mut col, nt, "Smith, John", "Doe, Jane", &[]);
    let b = note(&mut col, nt, "nothing", "here", &[]);
    let before = [get(&col, a), get(&col, b)];
    let out = col
        .find_and_replace(FindReplaceRequest {
            note_ids: vec![a, b],
            search: r"(\w+), (\w+)".into(),
            replacement: "$2 $1".into(),
            regex: true,
            match_case: true,
            field_name: None,
        })
        .unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(out.op, Op::FindAndReplace);
    assert!(out.changes.notes && out.changes.browser_table && out.changes.note_text);
    assert_eq!(get(&col, a).fields, ["John Smith", "Jane Doe"]);
    assert_eq!(get(&col, a).sort_field.as_deref(), Some("John Smith"));
    // One undo entry reverts the whole op.
    assert_eq!(col.undo_status().undo, Some(Op::FindAndReplace));
    assert_one_undo_restores(&mut col, &before, &[a, b]);
}

#[test]
fn find_and_replace_literal_field_and_case() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = note(&mut col, nt, "a.b A.B", "a.b", &[]);
    let req =
        |search: &str, replacement: &str, match_case, field: Option<&str>| FindReplaceRequest {
            note_ids: vec![a],
            search: search.into(),
            replacement: replacement.into(),
            regex: false,
            match_case,
            field_name: field.map(str::to_owned),
        };
    // Literal `$1` is not expanded; only Front is touched; case-insensitive.
    let out = col
        .find_and_replace(req("a.b", "$1", false, Some("Front")))
        .unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(get(&col, a).fields, ["$1 $1", "a.b"]);
    // Matching case.
    col.find_and_replace(req("A.B", "x", true, None)).unwrap();
    assert_eq!(get(&col, a).fields, ["$1 $1", "a.b"]);
    col.find_and_replace(req("a.b", "x", true, None)).unwrap();
    assert_eq!(get(&col, a).fields, ["$1 $1", "x"]);
    // Unknown field: nothing changes.
    let out = col
        .find_and_replace(req("x", "y", false, Some("Nope")))
        .unwrap();
    assert_eq!(out.output, 0);
    assert!(out.changes.is_empty());
    // Empty search replaces the whole field.
    col.find_and_replace(req("", "whole", false, Some("Back")))
        .unwrap();
    assert_eq!(get(&col, a).fields[1], "whole");
}

#[test]
fn bad_regex_is_invalid_input() {
    let mut col = col();
    let nt = basic(&mut col);
    let a = note(&mut col, nt, "a", "b", &[]);
    let err = col
        .find_and_replace(FindReplaceRequest {
            note_ids: vec![a],
            search: "(".into(),
            replacement: String::new(),
            regex: true,
            match_case: false,
            field_name: None,
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
}

#[test]
fn existing_ops_cover_flag_and_delete() {
    // Flag and delete reuse the P03.08 / P02.07 ops; check they stay single undo entries.
    let mut col = col();
    let nt = basic(&mut col);
    let a = note(&mut col, nt, "a", "b", &[]);
    let cid = first_card(&col, a).id;
    let out = col.set_card_flag(&[cid], crate::cards::Flag::Red).unwrap();
    assert!(out.changes.browser_table);
    let out = col.remove_notes(&[a]).unwrap();
    assert!(out.changes.browser_table);
    col.undo().unwrap();
    assert!(col.get_note(a).unwrap().is_some());
}
