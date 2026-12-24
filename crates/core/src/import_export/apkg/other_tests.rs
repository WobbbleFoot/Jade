//! P08.07 (A-P08.04): add-on data (`other`) on note types, decks and presets survives import
//! and export byte for byte; blobs over 64 KiB are dropped and reported.

use prost::Message;

use super::answers_tests::{patched_with, restore, try_import};
use super::tests::{col_in, col_without_stock};
use super::*;
use crate::import_export::foreign::proto::{DeckCommonProto, DeckConfigProto, NotetypeConfigProto};
use crate::import_export::foreign::{MAX_OTHER_BYTES, OtherKind};
use crate::import_export::package::PackageReader;
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ExportAnkiPackageOptions, ExportScope};

const NOTETYPE_OTHER: &[u8] = br#"{"myAddon":{"notetype":true}}"#;
const DECK_OTHER: &[u8] = br#"{"myAddon":"deck","n":[1,2,3]}"#;
const PRESET_OTHER: &[u8] = br#"{"myAddon":{"preset":42}}"#;

/// Puts `other` blobs on the fixture's "Basic" note type, "Lang" deck and its first preset.
fn with_others(dir: &TestDir, name: &str, preset_other: Vec<u8>) -> std::path::PathBuf {
    patched_with(dir, name, move |db| {
        let (id, blob): (i64, Vec<u8>) = db
            .query_row(
                "SELECT id, config FROM notetypes WHERE name = 'Basic'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        let mut c = NotetypeConfigProto::decode(blob.as_slice()).unwrap();
        c.other = NOTETYPE_OTHER.to_vec();
        db.execute(
            "UPDATE notetypes SET config = ?1 WHERE id = ?2",
            rusqlite::params![c.encode_to_vec(), id],
        )
        .unwrap();
        let (id, blob): (i64, Vec<u8>) = db
            .query_row(
                "SELECT id, common FROM decks WHERE name = 'Lang'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        let mut c = DeckCommonProto::decode(blob.as_slice()).unwrap();
        c.other = DECK_OTHER.to_vec();
        db.execute(
            "UPDATE decks SET common = ?1 WHERE id = ?2",
            rusqlite::params![c.encode_to_vec(), id],
        )
        .unwrap();
        let (id, blob): (i64, Vec<u8>) = db
            .query_row(
                "SELECT id, config FROM deck_config WHERE name = 'Fixture Preset'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        let mut c = DeckConfigProto::decode(blob.as_slice()).unwrap();
        c.other = preset_other;
        db.execute(
            "UPDATE deck_config SET config = ?1 WHERE id = ?2",
            rusqlite::params![c.encode_to_vec(), id],
        )
        .unwrap();
    })
}

fn read(path: &std::path::Path) -> crate::import_export::foreign::ImportSet {
    let mut reader = PackageReader::open(path).unwrap();
    crate::import_export::foreign::ImportSet::read_package(
        &mut reader,
        &crate::progress::JobContext::none(),
    )
    .unwrap()
}

fn other_of(
    set: &crate::import_export::foreign::ImportSet,
    kind: OtherKind,
    name: &str,
) -> Option<Vec<u8>> {
    let id = match kind {
        OtherKind::Notetype => set.notetypes.iter().find(|n| n.name == name)?.id.0,
        OtherKind::Deck => set.decks.iter().find(|d| d.name == name)?.id.0,
        OtherKind::Preset => set.presets.iter().find(|p| p.name == name)?.id.0,
    };
    set.others.get(kind, id).map(<[u8]>::to_vec)
}

fn export(col: &mut Collection, dir: &TestDir, legacy: bool) -> std::path::PathBuf {
    let out = dir.file(if legacy {
        "out-legacy.apkg"
    } else {
        "out-latest.apkg"
    });
    col.export_apkg(
        &out,
        ExportAnkiPackageOptions {
            scope: ExportScope::WholeCollection,
            with_scheduling: true,
            with_deck_configs: true,
            with_media: false,
            legacy,
        },
        &JobContext::none(),
    )
    .unwrap();
    out
}

#[test]
fn other_blobs_survive_import_and_export_unchanged() {
    let dir = TestDir::new();
    let pkg = with_others(&dir, "others", PRESET_OTHER.to_vec());
    let mut col = col_without_stock(&dir, 0);
    let log = try_import(&mut col, &pkg).unwrap();
    assert_eq!(log.dropped_other, 0);

    // Latest: byte-identical tag 255 blobs.
    let set = read(&export(&mut col, &dir, false));
    assert_eq!(
        other_of(&set, OtherKind::Notetype, "Basic").as_deref(),
        Some(NOTETYPE_OTHER)
    );
    assert_eq!(
        other_of(&set, OtherKind::Deck, "Lang").as_deref(),
        Some(DECK_OTHER)
    );
    assert_eq!(
        other_of(&set, OtherKind::Preset, "Fixture Preset").as_deref(),
        Some(PRESET_OTHER)
    );
    // Objects without add-on data stay without.
    assert_eq!(other_of(&set, OtherKind::Deck, "Default"), None);

    // Legacy: the keys come back as top-level JSON keys (read back into `other`).
    let set = read(&export(&mut col, &dir, true));
    let as_json =
        |b: Option<Vec<u8>>| serde_json::from_slice::<serde_json::Value>(&b.unwrap()).unwrap();
    assert_eq!(
        as_json(other_of(&set, OtherKind::Notetype, "Basic")),
        serde_json::from_slice::<serde_json::Value>(NOTETYPE_OTHER).unwrap()
    );
    assert_eq!(
        as_json(other_of(&set, OtherKind::Deck, "Lang")),
        serde_json::from_slice::<serde_json::Value>(DECK_OTHER).unwrap()
    );
    assert_eq!(
        as_json(other_of(&set, OtherKind::Preset, "Fixture Preset")),
        serde_json::from_slice::<serde_json::Value>(PRESET_OTHER).unwrap()
    );

    // Re-importing our own export keeps them (idempotent, nothing dropped).
    let dir2 = TestDir::new();
    let mut col2 = col_without_stock(&dir2, 0);
    try_import(&mut col2, &export(&mut col, &dir, false)).unwrap();
    let set = read(&export(&mut col2, &dir2, false));
    assert_eq!(
        other_of(&set, OtherKind::Notetype, "Basic").as_deref(),
        Some(NOTETYPE_OTHER)
    );
}

#[test]
fn other_blobs_over_64_kib_are_dropped_and_reported() {
    let dir = TestDir::new();
    let mut big = br#"{"myAddon":""#.to_vec();
    big.extend(std::iter::repeat_n(b'x', MAX_OTHER_BYTES));
    big.extend(br#""}"#);
    assert!(big.len() > MAX_OTHER_BYTES);
    let pkg = with_others(&dir, "big", big);
    let mut col = col_without_stock(&dir, 0);
    let log = try_import(&mut col, &pkg).unwrap();
    assert_eq!(log.dropped_other, 1);
    // A restore reads the same data and says the same (RESTORE-TELLS).
    let restored = restore(&dir, &pkg);
    assert_eq!((restored.fixed_values, restored.dropped_other), (0, 1));
    let set = read(&export(&mut col, &dir, false));
    assert_eq!(other_of(&set, OtherKind::Preset, "Fixture Preset"), None);
    // The others under the cap are kept.
    assert_eq!(
        other_of(&set, OtherKind::Notetype, "Basic").as_deref(),
        Some(NOTETYPE_OTHER)
    );
}

/// With `JADE_OTHER_DIR` set: imports `anki-addon-{latest,legacy}.apkg` (written by
/// `tools/parity/check_other.py make`) and writes our re-exports `jade-addon-*.apkg` there,
/// for `check_other.py check` to import into real Anki and look for the add-on keys.
#[test]
fn other_blobs_for_the_anki_cross_check() {
    let Some(base) = std::env::var_os("JADE_OTHER_DIR") else {
        return;
    };
    let base = std::path::PathBuf::from(base);
    for source in ["latest", "legacy"] {
        let input = base.join(format!("anki-addon-{source}.apkg"));
        let dir = TestDir::new();
        let mut col = col_in(&dir, 0);
        try_import(&mut col, &input).unwrap();
        for (legacy, format) in [(false, "latest"), (true, "legacy")] {
            let out = export(&mut col, &dir, legacy);
            std::fs::copy(
                out,
                base.join(format!("jade-addon-{source}-to-{format}.apkg")),
            )
            .unwrap();
        }
    }
}
