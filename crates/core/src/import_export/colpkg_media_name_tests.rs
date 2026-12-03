//! SEC-COLPKG-MEDIA-NAME: a package media entry name stays inside the media folder on a
//! `.colpkg` restore. Names are normalised the way an `.apkg` import normalises them
//! (A-P08.02: fix the value rather than reject the file); a name with nothing usable left
//! refuses the whole restore before anything is written.
//!
//! Packages are the committed real-Anki fixtures with their media map replaced.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use prost::Message;

use super::colpkg::{media_target, restore_media_name};
use super::import_colpkg;
use super::package::proto::{MediaEntries, MediaEntry};
use super::package::test_writer::{Method, TestDir, sha1, write_zip, zstd};
use crate::collection::CollectionBuilder;
use crate::error::{AppError, AppErrorKind};
use crate::media::{normalize_filename, validate_filename};
use crate::progress::JobContext;
use crate::time::TimestampSecs;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Fixture {
    Latest,
    Legacy,
}

fn fixture_path(fixture: Fixture) -> PathBuf {
    let name = match fixture {
        Fixture::Latest => "latest.colpkg",
        Fixture::Legacy => "legacy.colpkg",
    };
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages")
        .join(name)
}

/// The fixture package with its media map and media files replaced by `media`.
pub(super) fn package_with_media(dir: &Path, fixture: Fixture, media: &[(&str, &[u8])]) -> PathBuf {
    let mut archive =
        zip::ZipArchive::new(std::fs::File::open(fixture_path(fixture)).unwrap()).unwrap();
    let mut kept: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).unwrap();
        let name = file.name().unwrap().to_string();
        if name == "media" || name.parse::<u32>().is_ok() {
            continue;
        }
        let mut data = Vec::new();
        file.read_to_end(&mut data).unwrap();
        kept.push((name, data));
    }
    let latest = fixture == Fixture::Latest;
    let map = if latest {
        let entries = MediaEntries {
            entries: media
                .iter()
                .map(|(name, data)| MediaEntry {
                    name: (*name).to_string(),
                    size: u32::try_from(data.len()).unwrap(),
                    sha1: sha1(data).to_vec(),
                    legacy_zip_filename: None,
                })
                .collect(),
        };
        zstd(&entries.encode_to_vec())
    } else {
        let map: serde_json::Map<String, serde_json::Value> = media
            .iter()
            .enumerate()
            .map(|(i, (name, _))| (i.to_string(), (*name).into()))
            .collect();
        serde_json::to_vec(&map).unwrap()
    };
    kept.push(("media".into(), map));
    for (i, (_, data)) in media.iter().enumerate() {
        let data = if latest { zstd(data) } else { data.to_vec() };
        kept.push((i.to_string(), data));
    }
    let entries: Vec<(&str, &[u8], Method)> = kept
        .iter()
        .map(|(name, data)| (name.as_str(), data.as_slice(), Method::Stored))
        .collect();
    let out = dir.join("in").join("package.colpkg");
    std::fs::create_dir_all(out.parent().unwrap()).unwrap();
    write_zip(&out, &entries);
    out
}

pub(super) struct Profile {
    pub(super) dir: PathBuf,
    pub(super) col: PathBuf,
    pub(super) media: PathBuf,
    pub(super) backup: PathBuf,
}

/// A profile folder with an existing collection and a backup written for this restore.
pub(super) fn profile(root: &Path) -> Profile {
    let dir = root.join("profile");
    std::fs::create_dir_all(&dir).unwrap();
    let col = dir.join("collection.anki2");
    CollectionBuilder::new(&col)
        .build()
        .unwrap()
        .close(false)
        .unwrap();
    let backup = root.join("in").join("backup.colpkg");
    std::fs::create_dir_all(backup.parent().unwrap()).unwrap();
    std::fs::copy(fixture_path(Fixture::Latest), &backup).unwrap();
    Profile {
        media: dir.join("media"),
        dir,
        col,
        backup,
    }
}

pub(super) fn restore(package: &Path, profile: &Profile) -> crate::error::Result<u32> {
    import_colpkg(
        package,
        &profile.col,
        &profile.media,
        &profile.backup,
        TimestampSecs(0),
        &JobContext::none(),
    )
}

/// Every file under `dir` (recursive, relative path → bytes).
fn snapshot(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(base: &Path, dir: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(base, &path, out);
            } else {
                let rel = path
                    .strip_prefix(base)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                out.insert(rel, std::fs::read(&path).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(dir, dir, &mut out);
    out
}

/// The media folder's files (name → bytes); empty if the folder does not exist.
pub(super) fn media_files(profile: &Profile) -> BTreeMap<String, Vec<u8>> {
    if profile.media.exists() {
        snapshot(&profile.media)
    } else {
        BTreeMap::new()
    }
}

fn restores_as(fixture: Fixture, name: &str, expected: &str) {
    let root = TestDir::new();
    let data: &[u8] = b"media bytes";
    let package = package_with_media(root.path(), fixture, &[(name, data)]);
    let profile = profile(root.path());
    let restored = restore(&package, &profile).unwrap();
    assert_eq!(restored, 1);
    let expected: BTreeMap<String, Vec<u8>> = [(expected.to_string(), data.to_vec())].into();
    assert_eq!(media_files(&profile), expected);
}

fn assert_unsafe_media_name(err: &AppError) {
    assert_eq!(err.kind, AppErrorKind::ImportFailed, "{err:?}");
    let details = err.details.as_ref().unwrap();
    assert_eq!(details["reason"], "unsafeMediaName", "{err:?}");
}

/// The restore is refused and the profile folder (collection and media) is byte-identical.
fn refused_with_nothing_written(fixture: Fixture, name: &str) -> AppError {
    let root = TestDir::new();
    let package = package_with_media(
        root.path(),
        fixture,
        &[("fine.png", b"first"), (name, b"second")],
    );
    let profile = profile(root.path());
    let before = snapshot(&profile.dir);
    let err = restore(&package, &profile).unwrap_err();
    assert_unsafe_media_name(&err);
    assert_eq!(snapshot(&profile.dir), before, "{name:?}");
    assert!(media_files(&profile).is_empty());
    err
}

#[test]
fn two_package_media_names_that_normalise_to_one_name_keep_the_last_file() {
    // Last wins, as Anki's legacy restore (each entry is written in map order).
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_media(
            root.path(),
            fixture,
            &[("chart:.png", b"first"), ("chart.png", b"second")],
        );
        let profile = profile(root.path());
        let restored = restore(&package, &profile).unwrap();
        // Both entries count as restored; one file is stored.
        assert_eq!(restored, 2);
        let expected: BTreeMap<String, Vec<u8>> =
            [("chart.png".to_string(), b"second".to_vec())].into();
        assert_eq!(media_files(&profile), expected);
    }
}

#[test]
fn a_package_media_name_with_illegal_characters_is_restored_under_its_normalised_name() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        restores_as(fixture, "chart: one.png", "chart one.png");
        restores_as(fixture, "a*b?.png", "ab.png");
        restores_as(fixture, "trailing.png. ", "trailing.png");
    }
}

#[test]
fn a_package_media_name_that_is_a_windows_device_name_is_restored_with_a_suffix() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        restores_as(fixture, "con.png", "con_.png");
        restores_as(fixture, "LPT1.mp3", "LPT1_.mp3");
    }
}

#[test]
fn a_package_media_name_in_decomposed_unicode_is_restored_in_nfc() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        restores_as(fixture, "cafe\u{301}.png", "caf\u{e9}.png");
    }
}

#[test]
fn a_package_media_name_already_in_normal_form_is_restored_unchanged() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        restores_as(fixture, "fixture.png", "fixture.png");
        restores_as(fixture, "日本語 notes.mp3", "日本語 notes.mp3");
        restores_as(fixture, ".hidden.png", ".hidden.png");
    }
}

#[test]
fn a_package_media_name_with_nothing_usable_refuses_the_restore_and_writes_nothing() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        // Names the normaliser empties: dots only, illegal characters only.
        for name in ["...", ". .", "*?<>|"] {
            let err = refused_with_nothing_written(fixture, name);
            // The error names the package entry (A-Q6), not the file name.
            let details = err.details.as_ref().unwrap();
            assert_eq!(details["zipName"], "1", "{name:?}");
        }
        // Empty, `.`, `..` and separators only.
        for name in ["", ".", "..", "/", "\\", "//", "\\/"] {
            refused_with_nothing_written(fixture, name);
        }
    }
}

#[test]
fn a_media_target_outside_the_media_folder_is_an_error_not_a_panic() {
    let root = TestDir::new();
    let media = root.file("media");
    assert_eq!(
        media_target(&media, "plain.png", "0").unwrap(),
        media.join("plain.png")
    );
    for name in ["", ".", "..", "a/b.png", "/abs.png"] {
        let err = media_target(&media, name, "0").unwrap_err();
        assert_unsafe_media_name(&err);
    }
}

#[test]
fn a_package_media_name_the_normaliser_changes_twice_is_restored_under_its_stable_name() {
    // One normaliser pass is not always final (SEC-COLPKG-MEDIA-NAME round 1): the restore
    // stores the name that a further pass leaves unchanged, so a real-Anki package restores.
    let long_ext = format!("file.{} bbbb", "a".repeat(58));
    let long_ext_stable = format!("file.{}", "a".repeat(58));
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        // A device name revealed by the stem trim gets its suffix.
        restores_as(fixture, "con .png", "con_.png");
        restores_as(fixture, "con..png", "con_.png");
        // An extension cut at 60 bytes that ends on a space.
        restores_as(fixture, &long_ext, &long_ext_stable);
        // A removed character between a letter and its combining accent: NFC after removal.
        restores_as(fixture, "e\u{85}\u{301}.png", "\u{e9}.png");
        restores_as(fixture, "e:\u{301}.png", "\u{e9}.png");
    }
}

/// Awkward package media names: every combination of a stem, a join, an extension and a tail
/// (device names, trailing dots and spaces, 60-byte extension cuts, NFC/NFD, control
/// characters, path separators).
fn awkward_names() -> Vec<String> {
    let long_stem = "s".repeat(130);
    let ext_cut_on_space = format!(".{} bbbb", "a".repeat(58));
    let ext_cut_in_char = format!(".{}\u{65e5}\u{672c}", "a".repeat(58));
    let ext_spaces = format!(".{}b", " ".repeat(70));
    let stems = [
        "",
        "a",
        "con",
        "CON",
        "con ",
        "Nul",
        "com1",
        "LPT9",
        "com0",
        "e\u{301}",
        "e\u{85}\u{301}",
        "e:\u{301}",
        "\u{0}",
        "\u{7f}",
        "\u{9f}",
        ".",
        "..",
        " ",
        "x/y",
        "x\\y",
        "\u{65e5}\u{672c}",
        long_stem.as_str(),
    ];
    let joins = ["", " ", ".", "..", " .", ". "];
    let exts = [
        "",
        ".png",
        ".",
        ". png",
        ".p\u{301}",
        ext_cut_on_space.as_str(),
        ext_cut_in_char.as_str(),
        ext_spaces.as_str(),
    ];
    let tails = ["", " ", ".", ". ", "/", "\\", "\u{1}"];
    let mut names = Vec::new();
    for stem in stems {
        for join in joins {
            for ext in exts {
                for tail in tails {
                    names.push(format!("{stem}{join}{ext}{tail}"));
                }
            }
        }
    }
    names
}

#[test]
fn a_restored_media_name_is_stable_and_valid() {
    // restore(restore(x)) == restore(x), and every name the restore accepts passes
    // `validate_filename` and `media_target`.
    let root = TestDir::new();
    let media = root.file("media");
    let mut failures = Vec::new();
    for name in awkward_names() {
        let Some(restored) = restore_media_name(&name) else {
            continue;
        };
        let again = restore_media_name(&restored);
        let valid = validate_filename(&restored).is_ok();
        let target = media_target(&media, &restored, "0").is_ok();
        if again.as_deref() != Some(restored.as_str()) || !valid || !target {
            failures.push(format!("{name:?} -> {restored:?} -> {again:?}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{} names: {failures:#?}",
        failures.len()
    );
}

#[test]
fn a_media_target_is_an_error_or_a_file_directly_in_the_media_folder() {
    let root = TestDir::new();
    let media = root.file("media");
    let mut checked = 0;
    for name in awkward_names() {
        let candidates = [
            Some(name.clone()),
            normalize_filename(&name),
            restore_media_name(&name),
        ];
        for candidate in candidates.into_iter().flatten() {
            checked += 1;
            if let Ok(path) = media_target(&media, &candidate, "0") {
                assert_eq!(path.parent(), Some(media.as_path()), "{candidate:?}");
            }
        }
    }
    assert!(checked > 0);
}
