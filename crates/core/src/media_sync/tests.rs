//! P07.03 media change tracking tests (SYNC_PROTOCOL §5).

use std::fs::{self, File};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, UNIX_EPOCH};

use jade_sync_types::endpoints as ep;
use jade_sync_types::{
    MEDIA_MANIFEST_NAME, MediaBeginResponse, MediaManifest, MediaSanityResponse,
    MediaUploadResponse,
};

use super::{MediaChanges, MediaDb, MediaEntry};
use crate::collection::{Collection, CollectionBuilder};
use crate::error::AppErrorKind;
use crate::progress::{CancellationToken, JobContext};
use crate::sync_client::SyncAuth;
use crate::sync_client::client::Client;
use crate::sync_client::transport::{SyncRequest, SyncResponse, SyncTransport};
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
    // Not in normalised form (Anki's device rule wants `aux_.d.jpg`); Check Media renames these.
    // Not a trailing space: Windows strips it on create. From Windows 11 (build 22000; CI is
    // Server 2025) a name with an extension is never a device, so this one can be created.
    fs::write(f.join("aux.d.jpg"), b"x").unwrap();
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

/// A media sync server with no news for the client (its usn is the client's): it answers
/// begin, upload and sanity, and keeps every upload's manifest as `(name, sha1)` pairs.
struct QuietMediaServer {
    usn: i32,
    uploads: Mutex<Vec<Upload>>,
}

/// One upload's manifest: `(name, sha1)`, sha1 `None` for a deletion.
type Upload = Vec<(String, Option<String>)>;

impl QuietMediaServer {
    fn new(usn: i32) -> Self {
        Self {
            usn,
            uploads: Mutex::new(Vec::new()),
        }
    }

    fn uploads(&self) -> Vec<Upload> {
        self.uploads.lock().unwrap().clone()
    }
}

impl SyncTransport for QuietMediaServer {
    fn send(&self, request: SyncRequest) -> crate::error::Result<SyncResponse> {
        let body = match request.path.as_str() {
            ep::MEDIA_BEGIN => serde_json::to_vec(&MediaBeginResponse {
                media_usn: self.usn,
            }),
            ep::MEDIA_UPLOAD => {
                let mut zip = zip::ZipArchive::new(Cursor::new(request.body)).unwrap();
                let mut raw = Vec::new();
                zip.by_name(MEDIA_MANIFEST_NAME)
                    .unwrap()
                    .read_to_end(&mut raw)
                    .unwrap();
                let manifest: MediaManifest = serde_json::from_slice(&raw).unwrap();
                let processed = u32::try_from(manifest.entries.len()).unwrap();
                self.uploads.lock().unwrap().push(
                    manifest
                        .entries
                        .into_iter()
                        .map(|e| (e.fname, e.sha1))
                        .collect(),
                );
                serde_json::to_vec(&MediaUploadResponse {
                    processed,
                    media_usn: self.usn,
                })
            }
            ep::MEDIA_SANITY => serde_json::to_vec(&MediaSanityResponse::Ok),
            other => panic!("unexpected request {other}"),
        }
        .unwrap();
        Ok(SyncResponse {
            status: 200,
            content_encoding: None,
            body,
        })
    }
}

fn auth() -> SyncAuth {
    SyncAuth {
        endpoint: "http://sync.invalid".into(),
        access_token: "token".into(),
        refresh_token: "refresh".into(),
    }
}

/// COLPKG-MEDIA-ANKI-NAMES round 1, Must 1. `con.tar.gz` was a valid name before Jade took
/// Anki's normaliser (which now wants `con_.tar.gz`), so an existing profile can hold it,
/// synced. Anki's scan ignores a name that is not normalised (anki-ref
/// `rslib/src/sync/media/database/client/changetracker.rs:112-118`), so the tracked entry is
/// marked deleted (`:173`), and its upload sends a deletion without opening the file
/// (`rslib/src/sync/media/upload.rs:36-73`, `gather_zip_data_for_upload`: sha1 None, "uploading
/// deletion"). The sync must not abort on it, and the next sync is clean. The file stays on
/// disk for Check Media to rename. (`con.tar.gz` is an ordinary file on Windows 11 and Server
/// 2025, CI's runner: from build 22000 a name with an extension is never a device.)
#[test]
fn a_synced_name_the_normaliser_now_refuses_is_sent_as_a_deletion_and_sync_goes_on() {
    let dir = Scratch::new("old-name");
    let mut col = open(&dir);
    write(&col, "con.tar.gz", b"archive", 1000);
    mdb(&col)
        .put(&MediaEntry {
            fname: "con.tar.gz".into(),
            sha1: Some(crate::media::sha1_hex(b"archive")),
            mtime: 1_000_000,
            size: 7,
            dirty: false,
        })
        .unwrap();
    mdb(&col).set_last_media_usn(7).unwrap();
    let server = QuietMediaServer::new(7);

    col.sync_media_with(&server, &auth(), &JobContext::none())
        .unwrap();
    assert_eq!(
        server.uploads(),
        vec![vec![("con.tar.gz".to_owned(), None)]]
    );
    assert_eq!(mdb(&col).entry("con.tar.gz").unwrap(), None);
    assert_eq!(col.dirty_media_count().unwrap(), 0);
    assert!(folder(&col).join("con.tar.gz").is_file());

    col.sync_media_with(&server, &auth(), &JobContext::none())
        .unwrap();
    assert_eq!(server.uploads().len(), 1, "the second sync uploads nothing");
    assert_eq!(col.dirty_media_count().unwrap(), 0);
}

/// A dirty addition (sha1 set) tracked under `fname`.
fn dirty_addition(fname: &str) -> MediaEntry {
    MediaEntry {
        fname: fname.into(),
        sha1: Some(crate::media::sha1_hex(b"data")),
        mtime: 1_000_000,
        size: 4,
        dirty: true,
    }
}

/// COLPKG-MEDIA-ANKI-NAMES round 2, nit 4. Only a name the normaliser refuses drops an entry
/// from tracking; any other failure to reach the file (here: an in-memory collection has no
/// media folder) is an error, and the entry stays for the next sync.
#[test]
fn an_upload_failure_that_is_not_about_the_name_keeps_the_entry() {
    let dir = Scratch::new("no-folder");
    let mut col = CollectionBuilder::new(":memory:").build().unwrap();
    let mut db = MediaDb::open(&dir.0.join("media.db")).unwrap();
    db.put(&dirty_addition("a.png")).unwrap();
    let server = QuietMediaServer::new(7);
    let client = Client::new(&server, Some("token"));

    let err = col
        .media_upload(&client, &mut db, &JobContext::none())
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput, "{err:?}");
    assert_eq!(db.entry("a.png").unwrap(), Some(dirty_addition("a.png")));
    assert_eq!(server.uploads(), Vec::<Upload>::new());
}

/// COLPKG-MEDIA-ANKI-NAMES round 2, nit 5. A batch whose every entry is dropped (an addition
/// under a name the normaliser refuses) sends nothing: Anki discards the batch and asks for the
/// next one, which is empty, so it stops (anki-ref `rslib/src/sync/media/syncer.rs:193-211`).
#[test]
fn a_batch_whose_entries_are_all_dropped_is_not_posted() {
    let dir = Scratch::new("all-dropped");
    let mut col = open(&dir);
    let mut db = mdb(&col);
    db.put(&dirty_addition("con.tar.gz")).unwrap();
    let server = QuietMediaServer::new(7);
    let client = Client::new(&server, Some("token"));

    let usn = col
        .media_upload(&client, &mut db, &JobContext::none())
        .unwrap();
    assert_eq!(server.uploads(), Vec::<Upload>::new());
    assert_eq!(usn, None);
    assert_eq!(db.entry("con.tar.gz").unwrap(), None);
}
