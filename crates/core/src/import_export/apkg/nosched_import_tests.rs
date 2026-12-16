//! APKG-NOSCHED-IMPORT-POSITIONS: an `.apkg` exported with scheduling, imported without it. The
//! packages and the expected target are what real Anki 26.09.4 wrote and left behind
//! (`tools/parity/gen_apkg_nosched_import.py` ->
//! `crates/testkit/fixtures/parity/packages/apkg_nosched_import.json`; its header explains the
//! source, the packages and the scenarios). Anki resets the package's whole card set first, in id
//! order, counting from the package's `nextPos` (rslib import_export/gather.rs:93-106, :170-182;
//! config/mod.rs:124-130, :196-198), and leaves the target's `nextPos` alone
//! (apkg/import/cards.rs:96-150).

use super::tests::{col_in, fixture};
use super::*;
use crate::config::ConfigKey;
use crate::import_export::package::test_writer::TestDir;

/// The fixture's scenario `name`: `(packages, expected output)`.
fn scenario(name: &str) -> (Vec<String>, serde_json::Value) {
    let doc: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixture("apkg_nosched_import.json")).unwrap())
            .unwrap();
    assert_eq!(doc["ankiVersion"], "26.09.4");
    let found = doc["scenarios"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == name)
        .unwrap()
        .clone();
    let packages = found["packages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().unwrap().to_owned())
        .collect();
    (packages, found["output"].clone())
}

/// The generator's options; the log in its shape.
fn import(col: &mut Collection, package: &str, with_scheduling: bool) -> serde_json::Value {
    let options = ImportAnkiPackageOptions {
        with_scheduling,
        with_deck_configs: false,
        merge_notetypes: false,
        update_notes: UpdateCondition::IfNewer,
        ..ImportAnkiPackageOptions::default()
    };
    let log = col
        .import_apkg(&fixture(package), options, &JobContext::none())
        .unwrap()
        .output;
    serde_json::json!({
        "new": log.new.len(),
        "updated": log.updated.len(),
        "duplicate": log.duplicate.len(),
    })
}

/// Every note in the generator's `state()` shape: guid -> sorted tags and raw card rows by ord.
fn state(col: &Collection) -> serde_json::Value {
    let rows: Vec<(i64, String)> = col
        .storage
        .db()
        .prepare("SELECT id, guid FROM notes ORDER BY guid")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let mut notes = serde_json::Map::new();
    for (nid, guid) in rows {
        let mut tags = col.get_note(NoteId(nid)).unwrap().unwrap().tags;
        tags.sort_by_key(|t| t.to_lowercase());
        let mut cards = serde_json::Map::new();
        let mut stmt = col
            .storage
            .db()
            .prepare(
                "SELECT ord, type, queue, due, ivl, reps, left, flags, odue, odid, data \
                 FROM cards WHERE nid = ?1 ORDER BY ord",
            )
            .unwrap();
        let mut rows = stmt.query([nid]).unwrap();
        while let Some(r) = rows.next().unwrap() {
            let data: String = r.get(10).unwrap();
            let data: serde_json::Value = if data.is_empty() {
                serde_json::json!({})
            } else {
                serde_json::from_str(&data).unwrap()
            };
            let n = |i: usize| r.get::<_, i64>(i).unwrap();
            cards.insert(
                n(0).to_string(),
                serde_json::json!({
                    "type": n(1), "queue": n(2), "due": n(3), "ivl": n(4), "reps": n(5),
                    "left": n(6), "flags": n(7), "odue": n(8), "odid": n(9), "data": data,
                }),
            );
        }
        notes.insert(guid, serde_json::json!({ "tags": tags, "cards": cards }));
    }
    serde_json::Value::Object(notes)
}

/// Runs scenario `name` as the generator: a target holding one note (guid `existing`, nextPos
/// 100) imports the seed with scheduling, then the package without. Returns `(got, expected)`.
fn run(name: &str) -> (serde_json::Value, serde_json::Value) {
    let (packages, expected) = scenario(name);
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    let mut note = col.new_note(basic).unwrap();
    note.fields[0] = "existing".into();
    note.fields[1] = "b".into();
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    let db = col.storage.db();
    db.execute("UPDATE cards SET id = 100000, nid = 1000, due = 1", [])
        .unwrap();
    db.execute("UPDATE notes SET id = 1000, guid = 'existing'", [])
        .unwrap();
    col.set_config(ConfigKey::NextNewCardPosition, &100u32)
        .unwrap();
    let imports = vec![
        import(&mut col, &packages[0], true),
        import(&mut col, &packages[1], false),
    ];
    let next_pos: Option<u32> = col.get_config(ConfigKey::NextNewCardPosition).unwrap();
    let got = serde_json::json!({
        "imports": imports,
        "notes": state(&col),
        "nextPosAfter": next_pos,
    });
    (got, expected)
}

#[test]
fn nosched_import_counts_from_the_package_next_pos_like_anki() {
    let (got, expected) = run("withNextPos");
    assert_eq!(got, expected);
}

#[test]
fn nosched_import_reads_a_missing_package_next_pos_as_zero_like_anki() {
    let (got, expected) = run("missingNextPos");
    assert_eq!(got, expected);
}
