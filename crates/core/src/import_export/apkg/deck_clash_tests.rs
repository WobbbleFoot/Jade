//! APKG-DECK-UPDATE-PARITY-b: an `.apkg` deck whose name is taken by one of ours of the other
//! kind is named "<name> <import time in seconds>" and its subdecks follow; a deck whose closest
//! existing ancestor is filtered goes under a new normal "<ancestor> <seconds>", as in Anki
//! (`rslib/src/import_export/package/apkg/import/decks.rs:28`, `:63-88`, `:119-124`,
//! `:148-173`). The expected names are what real Anki 26.09.4 reported
//! (`tools/parity/gen_apkg_decks.py` `clashScenarios` -> `apkg_decks.json`); the suffix comes
//! from the collection's clock, so a fixed clock gives an exact name.

use std::sync::Arc;

use super::tests::fixture;
use super::*;
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::TestDir;
use crate::time::FixedClock;

/// The import's instant in every test: the suffix is "1795600000".
const NOW: i64 = 1_795_600_000;
const SUFFIX: &str = " 1795600000";

fn clash_scenario(name: &str) -> serde_json::Value {
    let doc: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixture("apkg_decks.json")).unwrap()).unwrap();
    doc["clashScenarios"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == name)
        .unwrap()
        .clone()
}

fn try_import(col: &mut Collection, scenario: &str, side: &str) -> Result<()> {
    let pkg = fixture(&format!("apkg_decks_{scenario}_{side}.apkg"));
    col.import_apkg(
        &pkg,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .map(|_| ())
}

fn import(col: &mut Collection, scenario: &str, side: &str) {
    try_import(col, scenario, side).unwrap();
}

/// A collection at `NOW` holding the scenario's "ours" package (k7: also our normal
/// "F <suffix>", the name the clash will want).
fn target(dir: &TestDir, scenario: &str) -> Collection {
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .build()
        .unwrap();
    import(&mut col, scenario, "ours");
    if scenario == "k7" {
        col.add_deck(&format!("F{SUFFIX}")).unwrap();
    }
    col
}

fn show(name: &str) -> String {
    name.replace(SUFFIX, " <unique suffix>")
}

/// The fixture's view: deck names (filtered marked) and, per package note, its card's deck.
fn observed(col: &Collection, scenario: &str) -> serde_json::Value {
    let mut names: Vec<String> = col
        .get_all_decks()
        .unwrap()
        .into_iter()
        .map(|d| show(&d.name) + if d.is_filtered() { " [filtered]" } else { "" })
        .collect();
    names.sort();
    let deck_name = |id: i64| show(&col.get_deck(DeckId(id)).unwrap().unwrap().name);
    let mut cards = serde_json::Map::new();
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT n.flds, c.did, c.odid FROM cards c JOIN notes n ON n.id = c.nid")
        .unwrap();
    let rows: Vec<(String, i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap();
    for (flds, did, odid) in rows {
        let front = flds.split('\x1f').next().unwrap().to_owned();
        if front.starts_with(&format!("{scenario} ")) {
            let original = (odid != 0).then(|| deck_name(odid));
            cards.insert(
                front,
                serde_json::json!({"deck": deck_name(did), "originalDeck": original}),
            );
        }
    }
    serde_json::json!({"deckNames": names, "cards": cards})
}

#[test]
fn kind_clashes_match_real_anki() {
    let mut failures = Vec::new();
    for k in ["k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8"] {
        let want = &clash_scenario(k)["output"];
        let dir = TestDir::new();
        let mut col = target(&dir, k);
        let anki = serde_json::json!({"deckNames": want["deckNames"], "cards": want["cards"]});
        if let Err(err) = try_import(&mut col, k, "theirs") {
            failures.push(format!("{k}: import failed: {err}"));
            continue;
        }
        let ours = observed(&col, k);
        if ours != anki {
            failures.push(format!("{k}:\n  ours {ours}\n  anki {anki}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{} scenario(s) differ from Anki 26.09.4:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// MASTER'S CONDITION: the suffix is the collection clock's second, exactly.
#[test]
fn the_suffix_is_the_import_time_from_the_collection_clock() {
    let dir = TestDir::new();
    let mut col = target(&dir, "k1");
    import(&mut col, "k1", "theirs");
    let renamed = col.get_deck_by_name("F 1795600000").unwrap().unwrap();
    assert!(!renamed.is_filtered());
    let child = col.get_deck_by_name("F 1795600000::c").unwrap().unwrap();
    assert!(!child.is_filtered());
    assert!(col.get_deck_by_name("F").unwrap().unwrap().is_filtered());
    assert!(col.get_deck_by_name("F+").unwrap().is_none());
}

/// Anki's own unit test `parents` (decks.rs:204-239, suffix "★" there; here the clock's).
#[test]
fn mirrors_the_reference_parents_test() {
    let dir = TestDir::new();
    let mut col = target(&dir, "k8");
    import(&mut col, "k8", "theirs");
    let names: HashSet<String> = col
        .get_all_decks()
        .unwrap()
        .into_iter()
        .map(|d| d.name)
        .collect();
    // missing parents get created
    assert!(names.contains("unknown parent"));
    // ... and uniquified if their existing counterparts are filtered
    assert!(names.contains("filtered 1795600000"));
    assert!(names.contains("filtered 1795600000::child"));
    // the case of existing parents is matched
    assert!(names.contains("PARENT::child"));
    // the case of imported parents is matched, regardless of pass order
    assert!(names.contains("new parent::child"));
}

/// One undo gives back the deck table byte for byte (renamed decks, moved children, the new
/// "<ancestor> <suffix>" parent).
#[test]
fn undoing_a_clash_import_restores_the_deck_rows() {
    let rows = |col: &Collection| -> Vec<(i64, String, i64, i64, String, String)> {
        let mut stmt = col
            .storage
            .db()
            .prepare("SELECT id, name, mtime_secs, usn, common, kind FROM decks ORDER BY id")
            .unwrap();
        stmt.query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap()
    };
    for k in ["k1", "k4", "k8"] {
        let dir = TestDir::new();
        let mut col = target(&dir, k);
        let before = rows(&col);
        import(&mut col, k, "theirs");
        assert_ne!(rows(&col), before, "{k}: the import added decks");
        col.undo().unwrap();
        assert_eq!(rows(&col), before, "{k}");
    }
}
