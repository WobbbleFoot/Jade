//! IO-ROUNDTRIP: an Image Occlusion note survives `.apkg` export and re-import (both formats,
//! both occlusion modes): same masks, image reference, extra fields, media bytes and note type.

use std::sync::Arc;

use super::*;
use crate::collection::CollectionBuilder;
use crate::ids::NoteId;
use crate::image_occlusion::{ImageOcclusionNote, Occlusion, OcclusionShape};
use crate::import_export::ImportAnkiPackageOptions;
use crate::import_export::package::test_writer::TestDir;
use crate::notetype::StockNotetypeKind;
use crate::time::FixedClock;

const IMAGE_BYTES: &[u8] = b"\x89PNG\r\n\x1a\nio-roundtrip-bytes";

fn col(dir: &TestDir, name: &str) -> Collection {
    CollectionBuilder::new(dir.file(name))
        .clock(Arc::new(FixedClock::at_secs(1_800_000_000)))
        .build()
        .unwrap()
}

fn rect(left: f32, top: f32) -> OcclusionShape {
    OcclusionShape::Rect {
        left,
        top,
        width: 0.25,
        height: 0.125,
        angle: None,
        fill: None,
    }
}

fn sample(image: String, occlude_inactive: bool) -> ImageOcclusionNote {
    ImageOcclusionNote {
        image,
        occlusions: vec![
            Occlusion {
                ordinal: 1,
                shapes: vec![rect(0.125, 0.25), rect(0.5, 0.5)],
            },
            Occlusion {
                ordinal: 2,
                shapes: vec![OcclusionShape::Ellipse {
                    left: 0.5,
                    top: 0.25,
                    rx: 0.0625,
                    ry: 0.125,
                    angle: None,
                    fill: None,
                }],
            },
            Occlusion {
                ordinal: 3,
                shapes: vec![OcclusionShape::Polygon {
                    points: vec![(0.25, 0.25), (0.75, 0.25), (0.5, 0.75)],
                    angle: None,
                    fill: None,
                }],
            },
        ],
        header: "<b>Heart</b>".into(),
        back_extra: "see p. 4".into(),
        tags: vec!["anatomy".into()],
        occlude_inactive,
    }
}

type NotetypeShape = (
    String,
    String,
    Vec<(String, Option<u32>)>,
    Vec<(String, String, String)>,
);

fn notetype_shape(c: &Collection, n: NoteId) -> NotetypeShape {
    let nt = c
        .get_notetype(c.get_note(n).unwrap().unwrap().notetype_id)
        .unwrap()
        .unwrap();
    assert_eq!(
        nt.config.original_stock_kind,
        Some(StockNotetypeKind::ImageOcclusion)
    );
    (
        nt.name.clone(),
        nt.config.css.clone(),
        nt.fields
            .iter()
            .map(|f| (f.name.clone(), f.config.tag))
            .collect(),
        nt.templates
            .iter()
            .map(|t| {
                (
                    t.name.clone(),
                    t.config.q_format.clone(),
                    t.config.a_format.clone(),
                )
            })
            .collect(),
    )
}

fn round_trip(legacy: bool, occlude_inactive: bool) {
    let dir = TestDir::new();
    let mut src = col(&dir, "src.anki2");
    let name = src.add_media_file("heart.png", IMAGE_BYTES).unwrap();
    let want = sample(name, occlude_inactive);
    let id = src
        .add_image_occlusion_note(want.clone(), DeckId(1))
        .unwrap()
        .output;
    assert_eq!(src.get_image_occlusion_note(id).unwrap(), want, "source");

    let out = dir.file("io.apkg");
    let opts = ExportAnkiPackageOptions {
        scope: ExportScope::WholeCollection,
        with_scheduling: true,
        with_deck_configs: true,
        with_media: true,
        legacy,
    };
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();
    // `tools/parity/check_io_import.py` feeds these to real Anki.
    if let Ok(d) = std::env::var("JADE_EXPORT_DIR") {
        let name = format!(
            "io-{}-{}.apkg",
            ["latest", "legacy"][usize::from(legacy)],
            occlude_inactive
        );
        std::fs::copy(&out, std::path::Path::new(&d).join(name)).unwrap();
    }

    // No stock note types in the target: src and dst share the test clock, so their stock ids
    // used to collide and the import reused dst's own Image Occlusion. With Anki's random field
    // ids (APKG-FIELD-ID-MATCH) that type no longer matches, so the package's type is compared.
    let mut dst = col(&dir, "dst.anki2");
    dst.remove_all_notetypes_for_test().unwrap();
    dst.import_apkg(
        &out,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();

    let guid = src.get_note(id).unwrap().unwrap().guid;
    let nid: i64 = dst
        .storage
        .db()
        .query_row("SELECT id FROM notes WHERE guid = ?1", [&guid], |r| {
            r.get(0)
        })
        .unwrap();
    let got = dst.get_image_occlusion_note(NoteId(nid)).unwrap();
    assert_eq!(got, want);
    let path = dst.media_file_path(&got.image).unwrap();
    assert_eq!(std::fs::read(path).unwrap(), IMAGE_BYTES);
    assert_eq!(notetype_shape(&dst, NoteId(nid)), notetype_shape(&src, id));
    let cards: i64 = dst
        .storage
        .db()
        .query_row("SELECT count(*) FROM cards WHERE nid = ?1", [nid], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(cards, 3);
}

#[test]
fn io_note_round_trips_latest_hide_all_guess_one() {
    round_trip(false, true);
}

#[test]
fn io_note_round_trips_latest_hide_one() {
    round_trip(false, false);
}

#[test]
fn io_note_round_trips_legacy_hide_all_guess_one() {
    round_trip(true, true);
}

#[test]
fn io_note_round_trips_legacy_hide_one() {
    round_trip(true, false);
}

/// A deck exported by real Anki 26.09.4 (`tools/parity/gen_io_package.py`) imports as an IO note.
#[test]
fn real_anki_io_package_imports() {
    let pkgs = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages");
    let expected: serde_json::Value =
        serde_json::from_slice(&std::fs::read(pkgs.join("io.json")).unwrap()).unwrap();
    let dir = TestDir::new();
    let mut dst = col(&dir, "dst.anki2");
    dst.import_apkg(
        &pkgs.join("io.apkg"),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    let guid = expected["guid"].as_str().unwrap();
    let find = |c: &Collection| -> i64 {
        c.storage
            .db()
            .query_row("SELECT id FROM notes WHERE guid = ?1", [guid], |r| r.get(0))
            .unwrap()
    };
    let nid = find(&dst);
    let got = dst.get_image_occlusion_note(NoteId(nid)).unwrap();
    assert_eq!(got.image, "heart.png");
    assert_eq!(got.header, "<b>Heart</b>");
    assert_eq!(got.back_extra, "see p. 4");
    assert_eq!(got.tags, ["anatomy"]);
    assert!(got.occlude_inactive);
    let counts: Vec<usize> = got.occlusions.iter().map(|o| o.shapes.len()).collect();
    assert_eq!(counts, [2, 1]);
    let cards: i64 = dst
        .storage
        .db()
        .query_row("SELECT count(*) FROM cards WHERE nid = ?1", [nid], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(cards, expected["cards"].as_i64().unwrap());
    assert!(dst.media_file_path("heart.png").unwrap().exists());
    // Second hop: our own export of the imported note comes back identical.
    let out = dir.file("again.apkg");
    let opts = ExportAnkiPackageOptions {
        scope: ExportScope::WholeCollection,
        with_scheduling: true,
        with_deck_configs: true,
        with_media: true,
        legacy: false,
    };
    dst.export_apkg(&out, opts, &JobContext::none()).unwrap();
    let mut third = col(&dir, "third.anki2");
    third
        .import_apkg(
            &out,
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap();
    let got3 = third
        .get_image_occlusion_note(NoteId(find(&third)))
        .unwrap();
    assert_eq!(got3, got);
}

/// Round 1: the realistic case, a target that has its own stock note types (a different clock,
/// so no id collides). The package's Image Occlusion doesn't match the target's (its random
/// field ids differ, as between two real collections), so the import copies it as
/// "Image Occlusion+" and the note keeps its occlusions there; the target's own type is
/// untouched.
#[test]
fn io_note_imports_as_a_plus_copy_next_to_the_targets_own_stock_type() {
    for legacy in [false, true] {
        let dir = TestDir::new();
        let mut src = col(&dir, "src.anki2");
        let name = src.add_media_file("heart.png", IMAGE_BYTES).unwrap();
        let want = sample(name, true);
        let id = src
            .add_image_occlusion_note(want.clone(), DeckId(1))
            .unwrap()
            .output;
        let out = dir.file("io.apkg");
        let opts = ExportAnkiPackageOptions {
            scope: ExportScope::WholeCollection,
            with_scheduling: true,
            with_deck_configs: true,
            with_media: true,
            legacy,
        };
        src.export_apkg(&out, opts, &JobContext::none()).unwrap();

        let mut dst = CollectionBuilder::new(dir.file("dst.anki2"))
            .clock(Arc::new(FixedClock::at_secs(1_810_000_000)))
            .build()
            .unwrap();
        let own_io = |c: &Collection| {
            c.get_notetype_names()
                .unwrap()
                .into_iter()
                .map(|e| c.get_notetype(e.id).unwrap().unwrap())
                .find(|nt| nt.name == "Image Occlusion")
                .unwrap()
        };
        let before = own_io(&dst);
        dst.import_apkg(
            &out,
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap();
        let guid = src.get_note(id).unwrap().unwrap().guid;
        let nid: i64 = dst
            .storage
            .db()
            .query_row("SELECT id FROM notes WHERE guid = ?1", [&guid], |r| {
                r.get(0)
            })
            .unwrap();
        let (name, css, fields, templates) = notetype_shape(&dst, NoteId(nid));
        let (_, src_css, src_fields, src_templates) = notetype_shape(&src, id);
        assert_eq!(name, "Image Occlusion+", "legacy {legacy}");
        assert_eq!(
            (css, fields, templates),
            (src_css, src_fields, src_templates)
        );
        assert_eq!(dst.get_image_occlusion_note(NoteId(nid)).unwrap(), want);
        assert_eq!(own_io(&dst), before, "legacy {legacy}");
    }
}
