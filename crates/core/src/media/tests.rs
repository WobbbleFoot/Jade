//! P07.01 media folder tests.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use super::files::{MAX_FILENAME_LENGTH, normalize_filename, sha1_hex, trash_folder};
use crate::collection::{Collection, CollectionBuilder};
use crate::error::AppErrorKind;
use crate::time::{FixedClock, TimestampMillis};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("jade-media-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn open(dir: &TempDir) -> Collection {
    CollectionBuilder::new(dir.0.join("collection.db"))
        .clock(Arc::new(FixedClock::new(TimestampMillis(
            1_710_084_600_000,
        ))))
        .build()
        .unwrap()
}

#[test]
fn normalize_table() {
    let cases: &[(&str, Option<&str>)] = &[
        ("foo.jpg", Some("foo.jpg")),
        ("a/b\\c:d*e?f\"g<h>i|j.png", Some("abcdefghij.png")),
        ("tab\there\n.mp3", Some("tabhere.mp3")),
        // Changed per A-COLPKG-MEDIA-ANKI-NAMES: Anki appends `_` to a trailing space or dot
        // (anki-ref `rslib/src/media/files.rs:120-122`) instead of trimming.
        ("trailing. . ", Some("trailing. . _")),
        ("con", Some("con_")),
        ("CON.txt", Some("CON_.txt")),
        ("lpt9.wav", Some("lpt9_.wav")),
        ("com0.wav", Some("com0.wav")),
        ("console.txt", Some("console.txt")),
        (".hidden", Some(".hidden")),
        // NFD "é" becomes NFC.
        ("cafe\u{301}.jpg", Some("caf\u{e9}.jpg")),
        // Anki's device rule: a device name followed by `.` or the end (`files.rs:32-47`).
        ("con .png", Some("con .png")),
        ("nul .txt", Some("nul .txt")),
        ("con..png", Some("con_..png")),
        ("con.tar.gz", Some("con_.tar.gz")),
        ("COM1", Some("COM1_")),
        ("aux_.png", Some("aux_.png")),
        // No stem trim; only the end of the whole name gets `_`.
        ("foo .png", Some("foo .png")),
        ("...", Some("..._")),
        (". .", Some(". ._")),
        ("x.png.", Some("x.png._")),
        // Only ASCII controls are removed (`files.rs:77`); C1 controls stay.
        ("a\u{85}b.png", Some("a\u{85}b.png")),
        ("a\u{7f}b.png", Some("ab.png")),
        ("", None),
        (".", None),
        ("..", None),
        ("*?", None),
        ("./", None),
        ("/", None),
        ("../", None),
    ];
    for (input, expected) in cases {
        assert_eq!(
            normalize_filename(input).as_deref(),
            *expected,
            "input {input:?}"
        );
    }
}

#[test]
fn long_names_are_truncated_keeping_extension() {
    let long = format!("{}.jpeg", "é".repeat(200));
    let out = normalize_filename(&long).unwrap();
    assert!(out.len() <= MAX_FILENAME_LENGTH);
    assert!(out.ends_with(".jpeg"));
    assert!(out.starts_with("éé"));
}

#[test]
fn long_names_are_truncated_like_anki() {
    // Anki `truncate_filename` (anki-ref `rslib/src/media/files.rs:221-268`): extension capped
    // at 10 bytes, stem at 120 - ext - 2 bytes, `_` appended if the cut ends on a space or dot.
    let long = format!("{}.jpeg", "a".repeat(200));
    assert_eq!(
        normalize_filename(&long).as_deref(),
        Some(format!("{}.jpeg", "a".repeat(114)).as_str())
    );
    let long_ext = format!("x.{}", "e".repeat(130));
    assert_eq!(
        normalize_filename(&long_ext).as_deref(),
        Some(format!("x.{}", "e".repeat(10)).as_str())
    );
    // No extension: the stem is cut at 118 bytes, ending on the space.
    let cut_on_space = format!("{} {}", "a".repeat(117), "b".repeat(10));
    assert_eq!(
        normalize_filename(&cut_on_space).as_deref(),
        Some(format!("{} _", "a".repeat(117)).as_str())
    );
}

#[cfg(not(windows))]
#[test]
fn a_name_anki_keeps_is_added_as_it_is_off_windows() {
    let dir = TempDir::new("anki-names");
    let mut col = open(&dir);
    let folder = col.paths().media_folder.clone();
    assert_eq!(col.add_media_file("con .png", b"c").unwrap(), "con .png");
    assert_eq!(std::fs::read(folder.join("con .png")).unwrap(), b"c");
    assert_eq!(
        col.media_file_path("con .png").unwrap(),
        folder.join("con .png")
    );
}

#[test]
fn a_name_the_os_maps_to_a_device_is_added_under_the_fallback_name() {
    let dir = TempDir::new("device-add");
    let mut col = open(&dir);
    let folder = col.paths().media_folder.clone();
    let _probe = super::fake_device_probe::install(super::fake_device_probe::windows_10_rule);
    // Anki keeps `nul .tar.gz`; Windows 10 reads it as NUL.
    assert_eq!(
        col.add_media_file("nul .tar.gz", b"n").unwrap(),
        "nul_.tar.gz"
    );
    assert_eq!(std::fs::read(folder.join("nul_.tar.gz")).unwrap(), b"n");
    assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
    // The path of a device name is refused, never handed to a reader.
    let err = col.media_file_path("nul .tar.gz").unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert!(col.media_file_path("nul_.tar.gz").is_ok());
}

#[test]
fn a_name_that_stays_a_device_after_the_fallback_is_refused_and_nothing_is_written() {
    let dir = TempDir::new("device-refuse");
    let mut col = open(&dir);
    let folder = col.paths().media_folder.clone();
    let _probe = super::fake_device_probe::install(|_| true);
    let err = col.add_media_file("con .png", b"c").unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert!(!folder.exists() || std::fs::read_dir(&folder).unwrap().count() == 0);
}

#[test]
fn add_reuses_identical_content_and_hashes_conflicts() {
    let dir = TempDir::new("add");
    let mut col = open(&dir);
    let folder = col.paths().media_folder.clone();

    assert_eq!(col.add_media_file("a/b.jpg", b"one").unwrap(), "ab.jpg");
    assert_eq!(std::fs::read(folder.join("ab.jpg")).unwrap(), b"one");
    // Same content → same name, nothing new written.
    assert_eq!(col.add_media_file("ab.jpg", b"one").unwrap(), "ab.jpg");
    // Different content → hashed stem; repeated adds reuse it.
    let expected = format!("ab-{}.jpg", sha1_hex(b"two"));
    assert_eq!(col.add_media_file("ab.jpg", b"two").unwrap(), expected);
    assert_eq!(col.add_media_file("ab.jpg", b"two").unwrap(), expected);
    assert_eq!(std::fs::read(folder.join(&expected)).unwrap(), b"two");
    assert_eq!(std::fs::read(folder.join("ab.jpg")).unwrap(), b"one");
    assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 2);
    assert_eq!(
        col.media_file_sha1("ab.jpg").unwrap(),
        Some(sha1_hex(b"one"))
    );
    assert_eq!(col.media_file_sha1("nope.jpg").unwrap(), None);

    let err = col.add_media_file("..", b"x").unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
}

/// MEDIA-LATEX-UNUSED: a clash on a long name must give a name Jade accepts, or the card can't
/// load the file and a full backup leaves it out.
#[test]
fn a_clashing_long_name_stays_within_the_limit() {
    let dir = TempDir::new("longclash");
    let mut col = open(&dir);
    let trash = trash_folder(&col.paths().media_folder.clone());
    // 114 bytes, two per letter: valid, but not with 41 more.
    let name = format!("{}.mp3", "\u{e9}".repeat(55));
    assert_eq!(col.add_media_file(&name, b"one").unwrap(), name);
    let hashed = col.add_media_file(&name, b"two").unwrap();
    assert!(
        hashed.len() <= MAX_FILENAME_LENGTH,
        "{} bytes",
        hashed.len()
    );
    assert!(hashed.ends_with(&format!("-{}.mp3", sha1_hex(b"two"))));
    let path = col.media_file_path(&hashed).unwrap();
    assert_eq!(std::fs::read(path).unwrap(), b"two");
    assert_eq!(col.add_media_file(&name, b"two").unwrap(), hashed);

    // The same clash in the trash.
    col.trash_media_files(std::slice::from_ref(&name)).unwrap();
    col.add_media_file(&name, b"three").unwrap();
    col.trash_media_files(std::slice::from_ref(&name)).unwrap();
    let trashed: Vec<String> = std::fs::read_dir(&trash)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(trashed.len(), 2);
    for name in trashed {
        assert_eq!(normalize_filename(&name), Some(name));
    }
}

#[test]
fn file_path_rejects_traversal() {
    let dir = TempDir::new("path");
    let col = open(&dir);
    let folder = col.paths().media_folder.clone();
    assert_eq!(col.media_file_path("x.png").unwrap(), folder.join("x.png"));
    for bad in [
        "../x.png",
        "..",
        "a/../../etc/passwd",
        "/etc/passwd",
        "..\\x.png",
        "C:x.png",
        "",
        "x.png.",
        "cafe\u{301}.jpg",
    ] {
        let err = col.media_file_path(bad).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput, "{bad:?}");
    }
}

#[test]
fn trash_moves_files_and_handles_conflicts() {
    let dir = TempDir::new("trash");
    let mut col = open(&dir);
    let folder = col.paths().media_folder.clone();
    let trash = trash_folder(&folder);
    assert_eq!(trash, dir.0.join("collection.media.trash"));

    col.add_media_file("a.mp3", b"first").unwrap();
    col.add_media_file("b.mp3", b"bee").unwrap();
    col.trash_media_files(&["a.mp3".into(), "missing.mp3".into()])
        .unwrap();
    assert!(!folder.join("a.mp3").exists());
    assert!(folder.join("b.mp3").exists());
    assert_eq!(std::fs::read(trash.join("a.mp3")).unwrap(), b"first");

    // A second, different a.mp3 doesn't overwrite the trashed one.
    col.add_media_file("a.mp3", b"second").unwrap();
    col.trash_media_files(&["a.mp3".into()]).unwrap();
    assert_eq!(std::fs::read(trash.join("a.mp3")).unwrap(), b"first");
    let hashed = format!("a-{}.mp3", sha1_hex(b"second"));
    assert_eq!(std::fs::read(trash.join(hashed)).unwrap(), b"second");

    // Traversal is rejected before anything moves.
    let err = col
        .trash_media_files(&["b.mp3".into(), "../collection.db".into()])
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert!(folder.join("b.mp3").exists());
}

#[test]
fn in_memory_collection_has_no_media_folder() {
    let mut col =
        Collection::new_in_memory(FixedClock::new(TimestampMillis(1_710_084_600_000))).unwrap();
    let err = col.add_media_file("a.jpg", b"x").unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
}

/// UNCHECKED-AREAS 56: the tag the editor writes for an added file must read back as its stored
/// name (Anki cleans it on add, `rslib/src/media/files.rs:74-81, 105-113`).
#[test]
fn a_file_the_user_adds_gets_a_name_its_sound_tag_can_carry() {
    let dir = TempDir::new("user-add");
    let mut col = open(&dir);
    for (name, stored) in [
        ("song[1].mp3", "song1.mp3"),
        ("x^2.mp3", "x2.mp3"),
        ("a\u{a0}b.mp3", "a b.mp3"),
        ("con[].mp3", "con_.mp3"),
        ("Q#1 50%.mp3", "Q#1 50%.mp3"),
        ("e^\u{301}.mp3", "\u{e9}.mp3"),
    ] {
        let got = col.add_user_media_file(name, name.as_bytes()).unwrap();
        assert_eq!(got, stored);
        // As the editor's `escapeText` writes it.
        let tag = format!("[sound:{}]", got.replace('\u{a0}', "&nbsp;"));
        let refs = crate::text::extract_media_refs(&tag);
        assert_eq!(refs.len(), 1, "{tag}");
        let path = col.media_file_path(&refs[0].fname).unwrap();
        assert_eq!(std::fs::read(path).unwrap(), name.as_bytes(), "{tag}");
    }
    for nothing_left in ["[]", "^", "[.]"] {
        let err = col.add_user_media_file(nothing_left, b"x").unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
    }
    // A file from a package keeps its name (ANALYSIS §15).
    let kept = col.add_media_file("song[1].mp3", b"package").unwrap();
    assert_eq!(kept, "song[1].mp3");
}

/// Every file's content in `folder`.
fn contents(folder: &std::path::Path) -> Vec<Vec<u8>> {
    let files = std::fs::read_dir(folder).unwrap();
    let mut all: Vec<_> = files
        .map(|f| std::fs::read(f.unwrap().path()).unwrap())
        .collect();
    all.sort();
    all
}

/// MEDIA-HASH-CHECK: a file that was edited after it was stored keeps its `x-<sha1>.png` name, so
/// that name says nothing about what is in it.
#[test]
fn a_name_with_a_hash_is_not_trusted_without_reading_the_file() {
    let dir = TempDir::new("hash-name");
    let mut col = open(&dir);
    let folder = col.paths().media_folder.clone();
    let hashed = format!("x-{}.png", sha1_hex(b"good"));
    col.add_media_file("x.png", b"first").unwrap();
    std::fs::write(folder.join(&hashed), b"edited").unwrap();

    let name = col.add_media_file("x.png", b"good").unwrap();
    assert_eq!(std::fs::read(folder.join(&name)).unwrap(), b"good");
    assert!(super::validate_filename(&name).is_ok(), "{name}");
    assert_eq!(col.add_media_file("x.png", b"good").unwrap(), name);
    assert_eq!(
        contents(&folder),
        [b"edited".to_vec(), b"first".to_vec(), b"good".to_vec()]
    );
    // A long name still fits, also with the next free name taken.
    let long = format!("{}.png", "n".repeat(200));
    let mut names = std::collections::BTreeSet::new();
    names.insert(col.add_media_file(&long, b"0").unwrap());
    for _ in 0..3 {
        let name = col.add_media_file(&long, b"long").unwrap();
        assert!(name.len() <= MAX_FILENAME_LENGTH);
        assert!(super::validate_filename(&name).is_ok(), "{name}");
        assert_eq!(std::fs::read(folder.join(&name)).unwrap(), b"long");
        std::fs::write(folder.join(&name), b"edited").unwrap();
        assert!(names.insert(name));
    }
}

#[test]
fn trashing_and_restoring_never_lose_a_file_to_a_hash_name() {
    let dir = TempDir::new("hash-trash");
    let mut col = open(&dir);
    let folder = col.paths().media_folder.clone();
    let trash = trash_folder(&folder);
    let hashed = format!("x-{}.png", sha1_hex(b"good"));
    let all = [b"edited".to_vec(), b"first".to_vec(), b"good".to_vec()];

    // Into the trash, where both names are taken by other files.
    std::fs::create_dir_all(&trash).unwrap();
    std::fs::write(trash.join("x.png"), b"first").unwrap();
    std::fs::write(trash.join(&hashed), b"edited").unwrap();
    col.add_media_file("x.png", b"good").unwrap();
    col.trash_media_files(&["x.png".into()]).unwrap();
    assert!(!folder.join("x.png").exists());
    assert_eq!(contents(&trash), all);

    // And back, where both are taken in the media folder.
    std::fs::remove_dir_all(&trash).unwrap();
    std::fs::create_dir_all(&trash).unwrap();
    std::fs::write(trash.join("x.png"), b"good").unwrap();
    std::fs::write(folder.join("x.png"), b"first").unwrap();
    std::fs::write(folder.join(&hashed), b"edited").unwrap();
    assert_eq!(col.restore_media_trash().unwrap(), 1);
    assert_eq!(contents(&folder), all);
    assert!(contents(&trash).is_empty());
}

#[test]
fn a_trashed_file_goes_only_once_the_restored_one_is_on_the_disk() {
    let dir = TempDir::new("flush");
    let mut col = open(&dir);
    let folder = col.paths().media_folder.clone();
    col.add_media_file("x.png", b"good").unwrap();
    col.trash_media_files(&["x.png".into()]).unwrap();
    // One that can't be flushed doesn't stop the rest; the error comes at the end.
    col.add_media_file("y.png", b"next").unwrap();
    col.trash_media_files(&["y.png".into()]).unwrap();
    super::files::fail_next_flush::set();
    col.restore_media_trash().unwrap_err();
    assert_eq!(contents(&trash_folder(&folder)), [b"good".to_vec()]);
    assert_eq!(contents(&folder), [b"good".to_vec(), b"next".to_vec()]);
    // The next try finishes it.
    assert_eq!(col.restore_media_trash().unwrap(), 1);
    assert_eq!(contents(&folder), [b"good".to_vec(), b"next".to_vec()]);
    assert!(contents(&trash_folder(&folder)).is_empty());
}
