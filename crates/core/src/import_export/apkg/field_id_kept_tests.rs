//! APKG-FIELD-ID-MATCH / CCR-FIELD-ID: the package's field and template ids survive import and
//! export unchanged (fixtures: `tools/parity/gen_apkg_field_id.py`).

use super::field_id_tests::{SOURCE_ID, TestDir, col_without_stock, run, state};
use super::*;

fn ids(nt: &Notetype, v: &mut serde_json::Value) {
    v["fieldIds"] = nt.fields.iter().map(|f| f.config.id).collect();
    v["templateIds"] = nt.templates.iter().map(|t| t.config.id).collect();
}

/// The package's field and template ids are kept, exactly (CCR-FIELD-ID).
#[test]
fn the_packages_ids_are_kept() {
    for name in [
        "renameField",
        "renameFieldLegacy",
        "renameTemplate",
        "addedTwice",
    ] {
        let (_dir, col, expected) = run(name);
        assert_eq!(state(&col, Some(&ids)), expected, "{name}");
    }
}

/// Exported ids come back unchanged, in both formats: Jade → .apkg → a fresh collection.
#[test]
fn ids_round_trip_through_an_export() {
    for legacy in [false, true] {
        let (_dir, mut col, _) = run("renameField");
        let source = col.get_notetype(NotetypeId(SOURCE_ID)).unwrap().unwrap();
        let dir = TestDir::new();
        let out = dir.file("round.apkg");
        let options = crate::import_export::ExportAnkiPackageOptions {
            scope: crate::import_export::ExportScope::WholeCollection,
            with_scheduling: true,
            with_deck_configs: true,
            with_media: true,
            legacy,
        };
        col.export_apkg(&out, options, &JobContext::none()).unwrap();
        let other_dir = TestDir::new();
        let mut other = col_without_stock(&other_dir, 0);
        other
            .import_apkg(
                &out,
                ImportAnkiPackageOptions::default(),
                &JobContext::none(),
            )
            .unwrap();
        let back = other.get_notetype(NotetypeId(SOURCE_ID)).unwrap().unwrap();
        let ids = |nt: &Notetype| {
            (
                nt.fields.iter().map(|f| f.config.id).collect::<Vec<_>>(),
                nt.templates.iter().map(|t| t.config.id).collect::<Vec<_>>(),
            )
        };
        assert!(
            ids(&source).0.iter().all(Option::is_some),
            "legacy {legacy}"
        );
        assert_eq!(ids(&back), ids(&source), "legacy {legacy}");
    }
}
