//! FRESH-SCREENS a: what the real core reports for the changes a user makes most, as every window
//! hears it (`op_changes`). The committed answers are `app/src/ipc/op-changes.fixture.json`, and
//! `app/src/ipc/op-changes.fixture.test.ts` checks that each of them reaches the reads the screens
//! show. A flag dropped in core, or a missing entry in the frontend's map, fails on one side.
//!
//! After an intended change of flags, write the file anew and read the diff:
//! `UPDATE_OP_CHANGES_FIXTURE=1 cargo nextest run -p jade-app op_changes_fixture`

use std::path::Path;
use std::sync::Arc;

use jade_core::cards::Flag;
use jade_core::collection::{Collection, CollectionBuilder};
use jade_core::deckconfig::DeckConfigId;
use jade_core::import_export::{ExportAnkiPackageOptions, ExportScope, ImportAnkiPackageOptions};
use jade_core::notes::Note;
use jade_core::progress::JobContext;
use jade_core::scheduler::answering::CardAnswer;
use jade_core::scheduler::fuzz::FuzzMode;
use jade_core::scheduler::states::Rating;
use jade_core::time::{FixedClock, TimestampMillis};
use jade_core::{Op, OpChanges, OpOutput};

use super::ops::op_changes_event;
use super::store::tests::TempDir;

const NOW: TimestampMillis = TimestampMillis(1_795_640_000_000);

#[derive(serde::Serialize)]
struct Entry {
    name: &'static str,
    op: Op,
    changes: OpChanges,
}

fn entry<T>(name: &'static str, out: &OpOutput<T>) -> Entry {
    let event = op_changes_event(out, "main").expect("a real change broadcasts");
    Entry {
        name,
        op: event.op,
        changes: event.changes,
    }
}

fn note(col: &mut Collection, notetype: &str, fields: &[&str]) -> Note {
    let nt = col.get_notetype_by_name(notetype).unwrap().unwrap();
    let mut note = col.new_note(nt.id).unwrap();
    note.fields = fields.iter().map(|f| (*f).to_owned()).collect();
    note
}

/// The user's changes, in order, each with what core reported for it.
fn walk(col: &mut Collection, package: &Path) -> Vec<Entry> {
    let mut seen = Vec::new();
    let deck = col.current_deck_id().unwrap();

    let mut basic = note(col, "Basic", &["front", "back"]);
    seen.push(entry("addNote", &col.add_note(&mut basic, deck).unwrap()));

    let queued = col.get_queued_cards(1, false).unwrap();
    let q = queued.cards.first().unwrap();
    let answer = CardAnswer {
        card_id: q.card.id,
        current_state: q.states.current,
        new_state: q.states.good,
        rating: Rating::Good,
        answered_at: NOW,
        milliseconds_taken: 1000,
        custom_data: None,
    };
    seen.push(entry("answer", &col.answer_card(&answer).unwrap()));
    seen.push(entry("undoAnswer", &col.undo().unwrap()));

    let card = q.card.id;
    seen.push(entry(
        "flag",
        &col.set_card_flag(&[card], Flag::Red).unwrap(),
    ));

    basic.fields[0] = "front, edited".to_owned();
    seen.push(entry("editNote", &col.update_note(&mut basic).unwrap()));

    // Clearing the field that made the second card leaves that card empty.
    let mut optional = note(col, "Basic (optional reversed card)", &["f", "b", "y"]);
    col.add_note(&mut optional, deck).unwrap();
    optional.fields[2] = String::new();
    col.update_note(&mut optional).unwrap();
    let empty: Vec<_> = col
        .empty_cards_report()
        .unwrap()
        .into_iter()
        .flat_map(|n| n.card_ids)
        .collect();
    assert_eq!(empty.len(), 1);
    seen.push(entry(
        "emptyCards",
        &col.remove_empty_cards(&empty).unwrap(),
    ));

    seen.push(entry("deleteNote", &col.remove_notes(&[basic.id]).unwrap()));
    seen.push(entry("undoDeleteNote", &col.undo().unwrap()));

    let options = ImportAnkiPackageOptions::default();
    let import = col.import_apkg(package, options, &JobContext::none());
    seen.push(entry("import", &import.unwrap()));
    seen.push(entry("undoImport", &col.undo().unwrap()));

    // The first leech: the answer also adds the tag `leech` to the collection.
    let mut preset = col.get_deck_config(DeckConfigId(1)).unwrap().unwrap();
    preset.inner.leech_threshold = 1;
    col.update_deck_config(preset).unwrap();
    col.set_due_date(&[card], "0").unwrap();
    let queued = col.get_queued_cards(10, false).unwrap();
    let q = queued.cards.iter().find(|q| q.card.id == card).unwrap();
    let again = CardAnswer {
        card_id: card,
        current_state: q.states.current,
        new_state: q.states.again,
        rating: Rating::Again,
        answered_at: NOW,
        milliseconds_taken: 1000,
        custom_data: None,
    };
    let out = col.answer_card(&again).unwrap();
    assert!(out.output.leeched && out.changes.tags);
    seen.push(entry("answerLeech", &out));
    seen
}

fn collection(path: &Path) -> Collection {
    CollectionBuilder::new(path)
        .clock(Arc::new(FixedClock::new(NOW)))
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap()
}

/// A package with one new note in a deck of its own.
fn package(dir: &TempDir) -> std::path::PathBuf {
    let mut col = collection(&dir.path().join("other.anki2"));
    let deck = col.add_deck("Imported").unwrap().output;
    let mut theirs = note(&mut col, "Basic", &["theirs", "back"]);
    col.add_note(&mut theirs, deck).unwrap();
    let path = dir.path().join("deck.apkg");
    let options = ExportAnkiPackageOptions {
        scope: ExportScope::WholeCollection,
        with_scheduling: true,
        with_deck_configs: true,
        with_media: false,
        legacy: false,
    };
    col.export_apkg(&path, options, &JobContext::none())
        .unwrap();
    path
}

#[test]
fn op_changes_fixture_matches_the_real_core() {
    let dir = TempDir::new("op-changes-fixture");
    let package = package(&dir);
    let mut col = collection(&dir.path().join("c.anki2"));
    let mut now = serde_json::to_string_pretty(&walk(&mut col, &package)).unwrap();
    now.push('\n');

    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/ipc/op-changes.fixture.json");
    if std::env::var_os("UPDATE_OP_CHANGES_FIXTURE").is_some() {
        std::fs::write(&fixture, &now).unwrap();
    }
    let committed = std::fs::read_to_string(&fixture).unwrap_or_default();
    assert!(
        committed.replace("\r\n", "\n") == now,
        "core's OpChanges differ from app/src/ipc/op-changes.fixture.json; core now says:\n{now}"
    );
}
