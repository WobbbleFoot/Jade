//! Package reader tests (P08.01). Version detection and extraction follow ANALYSIS §20.1 (RULE).
//! Zip-slip / zip-bomb tests live in the `security` module so gate G4 runs them.

use serde_json::json;

use super::limits::ReadLimits;
use super::media::PackageMediaEntry;
use super::test_writer::{
    Method, PackageSpec, TestDir, meta, read_marker, sha1, sqlite_with_marker, write_zip, zstd,
};
use super::*;
use crate::collection::Collection;
use crate::error::{AppError, AppErrorKind};
use crate::import_export::PackageVersion;

fn reason(err: &AppError) -> &str {
    assert_eq!(err.kind, AppErrorKind::ImportFailed, "{err:?}");
    err.details
        .as_ref()
        .and_then(|details| details.get("reason"))
        .and_then(|reason| reason.as_str())
        .unwrap_or_default()
}

fn open(spec: &PackageSpec) -> (TestDir, PackageReader) {
    let dir = TestDir::new();
    let path = dir.file("deck.apkg");
    spec.write(&path);
    let reader = PackageReader::open(&path).unwrap();
    (dir, reader)
}

fn open_raw(
    entries: &[(&str, &[u8], Method)],
    limits: ReadLimits,
) -> crate::error::Result<PackageReader> {
    let dir = TestDir::new();
    let path = dir.file("raw.apkg");
    write_zip(&path, entries);
    PackageReader::open_with_limits(&path, limits)
}

// ---- version detection (ANALYSIS §20.1 detection order) ----

#[test]
fn analysis_20_1_legacy1_without_meta_is_detected_from_collection_anki2() {
    let (_dir, reader) = open(&PackageSpec::new(PackageVersion::Legacy1));
    assert_eq!(reader.version(), PackageVersion::Legacy1);
}

#[test]
fn analysis_20_1_legacy2_without_meta_is_detected_from_collection_anki21() {
    let spec = PackageSpec::new(PackageVersion::Legacy2).with_meta(false);
    let (_dir, reader) = open(&spec);
    assert_eq!(reader.version(), PackageVersion::Legacy2);
}

#[test]
fn analysis_20_1_legacy2_without_dummy_anki2_is_detected() {
    let spec = PackageSpec::new(PackageVersion::Legacy2)
        .with_meta(false)
        .with_dummy(false);
    let (_dir, reader) = open(&spec);
    assert_eq!(reader.version(), PackageVersion::Legacy2);
}

#[test]
fn analysis_20_1_meta_v2_with_dummy_anki2_is_legacy2() {
    // Modern Anki's "legacy" export: meta v2 + collection.anki21 + dummy collection.anki2.
    let spec = PackageSpec::new(PackageVersion::Legacy2).with_meta(true);
    let (_dir, reader) = open(&spec);
    assert_eq!(reader.version(), PackageVersion::Legacy2);
}

#[test]
fn analysis_20_1_meta_v3_is_latest() {
    let (_dir, reader) = open(&PackageSpec::new(PackageVersion::Latest));
    assert_eq!(reader.version(), PackageVersion::Latest);
    assert!(reader.is_zstd());
}

#[test]
fn analysis_20_1_meta_version_wins_over_file_names() {
    // meta says Legacy 1 even though collection.anki21 exists: meta is authoritative.
    let real = sqlite_with_marker("real");
    let reader = open_raw(
        &[
            ("meta", &meta(1), Method::Stored),
            ("collection.anki2", &real, Method::Deflated),
            ("collection.anki21", &real, Method::Deflated),
        ],
        ReadLimits::default(),
    )
    .unwrap();
    assert_eq!(reader.version(), PackageVersion::Legacy1);
}

#[test]
fn analysis_20_1_unknown_meta_version_is_too_new() {
    let real = sqlite_with_marker("real");
    for version in [4, 99] {
        let err = open_raw(
            &[
                ("meta", &meta(version), Method::Stored),
                ("collection.anki21b", &zstd(&real), Method::Stored),
            ],
            ReadLimits::default(),
        )
        .unwrap_err();
        assert_eq!(reason(&err), "tooNew");
        assert_eq!(err.details.unwrap()["version"], json!(version));
    }
}

#[test]
fn analysis_20_1_meta_version_0_is_too_new() {
    // An empty `meta` decodes to version 0 (VERSION_UNKNOWN), like Anki we refuse it.
    let real = sqlite_with_marker("real");
    let err = open_raw(
        &[
            ("meta", &[], Method::Stored),
            ("collection.anki21b", &zstd(&real), Method::Stored),
        ],
        ReadLimits::default(),
    )
    .unwrap_err();
    assert_eq!(reason(&err), "tooNew");
}

#[test]
fn undecodable_meta_is_corrupt() {
    let real = sqlite_with_marker("real");
    let err = open_raw(
        &[
            ("meta", &[0xff, 0xff, 0xff], Method::Stored),
            ("collection.anki21b", &zstd(&real), Method::Stored),
        ],
        ReadLimits::default(),
    )
    .unwrap_err();
    assert_eq!(reason(&err), "corrupt");
}

#[test]
fn missing_collection_for_detected_version_is_rejected() {
    // meta says Latest but only the dummy is present.
    let dummy = sqlite_with_marker("dummy");
    let err = open_raw(
        &[
            ("meta", &meta(3), Method::Stored),
            ("collection.anki2", &dummy, Method::Deflated),
        ],
        ReadLimits::default(),
    )
    .unwrap_err();
    assert_eq!(reason(&err), "missingCollection");
    let err = open_raw(&[("media", b"{}", Method::Stored)], ReadLimits::default()).unwrap_err();
    assert_eq!(reason(&err), "missingCollection");
}

#[test]
fn non_zip_file_is_not_a_package() {
    let dir = TestDir::new();
    let path = dir.file("notes.apkg");
    std::fs::write(&path, b"this is not a zip file").unwrap();
    let err = PackageReader::open(&path).unwrap_err();
    assert_eq!(reason(&err), "notAPackage");
}

#[test]
fn missing_file_is_not_found() {
    let dir = TestDir::new();
    let err = PackageReader::open(&dir.file("absent.apkg")).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}

#[test]
fn inspect_package_reports_each_version() {
    let dir = TestDir::new();
    for version in [
        PackageVersion::Legacy1,
        PackageVersion::Legacy2,
        PackageVersion::Latest,
    ] {
        let path = dir.file(&format!("{version:?}.apkg"));
        PackageSpec::new(version).write(&path);
        assert_eq!(Collection::inspect_package(&path).unwrap(), version);
    }
    let colpkg = dir.file("collection.colpkg");
    PackageSpec::new(PackageVersion::Latest).write(&colpkg);
    assert_eq!(
        Collection::inspect_package(&colpkg).unwrap(),
        PackageVersion::Latest
    );
}

// ---- collection extraction (never the dummy collection.anki2) ----

#[test]
fn analysis_20_1_extracts_the_real_collection_for_every_version() {
    for version in [
        PackageVersion::Legacy1,
        PackageVersion::Legacy2,
        PackageVersion::Latest,
    ] {
        let spec = PackageSpec::new(version);
        let (dir, mut reader) = open(&spec);
        let extracted = reader.extract_collection_in(dir.path()).unwrap();
        assert_eq!(read_marker(extracted.path()), spec.marker(), "{version:?}");
    }
}

#[test]
fn extracted_collection_is_deleted_on_drop() {
    let (dir, mut reader) = open(&PackageSpec::new(PackageVersion::Latest));
    let before = dir.entries();
    let extracted = reader.extract_collection_in(dir.path()).unwrap();
    let path = extracted.path().to_path_buf();
    assert!(path.exists());
    assert_eq!(dir.entries(), before + 1);
    drop(extracted);
    assert!(!path.exists());
    assert_eq!(dir.entries(), before);
}

#[test]
fn extract_collection_defaults_to_the_system_temp_dir() {
    let (_dir, mut reader) = open(&PackageSpec::new(PackageVersion::Legacy2));
    let extracted = reader.extract_collection().unwrap();
    assert!(extracted.path().starts_with(std::env::temp_dir()));
    assert_eq!(read_marker(extracted.path()), "real Legacy2");
}

#[test]
fn latest_collection_that_is_not_zstd_is_corrupt() {
    let real = sqlite_with_marker("real");
    let dir = TestDir::new();
    let mut reader = open_raw(
        &[
            ("meta", &meta(3), Method::Stored),
            ("collection.anki21b", &real, Method::Stored),
        ],
        ReadLimits::default(),
    )
    .unwrap();
    let err = reader.extract_collection_in(dir.path()).unwrap_err();
    assert_eq!(reason(&err), "corrupt");
    assert_eq!(dir.entries(), 0, "failed extraction leaves no temp file");
}

#[test]
fn collection_that_is_not_sqlite_is_corrupt() {
    let dir = TestDir::new();
    let mut reader = open_raw(
        &[(
            "collection.anki21",
            b"definitely not sqlite",
            Method::Deflated,
        )],
        ReadLimits::default(),
    )
    .unwrap();
    let err = reader.extract_collection_in(dir.path()).unwrap_err();
    assert_eq!(reason(&err), "corrupt");
    assert_eq!(dir.entries(), 0);
}

// ---- media map + lazy media ----

#[test]
fn analysis_20_1_legacy_json_media_map_and_stored_files() {
    let spec = PackageSpec::new(PackageVersion::Legacy2)
        .media("a.jpg", b"jpeg bytes")
        .media("b c.mp3", b"mp3 bytes");
    let (_dir, mut reader) = open(&spec);
    let entries = reader.media_entries().unwrap();
    assert_eq!(
        entries,
        vec![
            PackageMediaEntry {
                name: "a.jpg".into(),
                zip_name: "0".into(),
                size: None,
                sha1: None,
            },
            PackageMediaEntry {
                name: "b c.mp3".into(),
                zip_name: "1".into(),
                size: None,
                sha1: None,
            },
        ]
    );
    assert_eq!(
        reader.read_media(&entries[1]).unwrap().unwrap(),
        b"mp3 bytes"
    );
    assert_eq!(
        reader.read_media(&entries[0]).unwrap().unwrap(),
        b"jpeg bytes"
    );
}

#[test]
fn legacy_media_map_with_gaps_is_sorted_by_index() {
    let real = sqlite_with_marker("real");
    let mut reader = open_raw(
        &[
            ("collection.anki2", &real, Method::Deflated),
            (
                "media",
                br#"{"10": "ten.png", "2": "two.png", "0": "zero.png"}"#,
                Method::Stored,
            ),
            ("2", b"two", Method::Stored),
            ("10", b"ten", Method::Stored),
        ],
        ReadLimits::default(),
    )
    .unwrap();
    let entries = reader.media_entries().unwrap();
    let pairs: Vec<_> = entries
        .iter()
        .map(|entry| (entry.zip_name.as_str(), entry.name.as_str()))
        .collect();
    assert_eq!(
        pairs,
        [("0", "zero.png"), ("2", "two.png"), ("10", "ten.png")]
    );
    // Listed but absent from the zip → None, not an error.
    assert_eq!(reader.read_media(&entries[0]).unwrap(), None);
    assert_eq!(reader.read_media(&entries[2]).unwrap().unwrap(), b"ten");
}

#[test]
fn package_without_media_map_has_no_media() {
    let real = sqlite_with_marker("real");
    let mut reader = open_raw(
        &[("collection.anki2", &real, Method::Deflated)],
        ReadLimits::default(),
    )
    .unwrap();
    assert!(reader.media_entries().unwrap().is_empty());
    let mut reader = open_raw(
        &[
            ("collection.anki2", &real, Method::Deflated),
            ("media", b"", Method::Stored),
        ],
        ReadLimits::default(),
    )
    .unwrap();
    assert!(reader.media_entries().unwrap().is_empty());
}

#[test]
fn legacy_media_map_with_non_numeric_key_is_corrupt() {
    let real = sqlite_with_marker("real");
    let mut reader = open_raw(
        &[
            ("collection.anki2", &real, Method::Deflated),
            ("media", br#"{"abc": "a.png"}"#, Method::Stored),
        ],
        ReadLimits::default(),
    )
    .unwrap();
    assert_eq!(reason(&reader.media_entries().unwrap_err()), "corrupt");
}

#[test]
fn analysis_20_1_latest_protobuf_media_map_with_zstd_files() {
    let spec = PackageSpec::new(PackageVersion::Latest)
        .media("front.png", b"png data")
        .media("empty.txt", b"");
    let (_dir, mut reader) = open(&spec);
    let entries = reader.media_entries().unwrap();
    assert_eq!(
        entries,
        vec![
            PackageMediaEntry {
                name: "front.png".into(),
                zip_name: "0".into(),
                size: Some(8),
                sha1: Some(sha1(b"png data")),
            },
            PackageMediaEntry {
                name: "empty.txt".into(),
                zip_name: "1".into(),
                size: Some(0),
                sha1: Some(sha1(b"")),
            },
        ]
    );
    assert_eq!(
        reader.read_media(&entries[0]).unwrap().unwrap(),
        b"png data"
    );
    assert_eq!(reader.read_media(&entries[1]).unwrap().unwrap(), b"");
}

#[test]
fn latest_media_entry_uses_legacy_zip_filename_when_set() {
    let real = sqlite_with_marker("real");
    let map = proto::MediaEntries {
        entries: vec![proto::MediaEntry {
            name: "x.png".into(),
            size: 1,
            sha1: sha1(b"x").to_vec(),
            legacy_zip_filename: Some(42),
        }],
    };
    let map = zstd(&prost::Message::encode_to_vec(&map));
    let mut reader = open_raw(
        &[
            ("meta", &meta(3), Method::Stored),
            ("collection.anki21b", &zstd(&real), Method::Stored),
            ("media", &map, Method::Stored),
            ("42", &zstd(b"x"), Method::Stored),
        ],
        ReadLimits::default(),
    )
    .unwrap();
    let entries = reader.media_entries().unwrap();
    assert_eq!(entries[0].zip_name, "42");
    assert_eq!(reader.read_media(&entries[0]).unwrap().unwrap(), b"x");
}

#[test]
fn latest_media_checksum_or_size_mismatch_is_corrupt() {
    let spec = PackageSpec::new(PackageVersion::Latest).media("a.png", b"abc");
    let (_dir, mut reader) = open(&spec);
    let entry = reader.media_entries().unwrap().remove(0);
    let wrong_sha = PackageMediaEntry {
        sha1: Some([0; 20]),
        ..entry.clone()
    };
    assert_eq!(
        reason(&reader.read_media(&wrong_sha).unwrap_err()),
        "corrupt"
    );
    let wrong_size = PackageMediaEntry {
        size: Some(4),
        ..entry.clone()
    };
    assert_eq!(
        reason(&reader.read_media(&wrong_size).unwrap_err()),
        "corrupt"
    );
    assert_eq!(reader.read_media(&entry).unwrap().unwrap(), b"abc");
}

#[test]
fn latest_media_map_that_is_not_zstd_is_corrupt() {
    let real = sqlite_with_marker("real");
    let mut reader = open_raw(
        &[
            ("meta", &meta(3), Method::Stored),
            ("collection.anki21b", &zstd(&real), Method::Stored),
            ("media", &[0x0a, 0x00], Method::Stored),
        ],
        ReadLimits::default(),
    )
    .unwrap();
    assert_eq!(reason(&reader.media_entries().unwrap_err()), "corrupt");
}

/// Zip-slip and zip-bomb protections (mandatory). Module name is the gate G4 selector.
mod security {
    use super::*;

    fn limits() -> ReadLimits {
        ReadLimits {
            max_entries: 10,
            max_total_bytes: 1024 * 1024,
            max_entry_bytes: 512 * 1024,
            max_metadata_bytes: 64 * 1024,
            max_media_bytes: 512 * 1024,
        }
    }

    #[test]
    fn zip_slip_entry_names_are_rejected() {
        let real = sqlite_with_marker("real");
        for evil in [
            "../evil",
            "media/../../evil",
            "..\\evil",
            "a\\..\\..\\evil",
            "/etc/evil",
            "\\evil",
            "C:\\evil",
            "C:evil",
            "..",
        ] {
            let err = open_raw(
                &[
                    ("collection.anki2", &real, Method::Deflated),
                    (evil, b"x", Method::Stored),
                ],
                ReadLimits::default(),
            )
            .unwrap_err();
            assert_eq!(reason(&err), "unsafePath", "{evil}");
        }
    }

    #[test]
    fn safe_entry_names_are_accepted() {
        for name in [
            "meta",
            "media",
            "0",
            "123",
            "collection.anki21b",
            "dir/file",
            "a..b",
        ] {
            assert!(reader::is_safe_entry_name(name), "{name}");
        }
        assert!(!reader::is_safe_entry_name(""));
        assert!(!reader::is_safe_entry_name("a\0b"));
    }

    #[test]
    fn unsafe_media_map_names_are_rejected() {
        let real = sqlite_with_marker("real");
        for evil in ["../evil.jpg", "sub/evil.jpg", "..\\evil.jpg", "..", ".", ""] {
            let map = serde_json::to_vec(&json!({ "0": evil })).unwrap();
            let mut reader = open_raw(
                &[
                    ("collection.anki2", &real, Method::Deflated),
                    ("media", &map, Method::Stored),
                    ("0", b"x", Method::Stored),
                ],
                ReadLimits::default(),
            )
            .unwrap();
            assert_eq!(
                reason(&reader.media_entries().unwrap_err()),
                "unsafeMediaName",
                "{evil:?}"
            );
        }
        let map = proto::MediaEntries {
            entries: vec![proto::MediaEntry {
                name: "../evil.jpg".into(),
                ..Default::default()
            }],
        };
        let map = zstd(&prost::Message::encode_to_vec(&map));
        let mut reader = open_raw(
            &[
                ("meta", &meta(3), Method::Stored),
                ("collection.anki21b", &zstd(&real), Method::Stored),
                ("media", &map, Method::Stored),
            ],
            ReadLimits::default(),
        )
        .unwrap();
        assert_eq!(
            reason(&reader.media_entries().unwrap_err()),
            "unsafeMediaName"
        );
    }

    #[test]
    fn too_many_entries_are_rejected() {
        let real = sqlite_with_marker("real");
        let names: Vec<String> = (0..11).map(|index| index.to_string()).collect();
        let mut entries: Vec<(&str, &[u8], Method)> =
            vec![("collection.anki2", &real, Method::Deflated)];
        entries.extend(
            names
                .iter()
                .map(|name| (name.as_str(), &b"x"[..], Method::Stored)),
        );
        let err = open_raw(&entries, limits()).unwrap_err();
        assert_eq!(reason(&err), "tooManyEntries");
        assert_eq!(err.details.unwrap()["limit"], json!(10));
    }

    #[test]
    fn declared_entry_size_over_the_cap_is_rejected() {
        // A deflate bomb: 2 MiB of zeros compresses to a few KiB.
        let real = sqlite_with_marker("real");
        let bomb = vec![0u8; 2 * 1024 * 1024];
        let err = open_raw(
            &[
                ("collection.anki2", &real, Method::Deflated),
                ("0", &bomb, Method::Deflated),
            ],
            limits(),
        )
        .unwrap_err();
        assert_eq!(reason(&err), "tooLarge");
    }

    #[test]
    fn declared_total_size_over_the_cap_is_rejected() {
        let real = sqlite_with_marker("real");
        let chunk = vec![0u8; 400 * 1024];
        let err = open_raw(
            &[
                ("collection.anki2", &real, Method::Deflated),
                ("0", &chunk, Method::Deflated),
                ("1", &chunk, Method::Deflated),
                ("2", &chunk, Method::Deflated),
            ],
            limits(),
        )
        .unwrap_err();
        assert_eq!(reason(&err), "tooLarge");
        assert_eq!(err.details.unwrap()["limit"], json!(1024 * 1024));
    }

    #[test]
    fn zstd_bomb_in_latest_collection_is_stopped_while_streaming() {
        // Declared (stored) size is tiny; the zstd payload decodes to 8 MiB.
        let bomb = zstd(&vec![0u8; 8 * 1024 * 1024]);
        let dir = TestDir::new();
        let mut reader = open_raw(
            &[
                ("meta", &meta(3), Method::Stored),
                ("collection.anki21b", &bomb, Method::Stored),
            ],
            limits(),
        )
        .unwrap();
        let err = reader.extract_collection_in(dir.path()).unwrap_err();
        assert_eq!(reason(&err), "tooLarge");
        assert_eq!(dir.entries(), 0, "partial extraction is cleaned up");
        let limit = limits().max_entry_bytes;
        assert!(err.message.contains(&limit.to_string()), "{}", err.message);
        assert_eq!(err.details.unwrap()["limit"], json!(limit));
    }

    /// A package whose directory says that its collection file unpacks to `size` bytes, written by
    /// hand: a size past 4 GiB is in a zip64 field.
    fn package_declaring(path: &std::path::Path, size: u64) {
        let name = b"collection.anki2";
        let name_len = u16::try_from(name.len()).unwrap().to_le_bytes();
        let mut zip = Vec::new();
        zip.extend(b"PK\x03\x04\x2d\0\0\0\0\0\0\0\0\0"); // version, flags, method, time, date
        zip.extend([0; 12]); // crc, sizes
        zip.extend(name_len);
        zip.extend([0; 2]);
        zip.extend(name);
        let directory = u32::try_from(zip.len()).unwrap();
        zip.extend(b"PK\x01\x02\x2d\0\x2d\0\0\0\0\0\0\0\0\0");
        zip.extend([0; 8]); // crc, compressed size
        zip.extend([0xff; 4]); // the size is in the extra field
        zip.extend(name_len);
        zip.extend(12u16.to_le_bytes());
        zip.extend([0; 14]); // comment, disk, attributes, offset of the entry
        zip.extend(name);
        zip.extend([1, 0, 8, 0]);
        zip.extend(size.to_le_bytes());
        let length = u32::try_from(zip.len()).unwrap() - directory;
        zip.extend(b"PK\x05\x06\0\0\0\0\x01\0\x01\0");
        zip.extend(length.to_le_bytes());
        zip.extend(directory.to_le_bytes());
        zip.extend([0; 2]);
        std::fs::write(path, zip).unwrap();
    }

    /// NAME-CAP N3: 4 GiB for a stranger's deck, 8 GiB for the user's own backup; the error names
    /// the limit that applies.
    #[test]
    fn a_collection_file_may_take_4_gib_in_an_apkg_and_8_gib_in_a_colpkg() {
        const GIB: u64 = 1 << 30;
        let dir = TestDir::new();
        let path = dir.file("large.zip");
        let too_large = |err: AppError, limit: u64| {
            assert_eq!(reason(&err), "tooLarge");
            assert!(err.message.contains(&limit.to_string()), "{}", err.message);
            assert_eq!(err.details.unwrap()["limit"], json!(limit));
        };
        let mut col = Collection::new_in_memory(crate::time::FixedClock::at_secs(0)).unwrap();
        let mut import = || {
            let options = crate::import_export::ImportAnkiPackageOptions::default();
            col.import_apkg(&path, options, &crate::progress::JobContext::none())
                .unwrap_err()
        };
        let restore = || {
            crate::import_export::import_colpkg(
                &path,
                &dir.file("col.anki2"),
                &dir.file("media"),
                &dir.file("no backup needed"),
                crate::time::TimestampSecs(0),
                &crate::progress::JobContext::none(),
            )
            .unwrap_err()
        };
        package_declaring(&path, 4 * GIB);
        assert_eq!(
            reason(&import()),
            "corrupt",
            "within: it is read, and empty"
        );
        package_declaring(&path, 4 * GIB + 1);
        too_large(import(), 4 * GIB);
        package_declaring(&path, 8 * GIB);
        assert_eq!(reason(&restore()), "corrupt", "a backup this large is read");
        assert!(Collection::inspect_package(&path).is_ok());
        package_declaring(&path, 8 * GIB + 1);
        too_large(restore(), 8 * GIB);
    }

    #[test]
    fn zstd_bomb_in_latest_media_map_is_stopped() {
        let real = sqlite_with_marker("real");
        let bomb = zstd(&vec![0u8; 1024 * 1024]);
        let mut reader = open_raw(
            &[
                ("meta", &meta(3), Method::Stored),
                ("collection.anki21b", &zstd(&real), Method::Stored),
                ("media", &bomb, Method::Stored),
            ],
            limits(),
        )
        .unwrap();
        assert_eq!(reason(&reader.media_entries().unwrap_err()), "tooLarge");
    }

    /// IMPORT-LIMITS C7: an empty map entry is 2 bytes in the package and 64 in memory, so a map is
    /// counted before anything is built from it. The names here are refused once decoded, which
    /// shows which came first.
    #[test]
    fn media_map_entries_are_counted_before_they_are_decoded() {
        let real = sqlite_with_marker("real");
        let latest = zstd(&[0x0a, 0x00].repeat(11));
        let legacy: serde_json::Map<String, serde_json::Value> =
            (0..11).map(|i| (i.to_string(), "".into())).collect();
        let legacy = serde_json::to_vec(&legacy).unwrap();
        let mut latest = open_raw(
            &[
                ("meta", &meta(3), Method::Stored),
                ("collection.anki21b", &zstd(&real), Method::Stored),
                ("media", &latest, Method::Stored),
            ],
            limits(),
        )
        .unwrap();
        let mut legacy = open_raw(
            &[
                ("collection.anki2", &real, Method::Deflated),
                ("media", &legacy, Method::Stored),
            ],
            limits(),
        )
        .unwrap();
        for reader in [&mut latest, &mut legacy] {
            let err = reader.media_entries().unwrap_err();
            assert_eq!(reason(&err), "tooManyEntries");
        }
    }

    #[test]
    fn decoded_media_counts_against_the_total_cap() {
        // Each file is under the per-entry cap; together they exceed the total cap.
        let file = vec![7u8; 400 * 1024];
        let spec = PackageSpec::new(PackageVersion::Latest)
            .media("a.bin", &file)
            .media("b.bin", &file)
            .media("c.bin", &file);
        let dir = TestDir::new();
        let path = dir.file("deck.apkg");
        spec.write(&path);
        let mut reader = PackageReader::open_with_limits(&path, limits()).unwrap();
        let entries = reader.media_entries().unwrap();
        assert!(reader.read_media(&entries[0]).unwrap().is_some());
        assert!(reader.read_media(&entries[1]).unwrap().is_some());
        let err = reader.read_media(&entries[2]).unwrap_err();
        assert_eq!(reason(&err), "tooLarge");
    }

    /// Counts what reaches the media writer, so a test can prove the reader stopped early.
    #[derive(Default)]
    struct CountingWriter(u64);

    impl std::io::Write for CountingWriter {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0 += buf.len() as u64;
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// A Latest package whose one media file `0` holds `payload` (already zstd) and whose map
    /// declares `size` for it.
    fn latest_with_media(payload: &[u8], size: u32, limits: ReadLimits) -> PackageReader {
        let real = sqlite_with_marker("real");
        let map = proto::MediaEntries {
            entries: vec![proto::MediaEntry {
                name: "a.bin".into(),
                size,
                sha1: Vec::new(),
                legacy_zip_filename: None,
            }],
        };
        let map = zstd(&prost::Message::encode_to_vec(&map));
        open_raw(
            &[
                ("meta", &meta(3), Method::Stored),
                ("collection.anki21b", &zstd(&real), Method::Stored),
                ("media", &map, Method::Stored),
                ("0", payload, Method::Stored),
            ],
            limits,
        )
        .unwrap()
    }

    #[test]
    fn media_past_its_declared_size_is_stopped_at_once() {
        // SEC-IMPORT-HARDEN T1: the map says 10 bytes, the zstd payload decodes to 1 MiB.
        let mut reader =
            latest_with_media(&zstd(&vec![0u8; 1024 * 1024]), 10, ReadLimits::default());
        let entry = reader.media_entries().unwrap().remove(0);
        let mut out = CountingWriter::default();
        let err = reader.copy_media(&entry, &mut out).unwrap_err();
        assert_eq!(reason(&err), "corrupt", "{err:?}");
        assert!(
            out.0 <= 10,
            "{} bytes written past a declared size of 10",
            out.0
        );
    }

    #[test]
    fn media_over_the_per_file_cap_is_too_large() {
        // SEC-IMPORT-HARDEN T2: both with no declared size (Legacy) and with a declared size far
        // above the cap (Latest, ~4 GiB declared, 8 MiB decoded). Nothing that size is allocated.
        let limits = ReadLimits {
            max_media_bytes: 64 * 1024,
            ..ReadLimits::default()
        };
        let real = sqlite_with_marker("real");
        let map = serde_json::to_vec(&json!({ "0": "big.bin" })).unwrap();
        let big = vec![1u8; 128 * 1024];
        let mut legacy = open_raw(
            &[
                ("collection.anki2", &real, Method::Deflated),
                ("media", &map, Method::Stored),
                ("0", &big, Method::Deflated),
            ],
            limits,
        )
        .unwrap();
        let entry = legacy.media_entries().unwrap().remove(0);
        assert_eq!(entry.size, None);
        let err = legacy.read_media(&entry).unwrap_err();
        assert_eq!(reason(&err), "tooLarge", "{err:?}");
        assert_eq!(err.details.unwrap()["limit"], json!(65536));

        let mut latest = latest_with_media(&zstd(&vec![0u8; 8 * 1024 * 1024]), u32::MAX, limits);
        let entry = latest.media_entries().unwrap().remove(0);
        let mut out = CountingWriter::default();
        let err = latest.copy_media(&entry, &mut out).unwrap_err();
        assert_eq!(reason(&err), "tooLarge", "{err:?}");
        assert_eq!(err.details.unwrap()["limit"], json!(65536));
        assert!(out.0 <= 64 * 1024, "{} bytes written", out.0);
    }

    #[test]
    fn media_within_both_caps_still_reads_exactly() {
        let limits = ReadLimits {
            max_media_bytes: 4,
            ..ReadLimits::default()
        };
        let mut reader = latest_with_media(&zstd(b"abcd"), 4, limits);
        let entry = reader.media_entries().unwrap().remove(0);
        assert_eq!(reader.read_media(&entry).unwrap().unwrap(), b"abcd");
    }

    #[cfg(unix)]
    #[test]
    fn the_extracted_collection_is_private_to_the_user() {
        // SEC-IMPORT-HARDEN T5: 0600 whatever the umask lets through (Anki's NamedTempFile).
        use std::os::unix::fs::PermissionsExt;
        let spec = PackageSpec::new(PackageVersion::Latest);
        let (_dir, mut reader) = open(&spec);
        let out = TestDir::new();
        let temp = reader.extract_collection_in(out.path()).unwrap();
        let mode = std::fs::metadata(temp.path()).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600, "mode {:o}", mode & 0o777);
        let temp = reader.extract_collection().unwrap();
        let mode = std::fs::metadata(temp.path()).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600, "mode {:o}", mode & 0o777);
    }
}
