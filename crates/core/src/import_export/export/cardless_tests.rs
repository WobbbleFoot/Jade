//! BACKUP-CARDLESS-NOTES: a note with no cards travels in every export Anki's carries. Anki's
//! gather searches the notes themselves (rslib/src/import_export/gather.rs:236-246,
//! `search_notes_into_table`) and only then the cards of those notes (:248-256). The whole
//! collection is a search that matches every note (import_export/service.rs:116-119), so the whole
//! collection (`.colpkg`, every backup, `.apkg` with and without scheduling) and a notes-scope
//! `.apkg` hold a cardless note; a deck export, which searches cards, does not.

use std::sync::Arc;

use super::*;
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ImportAnkiPackageOptions, import_colpkg};
use crate::time::{FixedClock, TimestampSecs};

/// The note with one card, and the note whose cards are deleted.
pub(super) const KEEP: &str = "cardkeep";
pub(super) const ORPHAN: &str = "cardorph";

fn new_col(dir: &TestDir, name: &str) -> Collection {
    CollectionBuilder::new(dir.file(name))
        .clock(Arc::new(FixedClock::at_secs(1_795_694_400)))
        .build()
        .unwrap()
}

/// Basic notes KEEP (1 card in Default) and ORPHAN (its card deleted with raw SQL).
pub(super) fn cardless_source(dir: &TestDir) -> Collection {
    let mut col = new_col(dir, "cardless-src.anki2");
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    for guid in [KEEP, ORPHAN] {
        let mut note = col.new_note(basic).unwrap();
        note.guid = guid.into();
        note.fields = vec![guid.into(), "b".into()];
        col.add_note(&mut note, DeckId(1)).unwrap();
    }
    let orphan = orphan_id(&col);
    col.storage
        .db()
        .execute("DELETE FROM cards WHERE nid = ?1", [orphan.0])
        .unwrap();
    assert_eq!(note_cards(&col), expected(&[KEEP, ORPHAN]));
    col
}

pub(super) fn orphan_id(col: &Collection) -> NoteId {
    col.note_id_by_guid(ORPHAN).unwrap().unwrap()
}

/// (guid, card count) of every note, by guid.
fn note_cards(col: &Collection) -> Vec<(String, i64)> {
    let db = col.storage.db();
    let mut stmt = db
        .prepare(
            "SELECT n.guid, (SELECT count() FROM cards c WHERE c.nid = n.id) FROM notes n \
             ORDER BY n.guid",
        )
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

fn expected(guids: &[&str]) -> Vec<(String, i64)> {
    guids
        .iter()
        .map(|g| ((*g).to_owned(), i64::from(*g == KEEP)))
        .collect()
}

/// The note guids of a package's `collection.anki21b`, read raw (no import), sorted.
pub(super) fn package_guids(package: &std::path::Path, dir: &TestDir) -> Vec<String> {
    let db = super::tests::package_db(package, dir);
    let mut stmt = db.prepare("SELECT guid FROM notes ORDER BY guid").unwrap();
    stmt.query_map([], |r| r.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

pub(super) fn cardless_options(
    scope: ExportScope,
    with_scheduling: bool,
) -> ExportAnkiPackageOptions {
    ExportAnkiPackageOptions {
        scope,
        with_scheduling,
        with_deck_configs: with_scheduling,
        with_media: false,
        legacy: false,
    }
}

#[test]
fn backup_round_trip_keeps_a_cardless_note() {
    let dir = TestDir::new();
    let mut src = cardless_source(&dir);
    let backup = src
        .maybe_backup(&dir.file("backups"), true)
        .unwrap()
        .unwrap();
    src.close().unwrap();
    let target = dir.file("restored.anki2");
    import_colpkg(
        &backup,
        &target,
        &dir.file("restored.media"),
        &dir.file("none"),
        TimestampSecs(0),
        &JobContext::none(),
    )
    .unwrap();
    let back = CollectionBuilder::new(&target).build().unwrap();
    assert_eq!(note_cards(&back), expected(&[KEEP, ORPHAN]));
}

#[test]
fn colpkg_holds_a_cardless_note() {
    let dir = TestDir::new();
    let mut src = cardless_source(&dir);
    let out = dir.file("cardless.colpkg");
    src.export_colpkg(&out, false, false, &JobContext::none())
        .unwrap();
    assert_eq!(package_guids(&out, &dir), [KEEP, ORPHAN]);
}

/// Whole collection with and without scheduling, and notes scope [ORPHAN]: the package holds
/// the orphan, and a fresh Jade collection importing it has the orphan with 0 cards.
#[test]
fn apkg_whole_and_notes_scope_carry_a_cardless_note() {
    let dir = TestDir::new();
    let mut src = cardless_source(&dir);
    let orphan = orphan_id(&src);
    for (name, scope, with_scheduling, guids) in [
        (
            "whole-sched",
            ExportScope::WholeCollection,
            true,
            &[KEEP, ORPHAN][..],
        ),
        (
            "whole-nosched",
            ExportScope::WholeCollection,
            false,
            &[KEEP, ORPHAN][..],
        ),
        (
            "notes",
            ExportScope::Notes(vec![orphan]),
            true,
            &[ORPHAN][..],
        ),
    ] {
        let out = dir.file(&format!("{name}.apkg"));
        src.export_apkg(
            &out,
            cardless_options(scope, with_scheduling),
            &JobContext::none(),
        )
        .unwrap();
        assert_eq!(package_guids(&out, &dir), guids, "{name}");
        let mut dst = new_col(&dir, &format!("{name}-dst.anki2"));
        let options = ImportAnkiPackageOptions {
            with_scheduling,
            with_deck_configs: with_scheduling,
            ..ImportAnkiPackageOptions::default()
        };
        dst.import_apkg(&out, options, &JobContext::none()).unwrap();
        assert_eq!(note_cards(&dst), expected(guids), "{name}");
    }
}

/// A deck export's search is `deck:` (rslib/src/import_export/service.rs:116-119), which matches
/// notes through their cards, so the cardless note stays out.
#[test]
fn deck_scope_leaves_out_a_cardless_note() {
    let dir = TestDir::new();
    let mut src = cardless_source(&dir);
    for with_scheduling in [true, false] {
        let out = dir.file(&format!("deck-{with_scheduling}.apkg"));
        src.export_apkg(
            &out,
            cardless_options(ExportScope::Deck(DeckId(1)), with_scheduling),
            &JobContext::none(),
        )
        .unwrap();
        assert_eq!(package_guids(&out, &dir), [KEEP], "{with_scheduling}");
    }
}

/// Replays `export_cardless.json` (real Anki 26.09.4's own exports of the same source, written
/// by `tools/parity/check_export.py --cardless-fixture`): the raw note guids per package match.
#[test]
fn cardless_exports_match_real_anki_fixture() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/export_cardless.json");
    let fixture: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let anki = &fixture["anki"];
    assert_eq!(fixture["guids"], serde_json::json!([KEEP, ORPHAN]));
    assert_eq!(anki["source"], serde_json::json!([[KEEP, 1], [ORPHAN, 0]]));
    let dir = TestDir::new();
    let mut src = cardless_source(&dir);
    let orphan = orphan_id(&src);
    for (key, scope, with_scheduling) in [
        ("whole-sched", ExportScope::WholeCollection, true),
        ("whole-nosched", ExportScope::WholeCollection, false),
        ("notes", ExportScope::Notes(vec![orphan]), true),
    ] {
        let out = dir.file(&format!("{key}.apkg"));
        src.export_apkg(
            &out,
            cardless_options(scope, with_scheduling),
            &JobContext::none(),
        )
        .unwrap();
        assert_eq!(
            serde_json::json!(package_guids(&out, &dir)),
            anki[key],
            "{key}"
        );
    }
    let out = dir.file("cardless.colpkg");
    src.export_colpkg(&out, false, false, &JobContext::none())
        .unwrap();
    assert_eq!(serde_json::json!(package_guids(&out, &dir)), anki["colpkg"]);
}
