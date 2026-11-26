//! P07.03 media change tracking tests (SYNC_PROTOCOL §5).

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, UNIX_EPOCH};

use super::{MediaChanges, MediaDb};
use crate::collection::{Collection, CollectionBuilder};
use crate::error::AppErrorKind;
use crate::progress::{CancellationToken, JobContext};
use crate::time::{FixedClock, TimestampMillis};

/// Scratch directory under `target/` (never the system temp dir).
struct Scratch(PathBuf);

impl Scratch {
    fn new(tag: &str) -> Self {
        static N: AtomicU32 = AtomicU32::new(0);
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/test-scratch")
            .join(format!(
                "media-sync-{tag}-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::SeqCst)
            ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn open(dir: &Scratch) -> Collection {
    CollectionBuilder::new(dir.0.join("collection.db"))
        .clock(Arc::new(FixedClock::new(TimestampMillis(
            1_710_084_600_000,
        ))))
        .build()
        .unwrap()
}

fn folder(col: &Collection) -> PathBuf {
    let f = col.paths().media_folder.clone();
    fs::create_dir_all(&f).unwrap();
    f
}

/// Writes a file and pins its mtime, so tests don't depend on filesystem timestamp resolution.
fn write(col: &Collection, name: &str, data: &[u8], mtime_secs: u64) {
    let path = folder(col).join(name);
    fs::write(&path, data).unwrap();
    File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(UNIX_EPOCH + Duration::from_secs(mtime_secs))
        .unwrap();
}

fn scan(col: &mut Collection) -> MediaChanges {
    col.register_media_changes(&JobContext::none()).unwrap()
}

fn changes(added: u32, changed: u32, removed: u32) -> MediaChanges {
    MediaChanges {
        added,
        changed,
        removed,
    }
}

fn mdb(col: &Collection) -> MediaDb {
    MediaDb::open(&col.paths().media_db).unwrap()
}

#[test]
fn detects_add_modify_delete_and_rescan_is_a_noop() {
    let dir = Scratch::new("amd");
    let mut col = open(&dir);
    assert_eq!(scan(&mut col), changes(0, 0, 0), "no folder yet");

    write(&col, "a.jpg", b"aaa", 1000);
    write(&col, "b.mp3", b"bbb", 1000);
    assert_eq!(scan(&mut col), changes(2, 0, 0));
    assert_eq!(col.dirty_media_count().unwrap(), 2);
    assert_eq!(scan(&mut col), changes(0, 0, 0), "repeated scan is a no-op");

    let entry = mdb(&col).entry("a.jpg").unwrap().unwrap();
    assert_eq!(
        entry.sha1.as_deref(),
        Some("7e240de74fb1ed08fa08d38063f6a6a91462a815")
    );
    assert_eq!((entry.mtime, entry.size, entry.dirty), (1_000_000, 3, true));

    // Pretend a media sync uploaded everything.
    mdb(&col)
        .mark_clean(&["a.jpg".into(), "b.mp3".into()])
        .unwrap();
    assert_eq!(col.dirty_media_count().unwrap(), 0);

    // Same size, new mtime, new content → changed.
    write(&col, "a.jpg", b"AAA", 2000);
    // Deleted.
    fs::remove_file(folder(&col).join("b.mp3")).unwrap();
    // Added.
    write(&col, "c.png", b"c", 2000);
    assert_eq!(scan(&mut col), changes(1, 1, 1));
    assert_eq!(scan(&mut col), changes(0, 0, 0));

    let dirty: Vec<_> = mdb(&col)
        .dirty_entries()
        .unwrap()
        .into_iter()
        .map(|e| (e.fname, e.sha1.is_some()))
        .collect();
    assert_eq!(
        dirty,
        [
            ("a.jpg".to_owned(), true),
            ("b.mp3".to_owned(), false),
            ("c.png".to_owned(), true)
        ]
    );
    // Uploading the deletion forgets the entry.
    mdb(&col).mark_clean(&["b.mp3".into()]).unwrap();
    assert_eq!(mdb(&col).entry("b.mp3").unwrap(), None);
}

#[test]
fn size_change_with_same_mtime_is_detected() {
    let dir = Scratch::new("size");
    let mut col = open(&dir);
    write(&col, "a.txt", b"one", 1000);
    scan(&mut col);
    mdb(&col).mark_clean(&["a.txt".into()]).unwrap();
    write(&col, "a.txt", b"longer", 1000);
    assert_eq!(scan(&mut col), changes(0, 1, 0));
}

#[test]
fn touching_without_changing_content_is_not_dirty() {
    let dir = Scratch::new("touch");
    let mut col = open(&dir);
    write(&col, "a.txt", b"same", 1000);
    scan(&mut col);
    mdb(&col).mark_clean(&["a.txt".into()]).unwrap();
    write(&col, "a.txt", b"same", 5000);
    assert_eq!(scan(&mut col), changes(0, 0, 0));
    let e = mdb(&col).entry("a.txt").unwrap().unwrap();
    assert_eq!((e.mtime, e.dirty), (5_000_000, false), "mtime refreshed");
}

#[test]
fn delete_then_readd_counts_as_added() {
    let dir = Scratch::new("readd");
    let mut col = open(&dir);
    write(&col, "a.txt", b"x", 1000);
    scan(&mut col);
    fs::remove_file(folder(&col).join("a.txt")).unwrap();
    assert_eq!(scan(&mut col), changes(0, 0, 1));
    assert_eq!(scan(&mut col), changes(0, 0, 0), "deletion recorded once");
    write(&col, "a.txt", b"x", 1000);
    assert_eq!(scan(&mut col), changes(1, 0, 0));
}

#[test]
fn ignores_subfolders_and_invalid_names() {
    let dir = Scratch::new("ignore");
    let mut col = open(&dir);
    let f = folder(&col);
    fs::create_dir_all(f.join("sub")).unwrap();
    fs::write(f.join("sub/inner.jpg"), b"x").unwrap();
    // Not in normalised form (trailing space); Check Media renames these.
    fs::write(f.join("bad name .jpg"), b"x").unwrap();
    write(&col, "good.jpg", b"x", 1000);
    assert_eq!(scan(&mut col), changes(1, 0, 0));
    assert!(mdb(&col).entry("sub").unwrap().is_none());
}

#[test]
fn cancelled_scan_changes_nothing() {
    let dir = Scratch::new("cancel");
    let mut col = open(&dir);
    for i in 0..150 {
        write(&col, &format!("f{i}.txt"), b"x", 1000);
    }
    let token = CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    let err = col.register_media_changes(&job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert_eq!(col.dirty_media_count().unwrap(), 0);
    assert_eq!(scan(&mut col), changes(150, 0, 0));
}

#[test]
fn last_media_usn_persists() {
    let dir = Scratch::new("usn");
    let col = open(&dir);
    folder(&col);
    assert_eq!(mdb(&col).last_media_usn().unwrap(), 0);
    mdb(&col).set_last_media_usn(42).unwrap();
    drop(col);
    let col = open(&dir);
    assert_eq!(mdb(&col).last_media_usn().unwrap(), 42);
}

#[test]
fn scan_does_not_create_an_undo_entry() {
    let dir = Scratch::new("undo");
    let mut col = open(&dir);
    write(&col, "a.txt", b"x", 1000);
    let before = col.undo_status();
    scan(&mut col);
    assert_eq!(col.undo_status(), before);
}

#[test]
fn in_memory_collections_have_no_media_tracking() {
    let mut col = CollectionBuilder::new(":memory:").build().unwrap();
    assert!(col.register_media_changes(&JobContext::none()).is_err());
    assert!(col.dirty_media_count().is_err());
}
