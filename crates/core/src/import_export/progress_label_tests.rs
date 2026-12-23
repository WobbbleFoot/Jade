//! IMPORT-PROGRESS-LABELS: every progress label an import or export reports is a key the
//! import/export sheets resolve (`progressLabel()`, app/src/features/import/strings.ts
//! `PROGRESS`); any other label shows the sheet's generic fallback sentence.

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

use super::colpkg_media_name_tests::{Fixture, package_with_media, profile};
use super::package::test_writer::TestDir;
use super::{
    ExportAnkiPackageOptions, ExportNoteCsvOptions, ExportScope, ImportAnkiPackageOptions,
    import_colpkg,
};
use crate::collection::{Collection, CollectionBuilder};
use crate::progress::{CancellationToken, JobContext};
use crate::time::TimestampSecs;

/// The keys of `PROGRESS` in app/src/features/import/strings.ts, copied by hand (the
/// independent source: the UI). Keep in step with that map.
const UI_PROGRESS_KEYS: &[&str] = &[
    "progress.importingNotes",
    "progress.importingCards",
    "progress.importingMedia",
    "progress.exportingNotes",
    "progress.exportingMedia",
    "progress.gatheringMedia",
    "progress.writingFile",
    "progress.backup",
];

/// A job that records every label it is sent.
fn recording_job() -> (JobContext, Arc<Mutex<BTreeSet<String>>>) {
    let seen = Arc::new(Mutex::new(BTreeSet::new()));
    let sink = Arc::clone(&seen);
    let job = JobContext::new(CancellationToken::new(), move |p| {
        sink.lock().unwrap().insert(p.label.clone());
    });
    (job, seen)
}

fn fixture_apkg() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/latest.apkg")
}

/// Runs an `.apkg` import, an `.apkg` export (media included), a CSV export, a CSV import and
/// a `.colpkg` restore (media included) with one recording job; returns every label seen.
fn labels_of_every_import_and_export() -> BTreeSet<String> {
    let dir = TestDir::new();
    let (job, seen) = recording_job();
    let mut col: Collection = CollectionBuilder::new(dir.file("col.anki2"))
        .build()
        .unwrap();

    col.import_apkg(&fixture_apkg(), ImportAnkiPackageOptions::default(), &job)
        .unwrap();
    col.export_apkg(
        &dir.file("out.apkg"),
        ExportAnkiPackageOptions {
            scope: ExportScope::WholeCollection,
            with_scheduling: true,
            with_deck_configs: true,
            with_media: true,
            legacy: false,
        },
        &job,
    )
    .unwrap();
    let csv = dir.file("out.txt");
    col.export_note_csv(
        &csv,
        ExportNoteCsvOptions {
            scope: ExportScope::WholeCollection,
            with_html: true,
            with_tags: true,
            with_deck: false,
            with_notetype: false,
            with_guid: false,
        },
        &job,
    )
    .unwrap();
    let input = dir.file("in.txt");
    std::fs::write(&input, "one\ttwo\nthree\tfour\n").unwrap();
    let meta = col.get_csv_metadata(&input, None, None, None).unwrap();
    col.import_csv(&input, meta, &job).unwrap();

    let restore_root = dir.path().join("restore");
    let package = package_with_media(&restore_root, Fixture::Latest, &[("a.png", b"png")]);
    let target = profile(&restore_root);
    import_colpkg(
        &package,
        &target.col,
        &target.media,
        &target.backup,
        TimestampSecs(0),
        &job,
    )
    .unwrap();

    seen.lock().unwrap().clone()
}

#[test]
fn every_import_and_export_progress_label_is_a_key_the_import_sheet_knows() {
    let labels = labels_of_every_import_and_export();
    let unknown: Vec<&String> = labels
        .iter()
        .filter(|l| !UI_PROGRESS_KEYS.contains(&l.as_str()))
        .collect();
    assert!(
        unknown.is_empty(),
        "labels the import sheet can't resolve: {unknown:?}"
    );
    // Not vacuous: every phase the core reports for these jobs was seen.
    for expected in [
        "progress.importingNotes",
        "progress.importingMedia",
        "progress.exportingNotes",
        "progress.exportingMedia",
    ] {
        assert!(
            labels.contains(expected),
            "{expected} never reported: {labels:?}"
        );
    }
}

/// PROGRESS-CONST-HOME: every label constant in `progress_label`, including the card
/// generation's `IMPORTING_CARDS` (reported only when an import generates cards, so the run
/// above may not see it), is a key the import sheet knows.
#[test]
fn every_progress_label_constant_is_a_key_the_import_sheet_knows() {
    use super::progress_label::{
        EXPORTING_MEDIA, EXPORTING_NOTES, IMPORTING_CARDS, IMPORTING_MEDIA, IMPORTING_NOTES,
    };
    for label in [
        IMPORTING_NOTES,
        IMPORTING_CARDS,
        IMPORTING_MEDIA,
        EXPORTING_NOTES,
        EXPORTING_MEDIA,
    ] {
        assert!(
            UI_PROGRESS_KEYS.contains(&label),
            "{label} is not a key the import sheet knows"
        );
    }
}
