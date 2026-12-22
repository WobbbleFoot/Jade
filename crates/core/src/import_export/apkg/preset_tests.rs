//! APKG-PRESET-KEEP-OURS: an options preset that exists here is never changed by an `.apkg`
//! import, even when the package's copy is newer; a missing one is added. Anki: INSERT OR IGNORE
//! (`rslib/src/deckconfig/undo.rs:47-52`, `storage/deckconfig/add_if_unique.sql`), and real Anki
//! 26.09.4 keeps 20 new cards a day over a newer package's 77.

use prost::Message;

use super::answers_tests::{patched_with, try_import};
use super::tests::{col_in, fixture};
use super::*;
use crate::deckconfig::DeckConfig;
use crate::import_export::foreign::OtherKind;
use crate::import_export::foreign::proto::DeckConfigProto;
use crate::import_export::package::test_writer::TestDir;

const OUR_OTHER: &[u8] = br#"{"myAddon":"ours"}"#;
const THEIR_OTHER: &[u8] = br#"{"myAddon":"theirs"}"#;
/// Later than every clock in these tests, so the package's presets are the newer ones.
const NEWER: i64 = 2_000_000_000;

/// The fixture package with every preset (Default and "Fixture Preset") newer than ours, at 77
/// new cards a day, renamed, and carrying add-on data. Note guid0001 is newer too, so importing
/// it over the fixture changes something and leaves an undo entry.
fn newer_package(dir: &TestDir) -> std::path::PathBuf {
    patched_with(dir, "newer", |db| {
        let rows: Vec<(i64, Vec<u8>)> = db
            .prepare("SELECT id, config FROM deck_config")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap();
        assert_eq!(rows.len(), 2);
        for (id, blob) in rows {
            let mut config = DeckConfigProto::decode(blob.as_slice()).unwrap();
            config.new_per_day = 77;
            config.other = THEIR_OTHER.to_vec();
            db.execute(
                "UPDATE deck_config SET name = 'Theirs ' || id, mtime_secs = ?1, config = ?2 \
                 WHERE id = ?3",
                rusqlite::params![NEWER, config.encode_to_vec(), id],
            )
            .unwrap();
        }
        let sql = "UPDATE notes SET mod = ?1, flds = 'edited ' || flds WHERE guid = 'guid0001'";
        assert_eq!(db.execute(sql, [NEWER]).unwrap(), 1);
    })
}

fn preset(col: &Collection, id: DeckConfigId) -> DeckConfig {
    col.get_deck_config(id).unwrap().unwrap()
}

fn preset_named(col: &Collection, name: &str) -> Option<DeckConfigId> {
    col.get_deck_configs()
        .unwrap()
        .into_iter()
        .map(|c| c.config)
        .find(|c| c.name == name)
        .map(|c| c.id)
}

/// Sets our copy to 20 new cards a day with our add-on data, and returns it as stored.
fn make_ours(col: &mut Collection, id: DeckConfigId) -> DeckConfig {
    let mut ours = preset(col, id);
    ours.inner.new_per_day = 20;
    ours.inner.reviews_per_day = 123;
    col.update_deck_config(ours).unwrap();
    col.set_other_blob(OtherKind::Preset, id.0, Some(OUR_OTHER))
        .unwrap();
    let stored = preset(col, id);
    assert!(stored.mtime.0 < NEWER);
    stored
}

fn assert_ours(col: &Collection, ours: &DeckConfig) {
    assert_eq!(&preset(col, ours.id), ours);
    assert_eq!(
        col.other_blob(OtherKind::Preset, ours.id.0)
            .unwrap()
            .as_deref(),
        Some(OUR_OTHER)
    );
}

/// The preset id of each deck, by deck name.
fn deck_presets(col: &Collection) -> Vec<(String, i64)> {
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT id FROM decks ORDER BY id")
        .unwrap();
    let ids: Vec<i64> = stmt
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap();
    ids.into_iter()
        .filter_map(|id| {
            let deck = col.get_deck(DeckId(id)).unwrap().unwrap();
            match &deck.kind {
                DeckKind::Normal(n) => Some((deck.name.clone(), n.config_id.0)),
                DeckKind::Filtered(_) => None,
            }
        })
        .collect()
}

#[test]
fn a_newer_package_preset_keeps_ours() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    try_import(&mut col, &fixture("latest.apkg")).unwrap();
    let id = preset_named(&col, "Fixture Preset").unwrap();
    let ours = make_ours(&mut col, id);
    let decks = deck_presets(&col);
    assert!(decks.iter().any(|(_, preset)| *preset == id.0));

    try_import(&mut col, &newer_package(&dir)).unwrap();

    assert_ours(&col, &ours);
    // The decks still use it.
    assert_eq!(deck_presets(&col), decks);
}

#[test]
fn a_newer_package_default_preset_keeps_ours() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let ours = make_ours(&mut col, DeckConfigId::DEFAULT);
    try_import(&mut col, &newer_package(&dir)).unwrap();
    assert_ours(&col, &ours);
}

/// A preset we don't have arrives with its id, options and add-on data, and its deck uses it.
/// Undoing the import removes it again and leaves ours as it was.
#[test]
fn a_missing_preset_is_added_and_undo_removes_it() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let ours = make_ours(&mut col, DeckConfigId::DEFAULT);
    let before = col.get_deck_configs().unwrap().len();

    try_import(&mut col, &newer_package(&dir)).unwrap();

    let added = col
        .get_deck_configs()
        .unwrap()
        .into_iter()
        .map(|c| c.config)
        .find(|c| c.id != DeckConfigId::DEFAULT)
        .unwrap();
    assert_eq!(added.name, format!("Theirs {}", added.id.0));
    assert_eq!((added.inner.new_per_day, added.mtime.0), (77, NEWER));
    assert_eq!(added.usn, Usn::PENDING);
    assert_eq!(
        col.other_blob(OtherKind::Preset, added.id.0)
            .unwrap()
            .as_deref(),
        Some(THEIR_OTHER)
    );
    assert!(
        deck_presets(&col)
            .iter()
            .any(|(_, preset)| *preset == added.id.0)
    );

    col.undo().unwrap();
    assert_eq!(col.get_deck_configs().unwrap().len(), before);
    assert!(col.get_deck_config(added.id).unwrap().is_none());
    assert_eq!(col.other_blob(OtherKind::Preset, added.id.0).unwrap(), None);
    assert_ours(&col, &ours);
}

/// Undoing an import over an existing preset leaves ours unchanged too.
#[test]
fn undoing_an_import_over_our_preset_keeps_it() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    try_import(&mut col, &fixture("latest.apkg")).unwrap();
    let id = preset_named(&col, "Fixture Preset").unwrap();
    let ours = make_ours(&mut col, id);
    let log = try_import(&mut col, &newer_package(&dir)).unwrap();
    assert_eq!(log.updated.len(), 1);
    assert_ours(&col, &ours);
    let undone = col.undo().unwrap();
    assert_eq!(undone.op, Op::Import);
    assert_ours(&col, &ours);
}
