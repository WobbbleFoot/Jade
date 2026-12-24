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

use super::colpkg::{fake_case, ignores_case, media_target, restore_media_name};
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
    package_from(&fixture_path(fixture), fixture, dir, media)
}

/// The package at `source` (in `format`) with its media map and media files replaced by
/// `media`, written to `dir/in/package.colpkg`.
pub(super) fn package_from(
    source: &Path,
    format: Fixture,
    dir: &Path,
    media: &[(&str, &[u8])],
) -> PathBuf {
    package_listing(source, format, dir, media, &[])
}

/// [`package_from`], except that the entries at the `absent` indexes are listed in the media
/// map but have no file in the zip (a damaged or hand-made package).
pub(super) fn package_listing(
    source: &Path,
    format: Fixture,
    dir: &Path,
    media: &[(&str, &[u8])],
    absent: &[usize],
) -> PathBuf {
    let fixture = format;
    let mut archive = zip::ZipArchive::new(std::fs::File::open(source).unwrap()).unwrap();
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
        if absent.contains(&i) {
            continue;
        }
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
        .close()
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
    .map(|done| done.media_files)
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

/// Restores a package with these media files, the `absent` ones listed but not in the zip, and one
/// note naming them all; returns the media folder and the names the restored note has.
fn restored_with_note(
    fixture: Fixture,
    media: &[(&str, &[u8])],
    absent: &[usize],
    ignores_case: Option<bool>,
) -> (BTreeMap<String, Vec<u8>>, Vec<String>) {
    let root = TestDir::new();
    let source = root.file("source.colpkg");
    let mut col = CollectionBuilder::new(root.file("source.anki2"))
        .build()
        .unwrap();
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let mut note = col.new_note(basic.id).unwrap();
    note.fields[0] = media
        .iter()
        .map(|(name, _)| format!("<img src=\"{name}\">"))
        .collect();
    col.add_note(&mut note, crate::ids::DeckId(1)).unwrap();
    let legacy = fixture == Fixture::Legacy;
    col.export_colpkg(&source, false, legacy, &JobContext::none())
        .unwrap();
    col.close().unwrap();
    let package = package_listing(&source, fixture, root.path(), media, absent);
    let profile = profile(root.path());
    fake_case::set(ignores_case);
    let restored = restore(&package, &profile);
    fake_case::set(None);
    assert_eq!(restored.unwrap() as usize, media.len() - absent.len());
    let col = CollectionBuilder::new(&profile.col).build().unwrap();
    let field = col.get_note(note.id).unwrap().unwrap().fields.remove(0);
    let refs = crate::text::extract_media_refs(&field);
    let names = refs.into_iter().map(|found| found.fname).collect();
    col.close().unwrap();
    (media_files(&profile), names)
}

/// Every reference names a file with its own bytes, and no two files are one name.
fn assert_all_kept(media: &[(&str, &[u8])], ignores_case: Option<bool>) -> Vec<String> {
    let mut last = Vec::new();
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        let (files, names) = restored_with_note(fixture, media, &[], ignores_case);
        assert_eq!(files.len(), media.len(), "{:?}", files.keys());
        for (name, (_, data)) in names.iter().zip(media) {
            assert_eq!(files.get(name).map(Vec::as_slice), Some(*data), "{name}");
        }
        last = names;
    }
    last
}

/// Changed by MEDIA-HASH-CHECK (it was "keep the last file", as Anki's legacy restore): the file
/// that has the name keeps it, the one whose name was cleaned up gets another, whatever the order.
#[test]
fn two_package_media_names_that_normalise_to_one_name_are_both_kept() {
    let hashed = format!("chart-{}.png", crate::media::sha1_hex(b"first"));
    let media: [(&str, &[u8]); 2] = [("chart:.png", b"first"), ("chart.png", b"second")];
    assert_eq!(assert_all_kept(&media, None), [&*hashed, "chart.png"]);
    let media = [media[1], media[0]];
    assert_eq!(assert_all_kept(&media, None), ["chart.png", &*hashed]);
    // Neither has the name: the note follows both.
    let both: [(&str, &[u8]); 2] = [("chart:.png", b"first"), ("chart?.png", b"second")];
    let other = format!("chart-{}.png", crate::media::sha1_hex(b"second"));
    assert_eq!(assert_all_kept(&both, None), ["chart.png", &*other]);
    // The other name is taken too, by another file of the package.
    let media = [media[0], media[1], (&*hashed, b"edited")];
    assert_all_kept(&media, None);
}

/// A package can list a file it doesn't have. That entry must not stand between two others that
/// want its name.
#[test]
fn a_listed_file_that_is_absent_does_not_hide_a_clash() {
    let media: [(&str, &[u8]); 3] = [
        ("chart.png", b"absent"),
        ("chart:.png", b"first"),
        ("chart?.png", b"second"),
    ];
    let hashed = format!("chart-{}.png", crate::media::sha1_hex(b"second"));
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        let (files, names) = restored_with_note(fixture, &media, &[0], None);
        assert_eq!(files.len(), 2, "{:?}", files.keys());
        assert_eq!(files["chart.png"], b"first");
        assert_eq!(files[&hashed], b"second");
        assert_eq!(names[1..], ["chart.png", &*hashed]);
    }
}

#[test]
fn names_that_differ_only_in_case_are_both_kept_where_the_folder_ignores_case() {
    let media: [(&str, &[u8]); 3] = [("Cat.png", b"A"), ("cat.png", b"B"), ("dog.png", b"C")];
    // One file on such a folder, so the second gets another name, and the note follows.
    let hashed = format!("cat-{}.png", crate::media::sha1_hex(b"B"));
    let names = assert_all_kept(&media, Some(true));
    assert_eq!(names, ["Cat.png", &*hashed, "dog.png"]);
    // Elsewhere they are two files, and the restore stays exact.
    #[cfg(not(any(windows, target_vendor = "apple")))]
    assert_eq!(
        assert_all_kept(&media, None),
        ["Cat.png", "cat.png", "dog.png"]
    );
}

#[test]
fn whether_a_folder_ignores_case_is_asked_of_the_folder() {
    let root = TestDir::new();
    std::fs::write(root.file("probe"), b"").unwrap();
    let expected = root.file("PROBE").exists();
    for folder in [root.path().to_path_buf(), root.file("not/made/yet")] {
        assert_eq!(ignores_case(&folder).unwrap(), expected);
    }
    assert_eq!(root.entries(), 1, "nothing is left behind");
}

#[test]
fn a_package_media_name_with_illegal_characters_is_restored_under_its_normalised_name() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        restores_as(fixture, "chart: one.png", "chart one.png");
        restores_as(fixture, "a*b?.png", "ab.png");
        // Changed per A-COLPKG-MEDIA-ANKI-NAMES: Anki appends `_` to a trailing space or dot
        // (anki-ref `rslib/src/media/files.rs:120-122`) instead of trimming.
        restores_as(fixture, "trailing.png. ", "trailing.png. _");
    }
}

/// A-COLPKG-MEDIA-ANKI-NAMES: names Anki keeps are restored as they are. Off Windows only: on
/// Windows 10 the OS reads `con .png` as the console (the fallback, `colpkg_device_tests.rs`).
#[cfg(not(windows))]
#[test]
fn a_package_media_name_anki_keeps_is_restored_under_that_name() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        restores_as(fixture, "con .png", "con .png");
        restores_as(fixture, "foo .png", "foo .png");
        restores_as(fixture, "nul .txt", "nul .txt");
    }
}

/// Documented deviation (ANALYSIS §15 RULE, §18 `.colpkg` media names row): Anki removes
/// `[`, `]` and `^` and turns NBSP into a space; Jade keeps the name as it is (round 1,
/// finding 6). `media_name_parity_tests` pins Anki's side of each row.
#[test]
fn a_package_media_name_with_brackets_a_caret_or_nbsp_is_restored_as_it_is() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        for name in [
            "a[1].png",
            "[x].png",
            "x^2.png",
            "a\u{a0}b.png",
            "con[].png",
        ] {
            restores_as(fixture, name, name);
        }
    }
}

#[test]
fn restoring_con_space_png_leaves_an_existing_con_underscore_png_byte_identical() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        let root = TestDir::new();
        let package = package_with_media(root.path(), fixture, &[("con .png", b"package")]);
        let profile = profile(root.path());
        std::fs::create_dir_all(&profile.media).unwrap();
        std::fs::write(profile.media.join("con_.png"), b"mine").unwrap();
        assert_eq!(restore(&package, &profile).unwrap(), 1);
        let files = media_files(&profile);
        assert_eq!(files["con_.png"], b"mine");
        assert_eq!(files.len(), 2, "{:?}", files.keys());
    }
}

#[test]
fn a_package_media_name_with_a_path_is_refused_like_anki_filename_is_safe() {
    // Anki `filename_is_safe` (anki-ref `rslib/io/src/lib.rs:313-321`) on the raw name.
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        refused_with_nothing_written(fixture, "x/y.png");
        refused_with_nothing_written(fixture, "x\\y.png");
    }
}

/// On Windows `C:x.png` starts with a drive prefix, so it is not one plain component.
#[cfg(windows)]
#[test]
fn a_package_media_name_with_a_drive_prefix_is_refused_on_windows() {
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        refused_with_nothing_written(fixture, "C:x.png");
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
        // Names the normaliser empties: illegal characters only.
        for name in ["*?<>|", "*", ":"] {
            let err = refused_with_nothing_written(fixture, name);
            // The error names the package entry (A-Q6), not the file name.
            let details = err.details.as_ref().unwrap();
            assert_eq!(details["zipName"], "1", "{name:?}");
        }
        // Changed per A-COLPKG-MEDIA-ANKI-NAMES: dots and spaces only are usable in Anki
        // (`...` → `..._`, anki-ref `rslib/src/media/files.rs:120-122`).
        restores_as(fixture, "...", "..._");
        restores_as(fixture, ". .", ". ._");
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
    // Changed per A-COLPKG-MEDIA-ANKI-NAMES (Anki's normaliser, anki-ref
    // `rslib/src/media/files.rs:92-125`): the device rule looks at the first `.` only
    // (`con..png` → `con_..png`; `con .png` is kept, see
    // `a_package_media_name_anki_keeps_is_restored_under_that_name`); a short extension is never
    // cut; C1 controls such as U+0085 stay. NFC after a removed character still needs a second
    // pass: `e*` replaces `e:` because `e:` is a drive prefix on Windows (refused there by
    // `filename_is_safe`).
    let long_ext = format!("file.{} bbbb", "a".repeat(58));
    for fixture in [Fixture::Latest, Fixture::Legacy] {
        restores_as(fixture, "con..png", "con_..png");
        restores_as(fixture, &long_ext, &long_ext);
        restores_as(fixture, "e\u{85}\u{301}.png", "e\u{85}\u{301}.png");
        // A removed character between a letter and its combining accent: NFC after removal.
        restores_as(fixture, "e*\u{301}.png", "\u{e9}.png");
        restores_as(fixture, "e\u{7f}\u{301}.png", "\u{e9}.png");
    }
}

/// Awkward package media names: every combination of a stem, a join, an extension and a tail
/// (device names, trailing dots and spaces, 60-byte extension cuts, NFC/NFD, control
/// characters, path separators).
pub(super) fn awkward_names() -> Vec<String> {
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
