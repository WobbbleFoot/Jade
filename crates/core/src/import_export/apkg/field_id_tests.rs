//! APKG-FIELD-ID-MATCH: an `.apkg` whose note type has renamed or added fields/templates, without
//! merging. The expected states are what real Anki 26.09.4 left behind
//! (`tools/parity/gen_apkg_field_id.py` -> `crates/testkit/fixtures/parity/packages/
//! apkg_field_id.json`); the generator's header explains each package and scenario.

pub(super) use super::tests::{col_without_stock, fixture};
use super::*;
pub(super) use crate::import_export::package::test_writer::TestDir;

const GUID: &str = "fidguid";
pub(super) const SOURCE_ID: i64 = 1_795_700_000_001;

fn scenario(name: &str) -> (Vec<String>, serde_json::Value) {
    let doc: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixture("apkg_field_id.json")).unwrap()).unwrap();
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

/// The generator's options: merge off, note types always updated.
fn import(col: &mut Collection, package: &str) {
    let options = ImportAnkiPackageOptions {
        with_scheduling: true,
        merge_notetypes: false,
        update_notetypes: UpdateCondition::Always,
        ..ImportAnkiPackageOptions::default()
    };
    col.import_apkg(&fixture(package), options, &JobContext::none())
        .unwrap();
}

fn notetypes(col: &Collection) -> Vec<Notetype> {
    let mut all: Vec<Notetype> = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .map(|e| col.get_notetype(e.id).unwrap().unwrap())
        .collect();
    // The source first, then by id (Anki's copies get later wall-clock ids; ours come from the
    // test clock).
    all.sort_by_key(|nt| (nt.id.0 != SOURCE_ID, nt.id.0));
    all
}

/// The generator's `state()`, with or without the field/template ids.
/// Adds a note type's field and template ids to its state.
pub(super) type AddIds = dyn Fn(&Notetype, &mut serde_json::Value);

/// `with_ids` adds the id lists (kept out of here so this file builds on the base too).
pub(super) fn state(col: &Collection, with_ids: Option<&AddIds>) -> serde_json::Value {
    let nts: Vec<serde_json::Value> = notetypes(col)
        .iter()
        .map(|nt| {
            let notes: i64 = col
                .storage
                .db()
                .query_row("SELECT count() FROM notes WHERE mid = ?1", [nt.id.0], |r| {
                    r.get(0)
                })
                .unwrap();
            let mut v = serde_json::json!({
                "isSource": nt.id.0 == SOURCE_ID,
                "originalId": nt.config.original_id.map(|id| id.0),
                "fieldNames": nt.fields.iter().map(|f| f.name.clone()).collect::<Vec<_>>(),
                "templateNames": nt.templates.iter().map(|t| t.name.clone()).collect::<Vec<_>>(),
                "notes": notes,
            });
            if let Some(add) = with_ids {
                add(nt, &mut v);
            }
            v
        })
        .collect();
    let nid = col.note_id_by_guid(GUID).unwrap().unwrap();
    let note = col.get_note(nid).unwrap().unwrap();
    serde_json::json!({
        "notetypes": nts,
        "noteOnSource": note.notetype_id.0 == SOURCE_ID,
        "noteFields": note.fields,
    })
}

fn without_ids(mut expected: serde_json::Value) -> serde_json::Value {
    for nt in expected["notetypes"].as_array_mut().unwrap() {
        let o = nt.as_object_mut().unwrap();
        o.remove("fieldIds");
        o.remove("templateIds");
    }
    expected
}

/// Runs scenario `name` in a fresh collection; the directory holds the collection file.
pub(super) fn run(name: &str) -> (TestDir, Collection, serde_json::Value) {
    let (packages, expected) = scenario(name);
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    for p in &packages {
        import(&mut col, p);
    }
    (dir, col, expected)
}

/// The match itself (names, counts, original ids): red on the base, which matched by name.
fn check(name: &str) {
    let (_dir, col, expected) = run(name);
    assert_eq!(state(&col, None), without_ids(expected), "{name}");
}

#[test]
fn a_renamed_field_with_the_same_id_is_updated_in_place() {
    check("renameField");
}

#[test]
fn a_renamed_field_from_a_legacy_package_is_updated_in_place() {
    check("renameFieldLegacy");
}

#[test]
fn a_renamed_template_with_the_same_id_is_updated_in_place() {
    check("renameTemplate");
}

#[test]
fn an_added_field_makes_one_copy_that_remembers_its_source() {
    check("addedOnce");
}

#[test]
fn importing_a_changed_note_type_twice_reuses_the_earlier_copy() {
    check("addedTwice");
}

/// A copy this import makes takes the next id from the clock; a later note type of the package
/// with exactly that id must still be added (under a fresh id), not fail the whole import with a
/// Conflict (Anki would overwrite the copy there: see the comment in `import_notetypes`).
#[test]
fn a_copy_made_earlier_in_the_import_does_not_block_a_later_note_type() {
    use crate::collection::CollectionBuilder;
    use crate::import_export::{ExportAnkiPackageOptions, ExportScope};
    use crate::notetype::StockNotetypeKind;
    use crate::time::FixedClock;
    use std::sync::Arc;

    const DST_NOW_SECS: i64 = 1_800_000_000;
    let later_id = DST_NOW_SECS * 1000; // the id the target's clock hands out first
    let dir = TestDir::new();

    // The package: note type X (id 1000) and Y (id = later_id), one note each.
    let mut src = CollectionBuilder::new(dir.file("src.anki2"))
        .clock(Arc::new(FixedClock::at_secs(1_700_000_000)))
        .build()
        .unwrap();
    src.remove_all_notetypes_for_test().unwrap();
    for (id, name) in [(1000, "X"), (later_id, "Y")] {
        let mut nt = src.stock_notetype(StockNotetypeKind::Basic).unwrap();
        nt.id = NotetypeId(id);
        nt.name = name.into();
        src.add_notetype_inner(&mut nt).unwrap();
        let mut note = src.new_note(NotetypeId(id)).unwrap();
        note.fields[0] = name.into();
        src.add_note(&mut note, DeckId(1)).unwrap();
    }
    let pkg = dir.file("pkg.apkg");
    let options = ExportAnkiPackageOptions {
        scope: ExportScope::WholeCollection,
        with_scheduling: false,
        with_deck_configs: false,
        with_media: false,
        legacy: false,
    };
    src.export_apkg(&pkg, options, &JobContext::none()).unwrap();

    // The target has a different note type under id 1000, so X is copied under a new id.
    let mut dst = CollectionBuilder::new(dir.file("dst.anki2"))
        .clock(Arc::new(FixedClock::at_secs(DST_NOW_SECS)))
        .build()
        .unwrap();
    dst.remove_all_notetypes_for_test().unwrap();
    let mut other = dst
        .stock_notetype(StockNotetypeKind::BasicAndReversed)
        .unwrap();
    other.id = NotetypeId(1000);
    other.name = "Ours".into();
    dst.add_notetype_inner(&mut other).unwrap();

    dst.import_apkg(
        &pkg,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    let names: Vec<String> = notetypes(&dst).into_iter().map(|nt| nt.name).collect();
    assert_eq!(names.len(), 3, "{names:?}");
    for name in ["X", "Y"] {
        let nid: i64 = dst
            .storage
            .db()
            .query_row("SELECT n.mid FROM notes n WHERE n.sfld = ?1", [name], |r| {
                r.get(0)
            })
            .unwrap();
        let nt = dst.get_notetype(NotetypeId(nid)).unwrap().unwrap();
        assert!(nt.name.starts_with(name), "{name} note on {}", nt.name);
    }
}
