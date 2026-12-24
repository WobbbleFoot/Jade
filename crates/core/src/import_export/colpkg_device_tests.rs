//! COLPKG-MEDIA-ANKI-NAMES, Windows case (A-COLPKG-MEDIA-ANKI-NAMES amendment): where the OS
//! maps a name Anki keeps to a DOS device (`con .png` on Windows 10 / Server 2022), the restore
//! falls back to `con_.png` and rewrites the note references; on a collision it uses
//! `con_-<sha1>.png`; a name that is still a device refuses the restore before any write.
//!
//! The device probe is faked (`fake_device_probe`), so these run on every OS: they are the
//! fallback's only CI coverage (CI's Windows runner is Server 2025, where `con .png` is an
//! ordinary file). The `#[cfg(windows)]` test at the end uses the real probe.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

use super::colpkg_media_name_tests::{
    Fixture, Profile, media_files, package_listing, profile, restore,
};
use crate::collection::CollectionBuilder;
use crate::error::AppErrorKind;
use crate::ids::DeckId;
use crate::media::{fake_device_probe, sha1_hex};
use crate::notes::field_checksum;
use crate::progress::JobContext;
use crate::time::FixedClock;

use super::package::test_writer::TestDir;

/// Source collection time: restored notes that were not rewritten keep it.
const SOURCE_SECS: i64 = 1_700_000_000;
const FRONT: &str = "<img src=\"con .png\"><img src=\"falcon .png\">";
const BACK: &str = "[sound:con .png] con .png";
const OTHER_FRONT: &str = "<img src=\"falcon .png\">";

use fake_device_probe::windows_10_rule as win10_probe;

/// A package (Latest or Legacy, written by Jade) with two notes, the first referencing
/// `con .png` and `falcon .png`, the second only `falcon .png`, both synced (usn 0), and its
/// media replaced by `media`.
fn package_with_notes(root: &Path, format: Fixture, media: &[(&str, &[u8])]) -> std::path::PathBuf {
    package_with_notes_listing(root, format, media, &[])
}

/// [`package_with_notes`] whose `absent` media entries are listed but not in the zip.
fn package_with_notes_listing(
    root: &Path,
    format: Fixture,
    media: &[(&str, &[u8])],
    absent: &[usize],
) -> std::path::PathBuf {
    let src = root.join("src");
    std::fs::create_dir_all(&src).unwrap();
    let mut col = CollectionBuilder::new(src.join("collection.anki2"))
        .clock(Arc::new(FixedClock::at_secs(SOURCE_SECS)))
        .build()
        .unwrap();
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    for (front, back) in [(FRONT, BACK), (OTHER_FRONT, "b")] {
        let mut note = col.new_note(basic.id).unwrap();
        note.fields[0] = front.into();
        note.fields[1] = back.into();
        col.add_note(&mut note, DeckId(1)).unwrap();
    }
    col.storage
        .db()
        .execute("UPDATE notes SET usn = 0", [])
        .unwrap();
    let out = src.join("source.colpkg");
    col.export_colpkg(&out, false, format == Fixture::Legacy, &JobContext::none())
        .unwrap();
    col.close().unwrap();
    package_listing(&out, format, root, media, absent)
}

#[derive(Debug, PartialEq, Eq)]
struct RestoredNote {
    fields: Vec<String>,
    usn: i64,
    mtime: i64,
    sort_field: String,
    checksum: i64,
}

/// The restored collection's notes in id order.
fn restored_notes(profile: &Profile) -> Vec<RestoredNote> {
    let col = CollectionBuilder::new(&profile.col).build().unwrap();
    let notes = {
        let db = col.storage.db();
        let mut stmt = db
            .prepare("SELECT flds, usn, mod, sfld, csum FROM notes ORDER BY id")
            .unwrap();
        stmt.query_map([], |row| {
            let flds: String = row.get(0)?;
            Ok(RestoredNote {
                fields: flds.split('\u{1f}').map(str::to_owned).collect(),
                usn: row.get(1)?,
                mtime: row.get(2)?,
                sort_field: row.get(3)?,
                checksum: row.get(4)?,
            })
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
    };
    col.close().unwrap();
    notes
}

/// The restore stamps rewritten notes with the system clock.
fn now_secs() -> i64 {
    use crate::time::Clock;
    crate::time::SystemClock.now_secs().0
}

/// The first note references `new_name` instead of `con .png` (whole references only), was
/// stamped now with usn -1 and has its sort field and checksum recomputed; the second note is
/// untouched.
fn assert_references_rewritten_to(notes: &[RestoredNote], new_name: &str, started: i64) {
    let front = format!("<img src=\"{new_name}\"><img src=\"falcon .png\">");
    let back = format!("[sound:{new_name}] con .png");
    assert_eq!(notes.len(), 2);
    let first = &notes[0];
    assert_eq!(first.fields, vec![front.clone(), back]);
    assert_eq!(first.usn, -1);
    assert!(first.mtime >= started, "mtime {} < {started}", first.mtime);
    assert_eq!(
        first.sort_field,
        crate::text::strip_html_preserving_media_filenames(&front)
    );
    assert!(first.sort_field.contains(new_name));
    assert_eq!(first.checksum, i64::from(field_checksum(&front)));
    let second = &notes[1];
    assert_eq!(second.fields, vec![OTHER_FRONT.to_owned(), "b".to_owned()]);
    assert_eq!(second.usn, 0);
    assert_eq!(second.mtime, SOURCE_SECS);
}

#[test]
fn a_device_name_is_restored_under_the_fallback_name_and_references_follow() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(
            root.path(),
            format,
            &[("con .png", b"console"), ("falcon .png", b"bird")],
        );
        let profile = profile(root.path());
        let started = now_secs();
        let _probe = fake_device_probe::install(win10_probe);
        assert_eq!(restore(&package, &profile).unwrap(), 2);
        let expected: BTreeMap<String, Vec<u8>> = [
            ("con_.png".to_owned(), b"console".to_vec()),
            ("falcon .png".to_owned(), b"bird".to_vec()),
        ]
        .into();
        assert_eq!(media_files(&profile), expected);
        assert_references_rewritten_to(&restored_notes(&profile), "con_.png", started);
    }
}

fn hashed(data: &[u8]) -> String {
    format!("con_-{}.png", sha1_hex(data))
}

#[test]
fn a_fallback_name_taken_by_another_package_entry_gets_the_content_hash() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(
            root.path(),
            format,
            &[("con .png", b"console"), ("con_.png", b"underscore")],
        );
        let profile = profile(root.path());
        let started = now_secs();
        let _probe = fake_device_probe::install(win10_probe);
        assert_eq!(restore(&package, &profile).unwrap(), 2);
        let expected: BTreeMap<String, Vec<u8>> = [
            (hashed(b"console"), b"console".to_vec()),
            ("con_.png".to_owned(), b"underscore".to_vec()),
        ]
        .into();
        assert_eq!(media_files(&profile), expected);
        assert_references_rewritten_to(&restored_notes(&profile), &hashed(b"console"), started);
    }
}

#[test]
fn a_fallback_name_holding_other_bytes_on_disk_gets_the_content_hash() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(root.path(), format, &[("con .png", b"console")]);
        let profile = profile(root.path());
        std::fs::create_dir_all(&profile.media).unwrap();
        std::fs::write(profile.media.join("con_.png"), b"mine").unwrap();
        let started = now_secs();
        let _probe = fake_device_probe::install(win10_probe);
        assert_eq!(restore(&package, &profile).unwrap(), 1);
        let expected: BTreeMap<String, Vec<u8>> = [
            (hashed(b"console"), b"console".to_vec()),
            ("con_.png".to_owned(), b"mine".to_vec()),
        ]
        .into();
        assert_eq!(media_files(&profile), expected);
        assert_references_rewritten_to(&restored_notes(&profile), &hashed(b"console"), started);
    }
}

#[test]
fn a_fallback_name_holding_the_same_bytes_on_disk_is_reused() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(root.path(), format, &[("con .png", b"console")]);
        let profile = profile(root.path());
        std::fs::create_dir_all(&profile.media).unwrap();
        std::fs::write(profile.media.join("con_.png"), b"console").unwrap();
        let started = now_secs();
        let _probe = fake_device_probe::install(win10_probe);
        assert_eq!(restore(&package, &profile).unwrap(), 1);
        let expected: BTreeMap<String, Vec<u8>> =
            [("con_.png".to_owned(), b"console".to_vec())].into();
        assert_eq!(media_files(&profile), expected);
        assert_references_rewritten_to(&restored_notes(&profile), "con_.png", started);
    }
}

/// Every file under `dir` (recursive, relative path → bytes).
fn snapshot(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        for entry in std::fs::read_dir(&next).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else {
                let rel = path
                    .strip_prefix(dir)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                out.insert(rel, std::fs::read(&path).unwrap());
            }
        }
    }
    out
}

#[test]
fn a_name_that_is_still_a_device_after_the_fallback_refuses_the_restore_and_writes_nothing() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(
            root.path(),
            format,
            &[("fine.png", b"fine"), ("con .png", b"console")],
        );
        let profile = profile(root.path());
        let before = snapshot(&profile.dir);
        // Every name starting with `con` is a device, the fallback included.
        let _probe = fake_device_probe::install(|path| {
            path.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.to_ascii_lowercase().starts_with("con"))
        });
        let err = restore(&package, &profile).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::ImportFailed, "{err:?}");
        let details = err.details.as_ref().unwrap();
        assert_eq!(details["reason"], "unsafeMediaName", "{err:?}");
        assert_eq!(details["zipName"], "1", "{err:?}");
        assert_eq!(snapshot(&profile.dir), before);
    }
}

/// The notes that use `con .png` keep the file that has that name, not the one whose name was
/// cleaned up to it.
#[test]
fn a_cleaned_up_name_does_not_take_the_references_of_the_device_name() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        for clean_first in [true, false] {
            let root = TestDir::new();
            let mut media: Vec<(&str, &[u8])> =
                vec![("con .png", b"console"), ("con ?.png", b"other")];
            if !clean_first {
                media.reverse();
            }
            let package = package_with_notes(root.path(), format, &media);
            let profile = profile(root.path());
            let started = now_secs();
            let _probe = fake_device_probe::install(win10_probe);
            assert_eq!(restore(&package, &profile).unwrap(), 2);
            let files = media_files(&profile);
            assert_eq!(files["con_.png"], b"console");
            assert_eq!(files[&hashed(b"other")], b"other");
            assert_references_rewritten_to(&restored_notes(&profile), "con_.png", started);
        }
    }
}

/// Round 1, finding 2: a Legacy entry listed in the media map but missing from the zip is not
/// restored, so it claims no fallback name and the notes keep their reference. An unrelated
/// `con_.png` already on disk is left alone, and no note is pointed at it.
#[test]
fn a_device_name_listed_but_absent_from_a_legacy_zip_renames_nothing() {
    let root = TestDir::new();
    let package = package_with_notes_listing(
        root.path(),
        Fixture::Legacy,
        &[("con .png", b"console"), ("falcon .png", b"bird")],
        &[0],
    );
    let profile = profile(root.path());
    std::fs::create_dir_all(&profile.media).unwrap();
    std::fs::write(profile.media.join("con_.png"), b"mine").unwrap();
    let _probe = fake_device_probe::install(win10_probe);
    assert_eq!(restore(&package, &profile).unwrap(), 1);
    let expected: BTreeMap<String, Vec<u8>> = [
        ("con_.png".to_owned(), b"mine".to_vec()),
        ("falcon .png".to_owned(), b"bird".to_vec()),
    ]
    .into();
    assert_eq!(media_files(&profile), expected);
    let notes = restored_notes(&profile);
    assert_eq!(notes[0].fields, vec![FRONT.to_owned(), BACK.to_owned()]);
    assert_eq!((notes[0].usn, notes[0].mtime), (0, SOURCE_SECS));
}

/// Round 1, finding 3: NTFS ignores case, so a fallback `CON_.png` would land on another
/// entry's `con_.png`. The fallback is compared case-folded and takes the content hash.
#[test]
fn a_fallback_name_taken_by_another_entry_in_another_case_gets_the_content_hash() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(
            root.path(),
            format,
            &[("CON .png", b"console"), ("con_.png", b"underscore")],
        );
        let profile = profile(root.path());
        let _probe = fake_device_probe::install(win10_probe);
        assert_eq!(restore(&package, &profile).unwrap(), 2);
        let expected: BTreeMap<String, Vec<u8>> = [
            (
                format!("CON_-{}.png", crate::media::sha1_hex(b"console")),
                b"console".to_vec(),
            ),
            ("con_.png".to_owned(), b"underscore".to_vec()),
        ]
        .into();
        assert_eq!(media_files(&profile), expected);
    }
}

/// Round 1, nit 8: a fallback name on disk that cannot be read (here a folder) is an I/O
/// error, reported as one; it is not taken for a name clash, and nothing is written.
#[test]
fn an_unreadable_fallback_name_on_disk_fails_with_the_io_error_and_writes_nothing() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(root.path(), format, &[("con .png", b"console")]);
        let profile = profile(root.path());
        std::fs::create_dir_all(profile.media.join("con_.png")).unwrap();
        let before = snapshot(&profile.dir);
        let _probe = fake_device_probe::install(win10_probe);
        let err = restore(&package, &profile).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Io, "{err:?}");
        assert_eq!(snapshot(&profile.dir), before);
    }
}

/// Round 1, nit 7: the hashed fallback is cut the way Anki's `add_hash_suffix_to_file_stem`
/// cuts a name (anki-ref `rslib/src/media/files.rs:212-218, 243-264`: stem and extension fit
/// in 120 - 41 bytes, extension at most 10), so a long device name still restores.
#[test]
fn a_long_hashed_fallback_name_is_cut_like_ankis_hash_suffix() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let long = format!("con .{}.png", "a".repeat(90));
        let package = package_with_notes(root.path(), format, &[(long.as_str(), b"console")]);
        let profile = profile(root.path());
        let fallback = format!("con_.{}.png", "a".repeat(90));
        std::fs::create_dir_all(&profile.media).unwrap();
        std::fs::write(profile.media.join(&fallback), b"mine").unwrap();
        let _probe = fake_device_probe::install(win10_probe);
        assert_eq!(restore(&package, &profile).unwrap(), 1);
        let cut = format!(
            "con_.{}-{}.png",
            "a".repeat(69),
            crate::media::sha1_hex(b"console")
        );
        assert_eq!(cut.len(), 119);
        let expected: BTreeMap<String, Vec<u8>> =
            [(fallback, b"mine".to_vec()), (cut, b"console".to_vec())].into();
        assert_eq!(media_files(&profile), expected);
    }
}

/// Round 2, nit 6: the extension is cut to 10 bytes, and `abcdefghi jk` cut there ends in a
/// space, which is not a valid name (Anki would write `…-<sha1>.abcdefghi `). Jade drops the
/// trailing space, so the restore goes on under `con_-<sha1>.abcdefghi`.
#[test]
fn a_hashed_fallback_whose_cut_extension_ends_in_a_space_drops_the_space() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(root.path(), format, &[("con .abcdefghi jk", b"console")]);
        let profile = profile(root.path());
        std::fs::create_dir_all(&profile.media).unwrap();
        std::fs::write(profile.media.join("con_.abcdefghi jk"), b"mine").unwrap();
        let _probe = fake_device_probe::install(win10_probe);
        assert_eq!(restore(&package, &profile).unwrap(), 1);
        let hashed = format!("con_-{}.abcdefghi", sha1_hex(b"console"));
        let expected: BTreeMap<String, Vec<u8>> = [
            ("con_.abcdefghi jk".to_owned(), b"mine".to_vec()),
            (hashed, b"console".to_vec()),
        ]
        .into();
        assert_eq!(media_files(&profile), expected);
    }
}

/// The real probe on this Windows machine. Windows 11 / Server 2025 (CI) read `con .png` as an
/// ordinary file: it is written as it is and no note changes. Windows 10 / Server 2022 read it
/// as the console: the fallback runs. The branch taken is printed.
#[cfg(windows)]
#[test]
fn windows_restores_con_space_png_by_what_this_windows_does() {
    for format in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_notes(
            root.path(),
            format,
            &[("con .png", b"console"), ("falcon .png", b"bird")],
        );
        let profile = profile(root.path());
        let started = now_secs();
        let device = crate::media::names_a_device(&profile.media.join("con .png"));
        eprintln!(
            "COLPKG-MEDIA-ANKI-NAMES windows branch: {}",
            if device {
                "device (fallback)"
            } else {
                "ordinary file"
            }
        );
        assert_eq!(restore(&package, &profile).unwrap(), 2);
        let files = media_files(&profile);
        assert_eq!(files["falcon .png"], b"bird");
        if device {
            assert_eq!(files["con_.png"], b"console");
            assert_references_rewritten_to(&restored_notes(&profile), "con_.png", started);
        } else {
            assert_eq!(files["con .png"], b"console");
            assert_eq!(files.len(), 2);
            let notes = restored_notes(&profile);
            assert_eq!(notes[0].fields, vec![FRONT.to_owned(), BACK.to_owned()]);
            assert_eq!(notes[0].usn, 0);
            assert_eq!(notes[0].mtime, SOURCE_SECS);
        }
    }
}
