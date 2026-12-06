//! P07.03 media change tracking tests (SYNC_PROTOCOL §5).

use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, UNIX_EPOCH};

use jade_sync_types::endpoints as ep;
use jade_sync_types::{
    MEDIA_MANIFEST_NAME, MediaBeginResponse, MediaChange, MediaChangesResponse,
    MediaDownloadRequest, MediaManifest, MediaManifestEntry, MediaSanityResponse,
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

// MEDIA-SYNC-TRASH: media sync never loses a local file. A server deletion moves the file to
// the media trash, as Anki's `remove_files` does (anki-ref `rslib/src/sync/media/syncer.rs:
// 143-147` → `rslib/src/media/mod.rs:92-97` → `rslib/src/media/files.rs:333-372`), and a
// local edit that loses a conflict is never overwritten or replaced.

/// The server usn every scripted sync starts from on the client.
const CLIENT_USN: i32 = 3;
/// The server usn the scripted server reports.
const SERVER_USN: i32 = 5;

/// A media sync server with news: it answers begin, changes (`changes`), download (`files`:
/// the bytes per name, `None` = deleted since the change list), upload and sanity.
struct ScriptedMediaServer {
    changes: Vec<MediaChange>,
    files: Vec<(String, Option<Vec<u8>>)>,
    uploads: Mutex<Vec<Upload>>,
}

impl ScriptedMediaServer {
    fn new(changes: Vec<MediaChange>, files: Vec<(String, Option<Vec<u8>>)>) -> Self {
        Self {
            changes,
            files,
            uploads: Mutex::new(Vec::new()),
        }
    }

    fn uploads(&self) -> Vec<Upload> {
        self.uploads.lock().unwrap().clone()
    }

    fn download(&self, body: &[u8]) -> Vec<u8> {
        let request: MediaDownloadRequest = serde_json::from_slice(body).unwrap();
        let mut manifest = MediaManifest::default();
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default();
        for fname in request.fnames {
            let (_, data) = self.files.iter().find(|(n, _)| *n == fname).unwrap();
            if let Some(data) = data {
                w.start_file(MediaManifest::zip_entry_name(manifest.entries.len()), opts)
                    .unwrap();
                w.write_all(data).unwrap();
            }
            manifest.entries.push(MediaManifestEntry {
                fname,
                sha1: data.as_deref().map(crate::media::sha1_hex),
            });
        }
        w.start_file(MEDIA_MANIFEST_NAME, opts).unwrap();
        w.write_all(&serde_json::to_vec(&manifest).unwrap())
            .unwrap();
        w.finish().unwrap().into_inner()
    }
}

impl SyncTransport for ScriptedMediaServer {
    fn send(&self, request: SyncRequest) -> crate::error::Result<SyncResponse> {
        let path = request.path.as_str();
        let body = if path == ep::MEDIA_BEGIN {
            serde_json::to_vec(&MediaBeginResponse {
                media_usn: SERVER_USN,
            })
            .unwrap()
        } else if path.starts_with(ep::MEDIA_CHANGES) {
            assert_eq!(path, format!("{}?since={CLIENT_USN}", ep::MEDIA_CHANGES));
            serde_json::to_vec(&MediaChangesResponse {
                changes: self.changes.clone(),
            })
            .unwrap()
        } else if path == ep::MEDIA_DOWNLOAD {
            self.download(&request.body)
        } else {
            // Upload and sanity: the quiet server's answers.
            let quiet = QuietMediaServer::new(SERVER_USN);
            let response = quiet.send(request)?;
            self.uploads.lock().unwrap().extend(quiet.uploads());
            return Ok(response);
        };
        Ok(SyncResponse {
            status: 200,
            content_encoding: None,
            body,
        })
    }
}

fn change(fname: &str, data: Option<&[u8]>) -> MediaChange {
    MediaChange {
        fname: fname.into(),
        sha1: data.map(crate::media::sha1_hex),
        usn: SERVER_USN,
    }
}

/// `<media folder>.trash`.
fn trash(col: &Collection) -> PathBuf {
    let mut name = folder(col).into_os_string();
    name.push(".trash");
    PathBuf::from(name)
}

/// A file already synced: on disk, tracked clean, and the client at [`CLIENT_USN`].
fn synced(col: &mut Collection, name: &str, data: &[u8]) {
    write(col, name, data, 1000);
    scan(col);
    mdb(col).mark_clean(&[name.into()]).unwrap();
    mdb(col).set_last_media_usn(CLIENT_USN).unwrap();
}

/// A local edit not yet uploaded: on disk, tracked dirty, and the client at [`CLIENT_USN`].
fn edited(col: &mut Collection, name: &str, data: &[u8]) {
    write(col, name, data, 1000);
    scan(col);
    mdb(col).set_last_media_usn(CLIENT_USN).unwrap();
}

fn sync(col: &mut Collection, server: &ScriptedMediaServer) -> crate::error::Result<()> {
    col.sync_media_with(server, &auth(), &JobContext::none())
}

/// Site 1: a deletion in the server's change list.
#[test]
fn a_server_deletion_moves_the_local_file_to_the_trash() {
    let dir = Scratch::new("trash-delete");
    let mut col = open(&dir);
    synced(&mut col, "a.jpg", b"old");
    let server = ScriptedMediaServer::new(vec![change("a.jpg", None)], vec![]);

    sync(&mut col, &server).unwrap();
    assert!(!folder(&col).join("a.jpg").exists());
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"old");
    assert_eq!(mdb(&col).entry("a.jpg").unwrap(), None);
    assert_eq!(mdb(&col).last_media_usn().unwrap(), SERVER_USN);
    assert_eq!(scan(&mut col), changes(0, 0, 0));
    assert_eq!(server.uploads(), Vec::<Upload>::new());
}

/// Site 2: the change list says "changed", the download manifest says "deleted since".
#[test]
fn a_deletion_found_in_the_download_manifest_moves_the_file_to_the_trash() {
    let dir = Scratch::new("trash-manifest");
    let mut col = open(&dir);
    synced(&mut col, "a.jpg", b"old");
    let server = ScriptedMediaServer::new(
        vec![change("a.jpg", Some(b"new"))],
        vec![("a.jpg".into(), None)],
    );

    sync(&mut col, &server).unwrap();
    assert!(!folder(&col).join("a.jpg").exists());
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"old");
    assert_eq!(mdb(&col).entry("a.jpg").unwrap(), None);
    assert_eq!(mdb(&col).last_media_usn().unwrap(), SERVER_USN);
    assert_eq!(scan(&mut col), changes(0, 0, 0));
}

#[test]
fn a_trashed_file_never_replaces_a_different_file_already_in_the_trash() {
    let dir = Scratch::new("trash-keep-both");
    let mut col = open(&dir);
    synced(&mut col, "a.jpg", b"old");
    fs::create_dir_all(trash(&col)).unwrap();
    fs::write(trash(&col).join("a.jpg"), b"older").unwrap();
    let server = ScriptedMediaServer::new(vec![change("a.jpg", None)], vec![]);

    sync(&mut col, &server).unwrap();
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"older");
    let kept = format!("a-{}.jpg", crate::media::sha1_hex(b"old"));
    assert_eq!(fs::read(trash(&col).join(kept)).unwrap(), b"old");
    assert!(!folder(&col).join("a.jpg").exists());
}

/// The move to the trash comes before any record of the deletion: when it fails, the file,
/// its tracking entry and the client usn stay as they were, and the next sync repeats it.
#[test]
fn a_failed_move_to_the_trash_keeps_the_file_and_the_sync_state() {
    let dir = Scratch::new("trash-fails");
    let mut col = open(&dir);
    synced(&mut col, "a.jpg", b"old");
    let entry = mdb(&col).entry("a.jpg").unwrap();
    // A regular file where the trash folder goes: the trash cannot be created.
    fs::write(trash(&col), b"blocker").unwrap();
    let server = ScriptedMediaServer::new(vec![change("a.jpg", None)], vec![]);

    let err = sync(&mut col, &server).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io, "{err:?}");
    assert_eq!(fs::read(folder(&col).join("a.jpg")).unwrap(), b"old");
    assert_eq!(mdb(&col).entry("a.jpg").unwrap(), entry);
    assert_eq!(mdb(&col).last_media_usn().unwrap(), CLIENT_USN);

    fs::remove_file(trash(&col)).unwrap();
    sync(&mut col, &server).unwrap();
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"old");
    assert_eq!(mdb(&col).entry("a.jpg").unwrap(), None);
    assert_eq!(mdb(&col).last_media_usn().unwrap(), SERVER_USN);
}

/// Site 3: `name-<sha1>.ext` adds 41 bytes, so a long name's conflict name is over the
/// 120-byte limit. The local edit is kept under Anki's cut-to-fit hashed name instead.
#[test]
fn a_conflicted_long_name_is_kept_not_overwritten() {
    let dir = Scratch::new("conflict-long");
    let mut col = open(&dir);
    let name = format!("{}.jpg", "x".repeat(96));
    assert_eq!(name.len(), 100);
    edited(&mut col, &name, b"mine");
    let server = ScriptedMediaServer::new(
        vec![change(&name, Some(b"theirs"))],
        vec![(name.clone(), Some(b"theirs".to_vec()))],
    );

    sync(&mut col, &server).unwrap();
    assert_eq!(fs::read(folder(&col).join(&name)).unwrap(), b"theirs");
    let kept = crate::media::add_hash_suffix_to_file_stem(&name, &crate::media::sha1_hex(b"mine"));
    assert!(kept.len() <= 120, "{kept}");
    assert_eq!(fs::read(folder(&col).join(&kept)).unwrap(), b"mine");
    assert!(
        server
            .uploads()
            .concat()
            .contains(&(kept, Some(crate::media::sha1_hex(b"mine")))),
        "the kept copy is uploaded: {:?}",
        server.uploads()
    );
}

/// Site 4: the conflict name is already taken by a different file. Neither file is replaced:
/// the local edit goes to the trash.
#[test]
fn a_conflict_rename_never_replaces_a_different_file() {
    let dir = Scratch::new("conflict-taken");
    let mut col = open(&dir);
    let taken = format!("a-{}.jpg", crate::media::sha1_hex(b"mine"));
    write(&col, &taken, b"other", 1000);
    edited(&mut col, "a.jpg", b"mine");
    let server = ScriptedMediaServer::new(
        vec![change("a.jpg", Some(b"theirs"))],
        vec![("a.jpg".into(), Some(b"theirs".to_vec()))],
    );

    sync(&mut col, &server).unwrap();
    assert_eq!(fs::read(folder(&col).join(&taken)).unwrap(), b"other");
    assert_eq!(fs::read(folder(&col).join("a.jpg")).unwrap(), b"theirs");
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"mine");
}

// MEDIA-SYNC-TRASH-r1 (review fixes).

/// Red before r1: a folder (or any name that cannot be read) at the conflict name made the
/// SHA-1 check fail, so every media sync stopped there. Unreadable counts as taken: the local
/// edit goes to the trash and the sync goes on.
#[test]
fn an_unreadable_conflict_name_sends_the_local_edit_to_the_trash() {
    let dir = Scratch::new("conflict-unreadable");
    let mut col = open(&dir);
    edited(&mut col, "a.jpg", b"mine");
    let taken = folder(&col).join(format!("a-{}.jpg", crate::media::sha1_hex(b"mine")));
    fs::create_dir(&taken).unwrap();
    let server = ScriptedMediaServer::new(
        vec![change("a.jpg", Some(b"theirs"))],
        vec![("a.jpg".into(), Some(b"theirs".to_vec()))],
    );

    sync(&mut col, &server).unwrap();
    assert!(taken.is_dir());
    assert_eq!(fs::read(folder(&col).join("a.jpg")).unwrap(), b"theirs");
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"mine");
    assert_eq!(mdb(&col).last_media_usn().unwrap(), SERVER_USN);
}

/// Guard (green before r1): the conflict name already holds the same bytes, so the rename
/// goes ahead (nothing different is replaced) and the copy is tracked and uploaded.
#[test]
fn a_conflict_name_holding_the_same_bytes_is_used() {
    let dir = Scratch::new("conflict-same");
    let mut col = open(&dir);
    let kept = format!("a-{}.jpg", crate::media::sha1_hex(b"mine"));
    write(&col, &kept, b"mine", 1000);
    edited(&mut col, "a.jpg", b"mine");
    let server = ScriptedMediaServer::new(
        vec![change("a.jpg", Some(b"theirs"))],
        vec![("a.jpg".into(), Some(b"theirs".to_vec()))],
    );

    sync(&mut col, &server).unwrap();
    assert_eq!(fs::read(folder(&col).join("a.jpg")).unwrap(), b"theirs");
    assert_eq!(fs::read(folder(&col).join(&kept)).unwrap(), b"mine");
    assert!(!trash(&col).join("a.jpg").exists());
    assert!(
        server
            .uploads()
            .concat()
            .contains(&(kept, Some(crate::media::sha1_hex(b"mine")))),
        "the kept copy is uploaded: {:?}",
        server.uploads()
    );
}

/// Guard (green before r1): this OS reads both conflict names as devices (faked: every name
/// with a `-`), so neither is used and the local edit goes to the trash.
#[test]
fn conflict_names_the_os_reads_as_devices_send_the_local_edit_to_the_trash() {
    let dir = Scratch::new("conflict-device");
    let mut col = open(&dir);
    edited(&mut col, "a.jpg", b"mine");
    let server = ScriptedMediaServer::new(
        vec![change("a.jpg", Some(b"theirs"))],
        vec![("a.jpg".into(), Some(b"theirs".to_vec()))],
    );
    let _probe = crate::media::fake_device_probe::install(|path| {
        path.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.contains('-'))
    });

    sync(&mut col, &server).unwrap();
    assert_eq!(fs::read(folder(&col).join("a.jpg")).unwrap(), b"theirs");
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"mine");
    assert_eq!(fs::read_dir(folder(&col)).unwrap().count(), 1);
}

/// Guard (green before r1): two deletions, the second cannot reach the trash (a folder sits at
/// its trash name). The first is recorded, the second is not and the usn stays; once the folder
/// is gone the next sync finishes cleanly.
#[test]
fn a_later_failed_trash_keeps_earlier_deletions_and_retries_cleanly() {
    let dir = Scratch::new("trash-second-fails");
    let mut col = open(&dir);
    synced(&mut col, "a.jpg", b"aaa");
    synced(&mut col, "b.jpg", b"bbb");
    let b_entry = mdb(&col).entry("b.jpg").unwrap();
    fs::create_dir_all(trash(&col).join("b.jpg")).unwrap();
    let server =
        ScriptedMediaServer::new(vec![change("a.jpg", None), change("b.jpg", None)], vec![]);

    let err = sync(&mut col, &server).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io, "{err:?}");
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"aaa");
    assert_eq!(mdb(&col).entry("a.jpg").unwrap(), None);
    assert_eq!(fs::read(folder(&col).join("b.jpg")).unwrap(), b"bbb");
    assert_eq!(mdb(&col).entry("b.jpg").unwrap(), b_entry);
    assert_eq!(mdb(&col).last_media_usn().unwrap(), CLIENT_USN);

    fs::remove_dir(trash(&col).join("b.jpg")).unwrap();
    sync(&mut col, &server).unwrap();
    assert_eq!(fs::read(trash(&col).join("a.jpg")).unwrap(), b"aaa");
    assert_eq!(fs::read(trash(&col).join("b.jpg")).unwrap(), b"bbb");
    assert_eq!(mdb(&col).entry("b.jpg").unwrap(), None);
    assert_eq!(mdb(&col).last_media_usn().unwrap(), SERVER_USN);
    assert_eq!(scan(&mut col), changes(0, 0, 0));
    assert_eq!(server.uploads(), Vec::<Upload>::new());
}

/// PROGRESS-LABELS-2: the folder scan reports under `MEDIA_SCAN_LABEL`, a label the sync UI
/// resolves (`app/src/features/sync/strings.ts` PHASES).
#[test]
fn scan_reports_the_media_scan_label() {
    let dir = Scratch::new("scan-label");
    let mut col = open(&dir);
    for i in 0..150 {
        write(&col, &format!("f{i}.txt"), b"x", 1000);
    }
    let labels = Arc::new(Mutex::new(Vec::<String>::new()));
    let sink = Arc::clone(&labels);
    let job = JobContext::new(CancellationToken::new(), move |p| {
        sink.lock().unwrap().push(p.label.clone());
    });
    col.register_media_changes(&job).unwrap();
    let labels = labels.lock().unwrap();
    assert!(!labels.is_empty());
    assert!(
        labels.iter().all(|l| l == super::MEDIA_SCAN_LABEL),
        "{labels:?}"
    );
    assert_eq!(super::MEDIA_SCAN_LABEL, "media-scan");
}
