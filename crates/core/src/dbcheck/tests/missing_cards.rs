//! DBCHECK-MISSING-CARDS: Check Database generates every note's missing cards, as Anki 26.09.4.
//!
//! Anki's `check_notetypes` (rslib/src/dbcheck.rs:242-308) ends each note with
//! `update_note_inner_generating_cards` -> `generate_cards_for_existing_note`
//! (rslib/src/notetype/cardgen.rs:243-250): a card goes to its template's deck override, else the
//! deck all the note's cards share, else the note type's `_nt_<ntid>_lastDeck`
//! (rslib/src/config/notetype.rs:61-64), else Default; a missing or filtered deck means Default.
//! New siblings take an existing new card's position. Anki reports no count for it
//! (`CheckDatabaseOutput`, dbcheck.rs:31-45). The card generator's own open differences
//! (ANKI_ANALYSIS §21 Missing cards RULE, "Known differences (open)") apply here too.

use super::{add_note, check, exec, int, keys, problem, setup};
use crate::cardgen::random_position;
use crate::collection::Collection;
use crate::config::ConfigKey;
use crate::deckconfig::NewCardInsertOrder;
use crate::decks::{DeckKind, FilteredDeck};
use crate::ids::{DeckConfigId, DeckId, NoteId, NotetypeId};
use crate::import_export::package::test_writer::TestDir;
use crate::notes::Note;
use crate::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig, NotetypeKind,
};
use crate::ops::Op;
use crate::progress::JobContext;
use crate::time::FixedClock;

/// `(ord, did, type, queue, due)` of the note's cards in ord order.
fn cards(col: &Collection, nid: NoteId) -> Vec<(i64, i64, i64, i64, i64)> {
    col.storage
        .db()
        .prepare("SELECT ord, did, type, queue, due FROM cards WHERE nid = ?1 ORDER BY ord")
        .unwrap()
        .query_map([nid.0], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn add_deck(col: &mut Collection, name: &str) -> DeckId {
    col.add_deck(name).unwrap().output
}

fn make_filtered(col: &mut Collection, name: &str) -> DeckId {
    let id = add_deck(col, name);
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

fn set_last_deck(col: &mut Collection, ntid: NotetypeId, did: DeckId) {
    col.set_config_json(
        &format!("_nt_{}_lastDeck", ntid.0),
        serde_json::json!(did.0),
    )
    .unwrap();
}

fn notetype(kind: NotetypeKind, fields: &[&str], fronts: &[&str]) -> Notetype {
    Notetype {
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
    }
}

fn add_notetype(col: &mut Collection, mut nt: Notetype) -> NotetypeId {
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn add_note_fields(col: &mut Collection, ntid: NotetypeId, fields: &[&str]) -> NoteId {
    let mut note = Note {
        notetype_id: ntid,
        fields: fields.iter().map(|&f| f.to_owned()).collect(),
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    note.id
}

/// Three templates, one per field, so a note's cards can sit in two decks (no shared deck).
fn three_way(col: &mut Collection) -> (NotetypeId, NoteId) {
    let ntid = add_notetype(
        col,
        notetype(
            NotetypeKind::Normal,
            &["A", "B", "C"],
            &["{{A}}", "{{B}}", "{{C}}"],
        ),
    );
    let nid = add_note_fields(col, ntid, &["a", "b", "c"]);
    (ntid, nid)
}

fn set_random_insert_order(col: &mut Collection) {
    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.new_card_insert_order = NewCardInsertOrder::Random;
    col.update_deck_config(config).unwrap();
}

fn next_pos(col: &Collection) -> u32 {
    col.get_config(ConfigKey::NextNewCardPosition)
        .unwrap()
        .unwrap()
}

/// Replays the fixture's `gappedCheckDatabase` scenario (real Anki 26.09.4,
/// `tools/parity/gen_apkg_card_ord.py`): the imported note keeps card 0 and an orphan ord-2
/// card. Check Database deletes the orphan and then, as Anki, generates the missing card 1.
#[test]
fn gapped_check_database_replay_matches_anki() {
    let fixtures = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages");
    let doc: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixtures.join("apkg_card_ord.json")).unwrap())
            .unwrap();
    assert_eq!(doc["ankiVersion"], "26.09.4");
    let scenario = doc["scenarios"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "gappedCheckDatabase")
        .unwrap();
    assert_eq!(
        scenario["packages"],
        serde_json::json!(["apkg_card_ord_gapped.apkg"])
    );
    let expected = &scenario["output"]["notesAfterCheck"]["gapped"];

    let dir = TestDir::new();
    let mut col = crate::collection::CollectionBuilder::new(dir.file("col.anki2"))
        .clock(std::sync::Arc::new(FixedClock::at_secs(super::NOW)))
        .build()
        .unwrap();
    // As the fixture was recorded: no stock note types, so the package's keeps its name.
    // Not `remove_notetype`: removing the last one re-adds stock Basic, as Anki
    // (rslib/src/notetype/mod.rs:806-812, NOTETYPE-LAST-STOCK).
    col.remove_all_notetypes_for_test().unwrap();
    let options = crate::import_export::ImportAnkiPackageOptions {
        with_scheduling: true,
        update_notetypes: crate::import_export::UpdateCondition::Always,
        ..crate::import_export::ImportAnkiPackageOptions::default()
    };
    col.import_apkg(
        &fixtures.join("apkg_card_ord_gapped.apkg"),
        options,
        &JobContext::none(),
    )
    .unwrap();

    let out = check(&mut col);
    assert_eq!(problem(&out, keys::CARDS_WITH_MISSING_TEMPLATE), 1);

    let nid = NoteId(int(&col, "SELECT id FROM notes WHERE guid = 'gapped'"));
    let note = col.get_note(nid).unwrap().unwrap();
    let nt = col.get_notetype(note.notetype_id).unwrap().unwrap();
    let got: Vec<serde_json::Value> = cards(&col, nid)
        .into_iter()
        .map(|(ord, _, ctype, _, _)| {
            let template = nt
                .templates
                .get(usize::try_from(ord).unwrap())
                .map(|t| t.name.clone());
            serde_json::json!({ "ord": ord, "template": template, "type": ctype })
        })
        .collect();
    assert_eq!(serde_json::Value::Array(got), expected["cards"]);
    assert_eq!(serde_json::json!(nt.name), expected["notetype"]);
    assert_eq!(serde_json::json!(note.fields), expected["fields"]);
}

/// A Basic (and reversed) note that lost card 2 gets it back in the deck its other card is in,
/// at that card's new-queue position, and nothing is reported (Anki reports no count).
#[test]
fn missing_sibling_is_restored_in_the_shared_deck_with_the_siblings_position() {
    let (mut col, _, nid) = setup();
    let other = add_deck(&mut col, "Other");
    exec(
        &col,
        &format!(
            "UPDATE cards SET did = {}, due = 5 WHERE ord = 0; DELETE FROM cards WHERE ord = 1;",
            other.0
        ),
    );
    let out = check(&mut col);
    assert_eq!(out.problems, Vec::<(String, u32)>::new());
    assert_eq!(
        cards(&col, nid),
        [(0, other.0, 0, 0, 5), (1, other.0, 0, 0, 5)]
    );
}

/// The cards are in two decks, so the missing one goes to the note type's last deck
/// (`_nt_<ntid>_lastDeck`), as Anki's `CardGenContext::last_deck`.
#[test]
fn missing_card_without_a_shared_deck_goes_to_the_notetypes_last_deck() {
    let mut col = super::col();
    let (ntid, nid) = three_way(&mut col);
    let a = add_deck(&mut col, "A");
    let last = add_deck(&mut col, "Last");
    exec(
        &col,
        &format!(
            "UPDATE cards SET did = {} WHERE ord = 0; DELETE FROM cards WHERE ord = 2;",
            a.0
        ),
    );
    set_last_deck(&mut col, ntid, last);
    check(&mut col);
    let decks: Vec<(i64, i64)> = cards(&col, nid).iter().map(|c| (c.0, c.1)).collect();
    assert_eq!(decks, [(0, a.0), (1, 1), (2, last.0)]);
}

/// No shared deck and no last deck: Default.
#[test]
fn missing_card_without_a_shared_or_last_deck_goes_to_default() {
    let mut col = super::col();
    let (_, nid) = three_way(&mut col);
    let a = add_deck(&mut col, "A");
    exec(
        &col,
        &format!(
            "UPDATE cards SET did = {} WHERE ord = 0; DELETE FROM cards WHERE ord = 2;",
            a.0
        ),
    );
    check(&mut col);
    let decks: Vec<(i64, i64)> = cards(&col, nid).iter().map(|c| (c.0, c.1)).collect();
    assert_eq!(decks, [(0, a.0), (1, 1), (2, 1)]);
}

/// A last deck that is filtered, or gone, falls back to Default (Anki's `deck_for_adding`).
#[test]
fn filtered_or_missing_last_deck_falls_back_to_default() {
    for filtered in [true, false] {
        let mut col = super::col();
        let (ntid, nid) = three_way(&mut col);
        let a = add_deck(&mut col, "A");
        let last = if filtered {
            make_filtered(&mut col, "Filtered")
        } else {
            DeckId(987_654)
        };
        exec(
            &col,
            &format!(
                "UPDATE cards SET did = {} WHERE ord = 0; DELETE FROM cards WHERE ord = 2;",
                a.0
            ),
        );
        set_last_deck(&mut col, ntid, last);
        check(&mut col);
        let decks: Vec<(i64, i64)> = cards(&col, nid).iter().map(|c| (c.0, c.1)).collect();
        assert_eq!(decks, [(0, a.0), (1, 1), (2, 1)], "filtered: {filtered}");
    }
}

/// A note with no cards left uses the last deck too (and is still reported, Jade-only).
#[test]
fn note_without_cards_is_regenerated_in_the_last_deck() {
    let (mut col, ntid, nid) = setup();
    let last = add_deck(&mut col, "Last");
    set_last_deck(&mut col, ntid, last);
    exec(&col, "DELETE FROM cards");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::NOTES_WITHOUT_CARDS), 1);
    let decks: Vec<(i64, i64)> = cards(&col, nid).iter().map(|c| (c.0, c.1)).collect();
    assert_eq!(decks, [(0, last.0), (1, last.0)]);
}

#[test]
fn generated_cards_are_undone_and_redone_with_the_check() {
    let (mut col, _, nid) = setup();
    exec(&col, "DELETE FROM cards WHERE ord = 1");
    check(&mut col);
    assert_eq!(cards(&col, nid).len(), 2);
    col.undo().unwrap();
    assert_eq!(cards(&col, nid).len(), 1);
    col.redo().unwrap();
    assert_eq!(cards(&col, nid).len(), 2);
}

/// Only siblings generated (no problem reported): the op still says cards and queues changed.
#[test]
fn generating_only_siblings_reports_card_and_queue_changes() {
    let (mut col, _, _) = setup();
    exec(&col, "DELETE FROM cards WHERE ord = 1");
    let out = col.check_database(&JobContext::none()).unwrap();
    assert!(out.output.problems.is_empty());
    assert!(out.changes.cards, "{:?}", out.changes);
    assert!(out.changes.study_queues, "{:?}", out.changes);
    assert!(out.changes.browser_table, "{:?}", out.changes);
}

/// A cloze note that lost its c2 card gets it back (ord 1).
#[test]
fn cloze_note_missing_c2_gets_it_back() {
    let mut col = super::col();
    let ntid = add_notetype(
        &mut col,
        notetype(NotetypeKind::Cloze, &["Text", "Extra"], &["{{cloze:Text}}"]),
    );
    let nid = add_note_fields(&mut col, ntid, &["{{c1::a}} {{c2::b}}", ""]);
    exec(
        &col,
        &format!("DELETE FROM cards WHERE nid = {} AND ord = 1", nid.0),
    );
    check(&mut col);
    let ords: Vec<i64> = cards(&col, nid).iter().map(|c| c.0).collect();
    assert_eq!(ords, [0, 1]);
}

/// Risk (b): with Random insert order a sibling still takes the existing new card's position as
/// is (Anki `CardToGenerate::due` wins over `due_for_deck`, cardgen.rs:301-306).
#[test]
fn random_insert_order_keeps_the_siblings_position() {
    let (mut col, _, nid) = setup();
    set_random_insert_order(&mut col);
    exec(
        &col,
        "UPDATE cards SET due = 5 WHERE ord = 0; DELETE FROM cards WHERE ord = 1;",
    );
    check(&mut col);
    let dues: Vec<(i64, i64)> = cards(&col, nid).iter().map(|c| (c.0, c.4)).collect();
    assert_eq!(dues, [(0, 5), (1, 5)]);
}

/// Risk (b): with no new sibling the position comes from `nextPos`, randomised under Random
/// insert order (`due_for_deck`, cardgen.rs:315-342).
#[test]
fn random_insert_order_without_a_new_sibling_randomises_next_pos() {
    let (mut col, _, nid) = setup();
    set_random_insert_order(&mut col);
    exec(
        &col,
        "UPDATE cards SET type = 2, queue = 2, due = 10, ivl = 3 WHERE ord = 0;
         DELETE FROM cards WHERE ord = 1;",
    );
    let pos = next_pos(&col);
    check(&mut col);
    let expected = i64::from(random_position(pos));
    assert_eq!(cards(&col, nid)[1], (1, 1, 0, 0, expected));
}

/// Review round 1 (item 1): a note type that can't be read is skipped, as `check_notetype_ords`
/// and `template_counts` do; the rest of the check still runs and commits.
#[test]
fn unreadable_notetype_is_skipped_and_other_repairs_still_commit() {
    let (mut col, ntid, _) = setup();
    let broken = three_way(&mut col).0;
    exec(
        &col,
        &format!(
            "UPDATE notetypes SET config = 'not json' WHERE id = {};
             INSERT INTO cards SELECT id + 1000, 999, did, ord, mod, usn, type, queue, due, ivl,
             factor, reps, lapses, left, odue, odid, flags, data FROM cards
             WHERE nid IN (SELECT id FROM notes WHERE mid = {});",
            broken.0, ntid.0
        ),
    );
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert_eq!(problem(&out, keys::CARDS_WITHOUT_NOTES), 2);
    assert_eq!(int(&col, "SELECT count() FROM cards WHERE nid = 999"), 0);
    assert_eq!(problem(&out, keys::NOTETYPES_SKIPPED), 1);
}

/// Review round 1 (item 1, cards): a card row of the note type that doesn't decode skips the
/// note type too, and is reported; the other repairs commit.
#[test]
fn undecodable_card_row_skips_its_notetype_and_other_repairs_still_commit() {
    let (mut col, ntid, _) = setup();
    let (_, broken_nid) = three_way(&mut col);
    exec(
        &col,
        &format!(
            "UPDATE cards SET due = 'not a number' WHERE nid = {} AND ord = 0;
             DELETE FROM cards WHERE nid = {} AND ord = 2;
             INSERT INTO cards SELECT id + 1000, 999, did, ord, mod, usn, type, queue, due, ivl,
             factor, reps, lapses, left, odue, odid, flags, data FROM cards
             WHERE nid IN (SELECT id FROM notes WHERE mid = {});",
            broken_nid.0, broken_nid.0, ntid.0
        ),
    );
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert_eq!(problem(&out, keys::CARDS_WITHOUT_NOTES), 2);
    assert_eq!(problem(&out, keys::NOTETYPES_SKIPPED), 1);
    // Skipped: its missing card 3 is not generated.
    // (Counted in SQL: the text `due` is still there and `cards()` reads it as an integer.)
    assert_eq!(
        int(
            &col,
            &format!("SELECT count() FROM cards WHERE nid = {}", broken_nid.0)
        ),
        2
    );
}

/// Review round 1: only a decode error is skipped. When the plain re-read of the rows fails
/// too (a real database error), or the error is not a `Db` one, the check stops with it.
#[test]
fn only_decode_errors_are_skipped() {
    let (col, ntid, _) = setup();
    let decode = || crate::error::AppError::db("note type 1: invalid config JSON");
    // The rows re-read fine: a decode error, skipped.
    col.skip_if_decode_error(decode(), ntid, &["SELECT * FROM notetypes WHERE id = ?1"])
        .unwrap();
    // The re-read fails: that error stops the check.
    let err = col
        .skip_if_decode_error(
            decode(),
            ntid,
            &["SELECT * FROM no_such_table WHERE id = ?1"],
        )
        .unwrap_err();
    assert!(err.message.contains("no_such_table"), "{err:?}");
    // Not a storage error at all: returned as is.
    let err = col
        .skip_if_decode_error(
            crate::error::AppError::io("disk"),
            ntid,
            &["SELECT * FROM notetypes WHERE id = ?1"],
        )
        .unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::Io);
}

/// Review round 1 (item 2): a normal note type with no templates has 0 cards per complete
/// note, so the shortcut must not skip a note without cards: it gets card 0 (Anki
/// `ensure_not_empty`, cardgen.rs:107-114; the old notes-without-cards pass did the same).
#[test]
fn note_of_a_notetype_without_templates_still_gets_card_0() {
    let (mut col, ntid, nid) = setup();
    exec(
        &col,
        &format!(
            "DELETE FROM templates WHERE ntid = {}; DELETE FROM cards;",
            ntid.0
        ),
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::NOTES_WITHOUT_CARDS), 1);
    let ords: Vec<i64> = cards(&col, nid).iter().map(|c| c.0).collect();
    assert_eq!(ords, [0]);
}

/// Review round 1 (item 3): card repairs with nothing generated still report card and browser
/// changes.
#[test]
fn card_repairs_without_generation_report_card_and_browser_changes() {
    let (mut col, _, _) = setup();
    exec(
        &col,
        "INSERT INTO cards SELECT id + 1000, nid, did, ord, mod, usn, type, queue, due, ivl, \
         factor, reps, lapses, left, odue, odid, flags, data FROM cards WHERE ord = 0",
    );
    let out = col.check_database(&JobContext::none()).unwrap();
    assert_eq!(problem(&out.output, keys::DUPLICATE_ORDS), 1);
    assert!(out.changes.cards, "{:?}", out.changes);
    assert!(out.changes.browser_table, "{:?}", out.changes);
    assert!(out.changes.study_queues, "{:?}", out.changes);
}

/// A complete note is left alone (no card, no write).
#[test]
fn complete_notes_are_untouched() {
    let (mut col, ntid, _) = setup();
    add_note(&mut col, ntid, "x", "y");
    let before = int(&col, "SELECT count() FROM cards");
    let out = check(&mut col);
    assert!(out.problems.is_empty());
    assert_eq!(int(&col, "SELECT count() FROM cards"), before);
}
