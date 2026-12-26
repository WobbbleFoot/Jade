//! Undo/redo and change-set tests (P01.10, ADR-0003, ANALYSIS §21).
//!
//! Round trips compare a dump of every data table: undo must restore rows byte-for-byte (only
//! `col.mod` moves forward, since undo itself is a modification), redo must restore the op's
//! result. `op_changes_invariant_*` tests feed gate G5.

use rusqlite::types::Value;

use super::UNDO_LIMIT;
use crate::cards::Card;
use crate::collection::Collection;
use crate::decks::{NativeDeckName, RemoveDeckCards};
use crate::error::{AppError, AppErrorKind, Result};
use crate::ids::{CardId, DeckConfigId, DeckId, NoteId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::{Op, OpChanges, OpOutput, UndoStatus};
use crate::revlog::RevlogEntry;
use crate::storage::Table;
use crate::time::FixedClock;

// 2024-03-10T15:30:00Z
const NOW: i64 = 1_710_084_600;
const COL_MOD: usize = 2;

type Dump = Vec<(&'static str, Vec<Vec<Value>>)>;

fn col() -> Collection {
    col_with_clock().0
}

fn col_with_clock() -> (Collection, FixedClock) {
    let clock = FixedClock::at_secs(NOW);
    (Collection::new_in_memory(clock.clone()).unwrap(), clock)
}

/// Every row of every data table, ordered by primary key; `col.mod` masked.
fn dump(col: &Collection) -> Dump {
    Table::ALL
        .iter()
        .map(|&table| {
            let width = table.columns().len();
            let order = (1..=table.key_len())
                .map(|i| i.to_string())
                .collect::<Vec<_>>()
                .join(", ");
            let mut stmt = col
                .storage
                .db()
                .prepare(&format!("SELECT * FROM {} ORDER BY {order}", table.name()))
                .unwrap();
            let mut rows: Vec<Vec<Value>> = stmt
                .query_map([], |r| (0..width).map(|i| r.get::<_, Value>(i)).collect())
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap();
            if table == Table::Col {
                for row in &mut rows {
                    row[COL_MOD] = Value::Null;
                }
            }
            (table.name(), rows)
        })
        .collect()
}

/// Runs `op`, then checks undo → before, redo → after, undo → before again (byte-for-byte),
/// and that each step reports the op and non-empty changes.
fn assert_round_trip<T>(col: &mut Collection, op: impl FnOnce(&mut Collection) -> OpOutput<T>) {
    let before = dump(col);
    let out = op(col);
    assert!(!out.changes.is_empty(), "{:?} reported no changes", out.op);
    let after = dump(col);
    assert_ne!(before, after, "{:?} changed nothing", out.op);
    assert_eq!(col.undo_status().undo, Some(out.op.clone()));

    let undone = col.undo().unwrap();
    assert_eq!(undone.op, out.op);
    assert!(undone.changes.mtime);
    assert_eq!(dump(col), before, "undo of {:?}", out.op);
    assert_eq!(col.undo_status().redo, Some(out.op.clone()));

    let redone = col.redo().unwrap();
    assert_eq!(redone.op, out.op);
    assert_eq!(dump(col), after, "redo of {:?}", out.op);

    col.undo().unwrap();
    assert_eq!(dump(col), before, "second undo of {:?}", out.op);
    col.redo().unwrap();
}

fn basic_notetype() -> Notetype {
    Notetype {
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
    }
}

fn add_notetype(col: &mut Collection) -> NotetypeId {
    let mut nt = basic_notetype();
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn new_note(ntid: NotetypeId, front: &str, tags: &[&str]) -> Note {
    Note {
        notetype_id: ntid,
        fields: vec![front.into(), "back".into()],
        tags: tags.iter().map(|t| (*t).to_owned()).collect(),
        ..Note::default()
    }
}

/// A note with one card in `deck`.
fn add_note_with_card(col: &mut Collection, ntid: NotetypeId, deck: DeckId) -> (NoteId, CardId) {
    let mut note = new_note(ntid, "front", &["tag"]);
    let mut card = Card {
        deck_id: deck,
        due: 1,
        ..Card::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        col.register_tags(&note.tags)?;
        card.note_id = note.id;
        col.add_card(&mut card)
    })
    .unwrap();
    (note.id, card.id)
}

#[test]
fn config_ops_undo_and_redo_byte_for_byte() {
    let mut col = col();
    assert_round_trip(&mut col, |col| {
        col.set_config_json("x", serde_json::json!({"a": 1}))
            .unwrap()
    });
    assert_round_trip(&mut col, |col| {
        col.set_config_json("x", serde_json::json!([2])).unwrap()
    });
    assert_round_trip(&mut col, |col| col.remove_config("x").unwrap());
    assert_round_trip(&mut col, |col| {
        col.set_config_json("collapseTime", serde_json::json!(60))
            .unwrap()
    });
}

#[test]
fn deck_ops_undo_and_redo_byte_for_byte() {
    let mut col = col();
    assert_round_trip(&mut col, |col| col.add_deck("Spanish::Verbs").unwrap());
    let verbs = col.get_deck_by_name("Spanish::Verbs").unwrap().unwrap().id;
    let spanish = col.get_deck_by_name("Spanish").unwrap().unwrap().id;
    assert_round_trip(&mut col, |col| col.rename_deck(spanish, "Español").unwrap());
    assert_round_trip(&mut col, |col| col.reparent_decks(&[verbs], None).unwrap());
    assert_round_trip(&mut col, |col| col.set_current_deck(verbs).unwrap());
    assert_round_trip(&mut col, |col| {
        col.set_deck_collapsed(spanish, true, false).unwrap()
    });
    let ntid = add_notetype(&mut col);
    add_note_with_card(&mut col, ntid, verbs);
    assert_round_trip(&mut col, |col| {
        col.remove_decks(&[verbs], RemoveDeckCards::Delete).unwrap()
    });
}

#[test]
fn preset_ops_undo_and_redo_byte_for_byte_including_col_scm() {
    let (mut col, clock) = col_with_clock();
    assert_round_trip(&mut col, |col| col.add_deck_config("Fast", None).unwrap());
    let id = col
        .get_deck_configs()
        .unwrap()
        .into_iter()
        .map(|c| c.config.id)
        .find(|&id| id != DeckConfigId::DEFAULT)
        .unwrap();
    let mut preset = col.get_deck_config(id).unwrap().unwrap();
    preset.inner.new_per_day = 99;
    assert_round_trip(&mut col, |col| col.update_deck_config(preset).unwrap());

    // Point a deck at the preset, then remove it: the deck moves back to preset 1 and
    // `col.scm` is bumped (Anki parity); undo restores both.
    let deck = col.add_deck("Uses Fast").unwrap().output;
    let mut d = col.get_deck(deck).unwrap().unwrap();
    if let crate::decks::DeckKind::Normal(normal) = &mut d.kind {
        normal.config_id = id;
    }
    col.update_deck(d).unwrap();
    let scm = col.schema_modified().unwrap();
    clock.advance_secs(10);
    let out = col.remove_deck_config(id).unwrap();
    assert!(col.schema_modified().unwrap() > scm);
    col.undo().unwrap();
    assert_eq!(col.schema_modified().unwrap(), scm);
    col.redo().unwrap();
    assert!(col.schema_modified().unwrap() > scm);
    col.undo().unwrap();
    assert_round_trip(&mut col, |col| col.remove_deck_config(id).unwrap());
    assert_eq!(out.op, Op::RemoveDeckConfig);
}

#[test]
fn notetype_note_card_tag_and_revlog_writes_undo_byte_for_byte() {
    let mut col = col();
    // Note type rows (notetypes + fields + templates).
    let mut nt = basic_notetype();
    assert_round_trip(&mut col, |col| {
        col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
            .unwrap()
    });
    let mut stored = col.get_notetype(nt.id).unwrap().unwrap();
    stored.fields[1].name = "Answer".into();
    assert_round_trip(&mut col, |col| {
        col.transact(Op::UpdateNotetype, |col| col.update_notetype_inner(&stored))
            .unwrap()
    });

    // Note + card + tag registry.
    let mut note = new_note(nt.id, "hello", &["greeting"]);
    let mut card = Card {
        deck_id: DeckId::DEFAULT,
        due: 1,
        ..Card::default()
    };
    assert_round_trip(&mut col, |col| {
        col.transact(Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            col.register_tags(&note.tags)?;
            card.note_id = note.id;
            col.add_card(&mut card)
        })
        .unwrap()
    });
    let mut edited = col.get_note(note.id).unwrap().unwrap();
    edited.fields[0] = "hello <b>world</b>".into();
    assert_round_trip(&mut col, |col| {
        col.transact(Op::UpdateNote, |col| col.update_note_only(&edited))
            .unwrap()
    });
    let mut moved = col.get_card(card.id).unwrap().unwrap();
    moved.due = 42;
    moved.flags = 3;
    assert_round_trip(&mut col, |col| {
        col.transact(Op::SetFlag, |col| col.update_card(&moved))
            .unwrap()
    });

    // Revlog (an answer writes a revlog row and the card).
    assert_round_trip(&mut col, |col| {
        col.transact(Op::AnswerCard, |col| {
            let mut entry = RevlogEntry {
                card_id: card.id,
                button_chosen: 3,
                interval: 1,
                ..RevlogEntry::default()
            };
            col.add_revlog_entry(&mut entry)?;
            let mut c = col.get_card(card.id)?.unwrap_or_default();
            c.reps += 1;
            col.update_card(&c)
        })
        .unwrap()
    });

    // Tag ops rewrite notes and the registry.
    assert_round_trip(&mut col, |col| col.rename_tag("greeting", "hi").unwrap());
    assert_round_trip(&mut col, |col| col.set_tag_collapsed("hi", true).unwrap());
    assert_round_trip(&mut col, |col| col.remove_tags(&["hi".into()]).unwrap());

    // Removing cards writes graves and deletes the orphaned note.
    assert_round_trip(&mut col, |col| {
        col.transact(Op::RemoveNotes, |col| col.remove_cards(&[card.id]))
            .unwrap()
    });
}

#[test]
fn failing_closure_rolls_back_and_records_nothing() {
    let mut col = col();
    col.add_deck("Kept").unwrap();
    let before = dump(&col);
    let modified = col.modified().unwrap();
    let status = col.undo_status();
    let result: Result<OpOutput<()>> = col.transact(Op::AddDeck, |col| {
        col.get_or_create_normal_deck("Lost")?;
        col.set_config_json("y", serde_json::json!(1))?;
        Err(AppError::invalid_input("boom"))
    });
    assert_eq!(result.unwrap_err().kind, AppErrorKind::InvalidInput);
    assert_eq!(dump(&col), before);
    assert_eq!(col.modified().unwrap(), modified);
    assert_eq!(col.undo_status(), status);
    // The stacks still work afterwards.
    col.undo().unwrap();
    assert!(col.get_deck_by_name("Kept").unwrap().is_none());
}

#[test]
fn undo_and_redo_with_empty_stacks_are_invalid_input() {
    let mut col = col();
    assert_eq!(col.undo().unwrap_err().kind, AppErrorKind::InvalidInput);
    assert_eq!(col.redo().unwrap_err().kind, AppErrorKind::InvalidInput);
    assert_eq!(col.undo_status(), UndoStatus::default());
}

#[test]
fn a_new_op_clears_redo_and_the_stack_keeps_the_last_30() {
    let mut col = col();
    col.add_deck("A").unwrap();
    col.undo().unwrap();
    assert_eq!(col.undo_status().redo, Some(Op::AddDeck));
    col.set_config_json("x", serde_json::json!(1)).unwrap();
    assert_eq!(
        col.undo_status(),
        UndoStatus {
            undo: Some(Op::UpdateConfig),
            redo: None
        }
    );

    for i in 0..UNDO_LIMIT + 5 {
        col.add_deck(&format!("Deck {i}")).unwrap();
    }
    for _ in 0..UNDO_LIMIT {
        assert_eq!(col.undo().unwrap().op, Op::AddDeck);
    }
    assert!(col.undo().is_err());
    // The 5 oldest decks (and the config op) were beyond the limit and stay.
    assert!(col.get_deck_by_name("Deck 4").unwrap().is_some());
    assert!(col.get_deck_by_name("Deck 5").unwrap().is_none());
}

#[test]
fn skip_undo_and_clear_undo_empty_both_stacks() {
    let mut col = col();
    col.add_deck("A").unwrap();
    col.add_deck("B").unwrap();
    col.undo().unwrap();
    let out = col
        .transact(Op::SkipUndo, |col| {
            col.set_config_json("x", serde_json::json!(1)).map(|_| ())
        })
        .unwrap();
    assert!(out.changes.config && out.changes.mtime);
    assert_eq!(col.undo_status(), UndoStatus::default());

    col.add_deck("C").unwrap();
    col.clear_undo();
    assert_eq!(col.undo_status(), UndoStatus::default());
}

#[test]
fn nested_ops_join_the_outer_undo_entry() {
    let mut col = col();
    let out = col
        .transact(Op::Import, |col| {
            let inner = col.add_deck("Nested")?;
            assert!(inner.changes.decks && inner.changes.mtime);
            col.set_config_json("x", serde_json::json!(1))
        })
        .unwrap();
    assert!(out.changes.decks && out.changes.config);
    assert_eq!(col.undo_status().undo, Some(Op::Import));
    col.undo().unwrap();
    assert!(col.get_deck_by_name("Nested").unwrap().is_none());
    assert_eq!(col.get_config_json("x").unwrap(), None);
    assert_eq!(col.undo_status().undo, None);
}

#[test]
fn transact_no_undo_writes_without_an_entry_or_changes() {
    let (mut col, clock) = col_with_clock();
    clock.advance_secs(5);
    let modified = col.modified().unwrap();
    col.transact_no_undo(|col| col.get_or_create_normal_deck("Quiet").map(|_| ()))
        .unwrap();
    assert!(col.get_deck_by_name("Quiet").unwrap().is_some());
    assert_eq!(col.undo_status(), UndoStatus::default());
    assert!(col.modified().unwrap() > modified);
    let failed: Result<()> = col.transact_no_undo(|col| {
        col.get_or_create_normal_deck("Gone")?;
        Err(AppError::invalid_input("boom"))
    });
    assert!(failed.is_err());
    assert!(col.get_deck_by_name("Gone").unwrap().is_none());
}

#[test]
fn mark_changes_adds_flags_and_derived_flags_follow_tables() {
    let mut col = col();
    let out = col
        .transact(Op::Custom("x".into()), |col| {
            col.mark_changes(&OpChanges {
                study_queues: true,
                ..OpChanges::none()
            });
            Ok(())
        })
        .unwrap();
    assert!(out.changes.study_queues && out.changes.mtime);
    // Marking outside an op is ignored.
    col.mark_changes(&OpChanges {
        cards: true,
        ..OpChanges::none()
    });

    let ntid = add_notetype(&mut col);
    let out = col
        .transact(Op::AddNote, |col| {
            let mut note = new_note(ntid, "x", &[]);
            col.add_note_only(&mut note)?;
            col.add_card(&mut Card {
                note_id: note.id,
                deck_id: DeckId::DEFAULT,
                ..Card::default()
            })
        })
        .unwrap();
    let c = out.changes;
    assert!(c.cards && c.notes && c.browser_table && c.note_text && c.study_queues && c.mtime);
    assert!(!c.decks && !c.config && !c.deck_config && !c.tags && !c.notetypes);

    // Answer Card updates the queue in place: no rebuild going forward; its undo is reported.
    let card = col.get_cards_of_note(col_last_note(&col)).unwrap()[0].clone();
    let out = col
        .transact(Op::AnswerCard, |col| {
            let mut c = card.clone();
            c.reps = 1;
            col.update_card(&c)
        })
        .unwrap();
    assert!(out.changes.cards && !out.changes.study_queues);
    assert!(col.undo().unwrap().changes.study_queues);

    // Set Flag doesn't touch the study queues either (Anki excludes it the same way).
    let out = col
        .transact(Op::SetFlag, |col| {
            let mut c = card.clone();
            c.flags = 2;
            col.update_card(&c)
        })
        .unwrap();
    assert!(out.changes.cards && out.changes.browser_table && !out.changes.study_queues);
}

fn col_last_note(col: &Collection) -> NoteId {
    NoteId(
        col.storage
            .db()
            .query_row("SELECT max(id) FROM notes", [], |r| r.get(0))
            .unwrap(),
    )
}

// ---- Gate G5: every mutating op reports changes; no-op saves report none -------------------

fn assert_mutates<T>(out: &OpOutput<T>) {
    assert!(!out.changes.is_empty(), "{:?} reported no changes", out.op);
    assert!(out.changes.mtime, "{:?} did not set mtime", out.op);
}

fn assert_no_op<T>(col: &Collection, out: &OpOutput<T>, undo_before: &UndoStatus) {
    assert!(
        out.changes.is_empty(),
        "{:?} no-op reported {:?}",
        out.op,
        out.changes
    );
    assert_eq!(
        &col.undo_status(),
        undo_before,
        "{:?} no-op pushed undo",
        out.op
    );
}

#[test]
fn op_changes_invariant_config_ops() {
    let mut col = col();
    let out = col.set_config_json("x", serde_json::json!(1)).unwrap();
    assert_mutates(&out);
    assert!(out.changes.config && !out.changes.study_queues);
    let status = col.undo_status();
    let modified = col.modified().unwrap();
    let out = col.set_config_json("x", serde_json::json!(1)).unwrap();
    assert_no_op(&col, &out, &status);
    assert_eq!(col.modified().unwrap(), modified);

    let out = col
        .set_config_json("collapseTime", serde_json::json!(5))
        .unwrap();
    assert_mutates(&out);
    assert!(
        out.changes.study_queues,
        "scheduling key flags study_queues"
    );
    assert_mutates(&col.remove_config("x").unwrap());
    let status = col.undo_status();
    let out = col.remove_config("x").unwrap();
    assert_no_op(&col, &out, &status);

    let prefs = col.get_preferences().unwrap();
    let status = col.undo_status();
    let out = col.set_preferences(prefs).unwrap();
    assert_no_op(&col, &out, &status);
}

#[test]
fn op_changes_invariant_deck_ops() {
    let mut col = col();
    let out = col.add_deck("A::B").unwrap();
    assert_mutates(&out);
    assert!(out.changes.decks);
    let b = out.output;
    let a = col.get_deck_by_name("A").unwrap().unwrap().id;
    assert_mutates(&col.rename_deck(a, "C").unwrap());
    assert_mutates(&col.reparent_decks(&[b], None).unwrap());
    assert_mutates(&col.set_current_deck(b).unwrap());
    let collapse = col.set_deck_collapsed(b, true, false).unwrap();
    assert_mutates(&collapse);
    assert!(collapse.changes.decks && !collapse.changes.study_queues);
    assert_mutates(&col.remove_decks(&[b], RemoveDeckCards::Delete).unwrap());

    let status = col.undo_status();
    let out = col.rename_deck(a, "C").unwrap();
    assert_no_op(&col, &out, &status);
    let out = col.set_deck_collapsed(a, false, false).unwrap();
    assert_no_op(&col, &out, &status);
    let out = col.set_current_deck(a).unwrap();
    assert_mutates(&out);
    let status = col.undo_status();
    let out = col.set_current_deck(a).unwrap();
    assert_no_op(&col, &out, &status);
    let deck = col.get_deck(a).unwrap().unwrap();
    let out = col.update_deck(deck).unwrap();
    assert_no_op(&col, &out, &status);
}

#[test]
fn op_changes_invariant_preset_ops() {
    let mut col = col();
    let out = col.add_deck_config("P", None).unwrap();
    assert_mutates(&out);
    assert!(out.changes.deck_config);
    let id = out.output;
    let mut preset = col.get_deck_config(id).unwrap().unwrap();
    let status = col.undo_status();
    let out = col.update_deck_config(preset.clone()).unwrap();
    assert_no_op(&col, &out, &status);
    preset.inner.new_per_day += 1;
    assert_mutates(&col.update_deck_config(preset).unwrap());
    assert_mutates(&col.remove_deck_config(id).unwrap());
}

#[test]
fn op_changes_invariant_tag_ops() {
    let mut col = col();
    let ntid = add_notetype(&mut col);
    add_note_with_card(&mut col, ntid, DeckId::DEFAULT);
    let out = col.rename_tag("tag", "renamed").unwrap();
    assert_mutates(&out);
    assert!(out.changes.tags && out.changes.notes && !out.changes.study_queues);
    assert_mutates(&col.set_tag_collapsed("renamed", true).unwrap());
    let status = col.undo_status();
    let out = col.set_tag_collapsed("renamed", true).unwrap();
    assert_no_op(&col, &out, &status);
    let out = col.rename_tag("missing", "other").unwrap();
    assert_no_op(&col, &out, &status);
    assert_mutates(
        &col.reparent_tags(&["renamed".into()], Some("p".into()))
            .unwrap(),
    );
    assert_mutates(&col.remove_tags(&["p::renamed".into()]).unwrap());
    col.transact(Op::Custom("t".into()), |col| {
        col.register_tags(&["unused".into()])
    })
    .unwrap();
    assert_mutates(&col.clear_unused_tags().unwrap());
    let status = col.undo_status();
    let out = col.clear_unused_tags().unwrap();
    assert_no_op(&col, &out, &status);
}

#[test]
fn op_changes_invariant_generic_transact() {
    let mut col = col();
    let status = col.undo_status();
    let modified = col.modified().unwrap();
    let out = col.transact(Op::UpdateNote, |_| Ok(())).unwrap();
    assert_no_op(&col, &out, &status);
    assert_eq!(col.modified().unwrap(), modified);
    // Rewriting a row with identical values is not a change either.
    let deck = col.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    let out = col
        .transact(Op::UpdateDeck, |col| {
            col.storage
                .put_deck(&NativeDeckName::from_human_name(&deck.name)?, &deck)
        })
        .unwrap();
    assert_no_op(&col, &out, &status);
    // Undo and redo always report changes.
    col.add_deck("X").unwrap();
    assert_mutates(&col.undo().unwrap());
    assert_mutates(&col.redo().unwrap());
}

/// UNDO-MENU r2 (R2): the refuse check reads the top entry inside the same call as the undo.
#[test]
fn refuse_op_leaves_the_stack_alone_when_it_is_on_top_and_undoes_anything_else() {
    let mut col = col();
    col.transact(Op::AnswerCard, |c| c.add_deck("Answered"))
        .unwrap();
    let before = col.undo_status();
    let err = col.undo_refusing(Some(&Op::AnswerCard), None).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(
        err.details,
        Some(serde_json::json!({ "reason": "refusedOp" })),
        "the refusal carries its own marker"
    );
    assert_eq!(col.undo_status(), before, "a refused undo changes nothing");
    assert!(col.get_deck_by_name("Answered").unwrap().is_some());
    // Another op on top: undone as usual.
    col.add_deck("Other").unwrap();
    let out = col.undo_refusing(Some(&Op::AnswerCard), None).unwrap();
    assert_ne!(out.op, Op::AnswerCard);
    assert!(col.get_deck_by_name("Other").unwrap().is_none());
    // Redo mirrors it: the redo top is the plain add-deck op, so it goes through; then an
    // undone answer on the redo stack is refused.
    col.redo_refusing(Some(&Op::AnswerCard)).unwrap();
    col.undo().unwrap();
    col.undo().unwrap();
    assert_eq!(col.undo_status().redo, Some(Op::AnswerCard));
    let redo_before = col.undo_status();
    let err = col.redo_refusing(Some(&Op::AnswerCard)).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(col.undo_status(), redo_before);
    // No refuse op: unchanged behaviour.
    col.redo_refusing(None).unwrap();
}

// ---- UNDO-STEP: every entry has its own number (Anki: rslib/src/undo/mod.rs `counter`) --------

/// An undo of `step` only is refused as "not the latest", and neither data nor stacks change.
fn assert_not_latest(col: &mut Collection, step: Option<u32>) {
    let (before, status) = (dump(col), col.undo_status());
    let err = col.undo_refusing(None, step).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(
        err.details,
        Some(serde_json::json!({ "reason": "notLatest" }))
    );
    assert_eq!(dump(col), before);
    assert_eq!(col.undo_status(), status);
}

#[test]
fn only_step_undoes_that_entry_or_nothing() {
    let mut col = col();
    let a = col.add_deck("A").unwrap().undo_step;
    let b = col.add_deck("B").unwrap().undo_step;
    assert!(a.is_some() && b > a, "numbers grow: {a:?}, {b:?}");
    assert_not_latest(&mut col, a);
    col.undo_refusing(None, b).unwrap();
    assert!(col.get_deck_by_name("B").unwrap().is_none());
    // Its entry is gone: pressed again, the same button doesn't undo A.
    assert_not_latest(&mut col, b);
    col.undo_refusing(None, a).unwrap();
    // Nothing left to undo is "not the latest" too.
    assert_not_latest(&mut col, a);
}

#[test]
fn an_op_without_an_entry_has_no_step() {
    let mut col = col();
    let first = col.add_deck("A").unwrap();
    assert!(first.map(|_| ()).undo_step.is_some(), "map keeps it");
    // Nothing changed.
    let id = col.get_deck_by_name("A").unwrap().unwrap().id;
    assert_eq!(col.rename_deck(id, "A").unwrap().undo_step, None);
    // Part of another op: only the outer op has an entry.
    let mut inner = Some(0);
    let outer = col
        .transact(Op::Import, |col| {
            inner = col.add_deck("Nested")?.undo_step;
            Ok(())
        })
        .unwrap();
    assert_eq!(inner, None);
    assert!(outer.undo_step.is_some());
    assert_eq!(col.undo().unwrap().undo_step, None);
    let skipped = col.transact(Op::SkipUndo, |col| col.add_deck("S")).unwrap();
    assert_eq!(skipped.undo_step, None);
}

#[test]
fn a_redone_entry_has_a_new_step_and_plain_undo_still_reverts_it() {
    let mut col = col();
    let old = col.add_deck("A").unwrap().undo_step;
    col.undo().unwrap();
    let new = col.redo().unwrap().undo_step;
    assert!(new > old);
    assert_not_latest(&mut col, old);
    col.undo().unwrap();
    col.redo().unwrap();
    col.undo().unwrap();
    assert!(col.get_deck_by_name("A").unwrap().is_none());
}

#[test]
fn a_step_is_never_used_again() {
    let mut col = col();
    let cleared = col.add_deck("A").unwrap().undo_step;
    col.clear_undo();
    let next = col.add_deck("B").unwrap().undo_step;
    assert!(next > cleared);
    // Another collection (profile switch, restore) goes on counting: an old toast can't hit it.
    let mut other = self::col();
    assert!(other.add_deck("C").unwrap().undo_step > next);
    assert_not_latest(&mut other, next);
}

#[test]
fn refuse_op_and_only_step_both_apply() {
    let mut col = col();
    let step = col
        .transact(Op::AnswerCard, |c| c.add_deck("Answered"))
        .unwrap()
        .undo_step;
    let err = col.undo_refusing(Some(&Op::AnswerCard), step).unwrap_err();
    assert_eq!(
        err.details,
        Some(serde_json::json!({ "reason": "refusedOp" }))
    );
    col.add_deck("Other").unwrap();
    let err = col.undo_refusing(Some(&Op::AnswerCard), step).unwrap_err();
    assert_eq!(
        err.details,
        Some(serde_json::json!({ "reason": "notLatest" }))
    );
    assert_eq!(col.undo_status().undo, Some(Op::AddDeck));
}

/// The Add window's pins (A-Q25): saved between an op and its toast's Undo.
#[test]
fn a_config_write_without_undo_leaves_both_stacks_and_is_kept_by_undo() {
    let mut col = col();
    let step = col.add_deck("A").unwrap().undo_step;
    col.add_deck("B").unwrap();
    col.undo().unwrap();
    let status = col.undo_status();
    assert!(status.undo.is_some() && status.redo.is_some());

    let out = col
        .set_config_json_no_undo("pins", serde_json::json!([1]))
        .unwrap();
    assert!(out.changes.config && out.changes.mtime, "windows refresh");
    assert_eq!(out.undo_step, None);
    assert_eq!(col.undo_status(), status);
    let again = col
        .set_config_json_no_undo("pins", serde_json::json!([1]))
        .unwrap();
    assert!(again.changes.is_empty());
    assert!(
        col.set_config_json_no_undo("", serde_json::json!(1))
            .is_err()
    );

    col.redo().unwrap();
    col.undo().unwrap();
    assert_not_latest(&mut col, step.map(|s| s + 1));
    col.undo_refusing(None, step).unwrap();
    assert_eq!(
        col.get_config_json("pins").unwrap(),
        Some(serde_json::json!([1]))
    );
}

#[test]
fn a_failed_op_leaves_both_stacks_and_their_steps() {
    let mut col = col();
    let step = col.add_deck("A").unwrap().undo_step;
    col.add_deck("B").unwrap();
    col.undo().unwrap();
    let status = col.undo_status();
    let failed: Result<OpOutput<()>> = col.transact(Op::AddNote, |col| {
        col.add_deck("Gone")?;
        Err(AppError::conflict("refused"))
    });
    assert!(failed.is_err());
    assert_eq!(col.undo_status(), status);
    col.undo_refusing(None, step).unwrap();
}
