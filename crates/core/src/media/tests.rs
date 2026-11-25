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
        let dir =
            std::env::temp_dir().join(format!("athena-media-{tag}-{}-{n}", std::process::id()));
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
        ("trailing. . ", Some("trailing")),
        ("con", Some("con_")),
        ("CON.txt", Some("CON_.txt")),
        ("lpt9.wav", Some("lpt9_.wav")),
        ("com0.wav", Some("com0.wav")),
        ("console.txt", Some("console.txt")),
        (".hidden", Some(".hidden")),
        // NFD "é" becomes NFC.
        ("cafe\u{301}.jpg", Some("caf\u{e9}.jpg")),
        ("", None),
        ("..", None),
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
