//! Media sync (SYNC_PROTOCOL §5): per-user media tables over shared, content-addressed blobs.
//!
//! Each user has `users/<id>/media.db`: `media(fname PK, sha1 | NULL when deleted, size, usn)`
//! and `meta(usn)`. Blobs live in a [`MediaStore`] keyed by SHA-1 and shared between users; a
//! user only ever reaches a blob through their own table, so dedup can't leak files between
//! accounts. Uploads and downloads are zips with a JSON manifest; real filenames never become
//! zip paths.

mod s3;
pub mod store;

use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::body::Bytes;
use axum::extract::{FromRequest, Query, Request, State};
use axum::http::header::CONTENT_TYPE;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use jade_sync_types::codec::CONTENT_TYPE_ZIP;
use jade_sync_types::{
    ErrorKind, MAX_MEDIA_FILES_PER_ZIP, MAX_MEDIA_ZIP_BYTES, MEDIA_MANIFEST_NAME,
    MediaBeginResponse, MediaChange, MediaChangesQuery, MediaChangesResponse, MediaDownloadRequest,
    MediaManifest, MediaManifestEntry, MediaSanityRequest, MediaSanityResponse,
    MediaUploadResponse, is_safe_media_filename, is_valid_sha1_hex,
};
use rusqlite::{Connection, OptionalExtension, params};
use sha1::{Digest, Sha1};
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::accounts::COLLECTION_FILE;
use crate::admission::UPLOAD_BODY_DEADLINE;
use crate::app::{AppState, AuthUser};
use crate::wire::{ServerError, Wire, decode_body};
pub use s3::{S3Config, S3Store};
pub use store::{FsStore, MediaStore, StoreError};

/// Per-user media table file.
pub const MEDIA_DB_FILE: &str = "media.db";
/// Largest manifest accepted inside an upload zip.
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;

type Result<T> = std::result::Result<T, ServerError>;

impl From<StoreError> for ServerError {
    fn from(err: StoreError) -> Self {
        ServerError::internal(err)
    }
}

impl From<rusqlite::Error> for ServerError {
    fn from(err: rusqlite::Error) -> Self {
        ServerError::internal(err)
    }
}

/// Shared media state: the blob store and per-user locks (one media operation at a time).
#[derive(Debug)]
pub struct Media {
    pub store: Arc<dyn MediaStore>,
    locks: Mutex<HashMap<i64, Arc<Mutex<()>>>>,
}

impl Media {
    pub fn new(store: Arc<dyn MediaStore>) -> Self {
        Self {
            store,
            locks: Mutex::default(),
        }
    }

    fn lock(&self, user: i64) -> Arc<Mutex<()>> {
        match self.locks.lock() {
            Ok(mut map) => map.entry(user).or_default().clone(),
            Err(_) => Arc::default(),
        }
    }
}

fn open_db(user_dir: &Path) -> rusqlite::Result<Connection> {
    std::fs::create_dir_all(user_dir)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let conn = Connection::open(user_dir.join(MEDIA_DB_FILE))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS media (
           fname TEXT PRIMARY KEY NOT NULL,
           sha1  TEXT,
           size  INTEGER NOT NULL,
           usn   INTEGER NOT NULL
         ) WITHOUT ROWID;
         CREATE INDEX IF NOT EXISTS media_usn ON media(usn);
         CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id = 1), usn INTEGER NOT NULL);
         INSERT OR IGNORE INTO meta (id, usn) VALUES (1, 0);",
    )?;
    Ok(conn)
}

fn media_usn(conn: &Connection) -> rusqlite::Result<i32> {
    conn.query_row("SELECT usn FROM meta WHERE id = 1", [], |r| r.get(0))
}

fn live_stats(conn: &Connection) -> rusqlite::Result<(u64, u64)> {
    conn.query_row(
        "SELECT count(*), coalesce(sum(size), 0) FROM media WHERE sha1 IS NOT NULL",
        [],
        |r| {
            let n: i64 = r.get(0)?;
            let bytes: i64 = r.get(1)?;
            Ok((
                u64::try_from(n).unwrap_or(0),
                u64::try_from(bytes).unwrap_or(0),
            ))
        },
    )
}

fn lookup(conn: &Connection, fname: &str) -> rusqlite::Result<Option<(Option<String>, u64)>> {
    conn.query_row(
        "SELECT sha1, size FROM media WHERE fname = ?1",
        [fname],
        |r| {
            let size: i64 = r.get(1)?;
            Ok((r.get(0)?, u64::try_from(size).unwrap_or(0)))
        },
    )
    .optional()
}

/// `(files, bytes)` of a user's live media, for account info. Zero if they never synced media.
pub fn usage(user_dir: &Path) -> (u64, u64) {
    if !user_dir.join(MEDIA_DB_FILE).exists() {
        return (0, 0);
    }
    open_db(user_dir)
        .and_then(|c| live_stats(&c))
        .unwrap_or((0, 0))
}

/// Drops every blob reference of a user (account deletion). Their files are deleted by the
/// caller; blobs no other user references are deleted here.
pub fn release_user(media: &Media, user: i64, user_dir: &Path) -> Result<()> {
    if !user_dir.join(MEDIA_DB_FILE).exists() {
        return Ok(());
    }
    let lock = media.lock(user);
    let _guard = lock
        .lock()
        .map_err(|_| ServerError::internal("media lock"))?;
    let conn = open_db(user_dir)?;
    let mut stmt = conn.prepare("SELECT sha1 FROM media WHERE sha1 IS NOT NULL")?;
    let hashes = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for sha1 in hashes {
        media.store.release(&sha1)?;
    }
    Ok(())
}

/// Runs `f` on a blocking thread with the user's media lock and table.
async fn with_user_db<T: Send + 'static>(
    state: &Arc<AppState>,
    user: i64,
    f: impl FnOnce(&mut Connection, &Media) -> Result<T> + Send + 'static,
) -> Result<T> {
    let state = state.clone();
    tokio::task::spawn_blocking(move || {
        let lock = state.media.lock(user);
        let _guard = lock
            .lock()
            .map_err(|_| ServerError::internal("media lock"))?;
        let mut conn = open_db(&state.user_dir(user))?;
        f(&mut conn, &state.media)
    })
    .await?
}

/// `POST /v1/media/begin`.
pub async fn begin(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
) -> Result<Wire<MediaBeginResponse>> {
    let media_usn = with_user_db(&state, user, |c, _| Ok(media_usn(c)?)).await?;
    Ok(Wire(MediaBeginResponse { media_usn }))
}

/// `GET /v1/media/changes?since=`.
pub async fn changes(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Query(q): Query<MediaChangesQuery>,
) -> Result<Wire<MediaChangesResponse>> {
    let changes = with_user_db(&state, user, move |c, _| {
        let mut stmt =
            c.prepare("SELECT fname, sha1, usn FROM media WHERE usn > ?1 ORDER BY usn, fname")?;
        let rows = stmt
            .query_map([q.since], |r| {
                Ok(MediaChange {
                    fname: r.get(0)?,
                    sha1: r.get(1)?,
                    usn: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
    .await?;
    Ok(Wire(MediaChangesResponse { changes }))
}

fn zip_error(_: impl std::fmt::Display) -> ServerError {
    ServerError::internal("could not build the media zip")
}

/// `POST /v1/media/download { fnames }`: a zip of the user's own files. Names the user doesn't
/// have (or has deleted) come back as deletions. Files past the byte limit are left out; the
/// client asks again for what it didn't get.
pub async fn download(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response> {
    let req: MediaDownloadRequest = decode_body(&headers, &body, state.config.max_auth_body_bytes)?;
    if req.fnames.len() > MAX_MEDIA_FILES_PER_ZIP {
        return Err(ServerError::invalid("too many files in one request"));
    }
    let zip = with_user_db(&state, user, move |c, media| {
        let mut manifest = MediaManifest::default();
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        let mut total = 0u64;
        for fname in req.fnames {
            let sha1 = lookup(c, &fname)?.and_then(|(sha1, _)| sha1);
            let data = match &sha1 {
                Some(h) => media.store.get(h)?,
                None => None,
            };
            match (sha1, data) {
                (Some(h), Some(data)) => {
                    total += data.len() as u64;
                    if total > MAX_MEDIA_ZIP_BYTES && !manifest.entries.is_empty() {
                        break;
                    }
                    let name = MediaManifest::zip_entry_name(manifest.entries.len());
                    writer
                        .start_file(name, SimpleFileOptions::default())
                        .map_err(zip_error)?;
                    writer.write_all(&data).map_err(zip_error)?;
                    manifest.entries.push(MediaManifestEntry {
                        fname,
                        sha1: Some(h),
                    });
                }
                (Some(h), None) => {
                    tracing::error!(sha1 = %h, "media blob missing from the store");
                    return Err(ServerError::internal("media blob missing"));
                }
                (None, _) => manifest
                    .entries
                    .push(MediaManifestEntry { fname, sha1: None }),
            }
        }
        writer
            .start_file(MEDIA_MANIFEST_NAME, SimpleFileOptions::default())
            .map_err(zip_error)?;
        writer
            .write_all(&serde_json::to_vec(&manifest).map_err(zip_error)?)
            .map_err(zip_error)?;
        Ok(writer.finish().map_err(zip_error)?.into_inner())
    })
    .await?;
    Ok(([(CONTENT_TYPE, CONTENT_TYPE_ZIP)], zip).into_response())
}

/// A file read and verified from an upload zip.
struct Incoming {
    fname: String,
    content: Option<(String, Vec<u8>)>,
}

fn bad_zip() -> ServerError {
    ServerError::invalid("invalid media zip")
}

/// Parses and verifies an upload zip: manifest limits, safe names, no duplicates, hashes match,
/// total size within [`MAX_MEDIA_ZIP_BYTES`].
fn read_upload(body: &[u8]) -> Result<Vec<Incoming>> {
    let mut zip = ZipArchive::new(Cursor::new(body)).map_err(|_| bad_zip())?;
    let manifest: MediaManifest = {
        let entry = zip.by_name(MEDIA_MANIFEST_NAME).map_err(|_| bad_zip())?;
        let mut raw = Vec::new();
        entry
            .take(MAX_MANIFEST_BYTES + 1)
            .read_to_end(&mut raw)
            .map_err(|_| bad_zip())?;
        if raw.len() as u64 > MAX_MANIFEST_BYTES {
            return Err(bad_zip());
        }
        serde_json::from_slice(&raw).map_err(|_| bad_zip())?
    };
    if manifest.entries.len() > MAX_MEDIA_FILES_PER_ZIP {
        return Err(ServerError::invalid("too many files in one upload"));
    }
    let mut seen = HashSet::new();
    let mut budget = MAX_MEDIA_ZIP_BYTES;
    let mut out = Vec::with_capacity(manifest.entries.len());
    for (index, entry) in manifest.entries.into_iter().enumerate() {
        if !is_safe_media_filename(&entry.fname) || !seen.insert(entry.fname.clone()) {
            return Err(ServerError::invalid("invalid or duplicate media filename"));
        }
        let content = match entry.sha1 {
            None => None,
            Some(expected) => {
                if !is_valid_sha1_hex(&expected) {
                    return Err(bad_zip());
                }
                let file = zip
                    .by_name(&MediaManifest::zip_entry_name(index))
                    .map_err(|_| bad_zip())?;
                let mut data = Vec::new();
                file.take(budget + 1)
                    .read_to_end(&mut data)
                    .map_err(|_| bad_zip())?;
                if data.len() as u64 > budget {
                    return Err(ServerError::new(ErrorKind::Quota, "media batch too large")
                        .with_status(StatusCode::PAYLOAD_TOO_LARGE));
                }
                budget -= data.len() as u64;
                if hex_sha1(&data) != expected {
                    return Err(ServerError::invalid("media checksum mismatch"));
                }
                Some((expected, data))
            }
        };
        out.push(Incoming {
            fname: entry.fname,
            content,
        });
    }
    Ok(out)
}

fn hex_sha1(data: &[u8]) -> String {
    Sha1::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `POST /v1/media/upload` (zip with manifest): applies additions, changes and deletions with
/// one new media usn.
///
/// The upload is admitted before its body is read ([`crate::admission`]): hyper sends
/// `100 Continue` only once the body is polled, so a device that waits for its user's slot, or
/// is refused busy, gets no `100 Continue`. Its client stops waiting for one after 1 s and
/// sends the body anyway (SYNC_PROTOCOL §2); the server does not read it before admission, so
/// it backs up in the connection, and a refusal reaches the client through the lingering close.
/// An admitted body must arrive within [`UPLOAD_BODY_DEADLINE`] (`408`), so a stalled client
/// can't keep the slots. The slots stay taken until the write ends, also when the client goes
/// away during it (the write then finishes on its blocking thread).
pub async fn upload(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    request: Request,
) -> Result<Response> {
    let permit = state.uploads.admit(user).await?;
    let body = match tokio::time::timeout(
        UPLOAD_BODY_DEADLINE,
        Bytes::from_request(request, &state),
    )
    .await
    {
        Ok(Ok(body)) => body,
        // Over the route's body cap, or the connection failed: axum's own answer.
        Ok(Err(rejection)) => return Ok(rejection.into_response()),
        Err(_) => {
            return Err(ServerError::invalid("media upload body took too long")
                .with_status(StatusCode::REQUEST_TIMEOUT));
        }
    };
    let incoming = read_upload(&body)?;
    let quota = state.config.quota_bytes;
    let collection_bytes =
        std::fs::metadata(state.user_dir(user).join(COLLECTION_FILE)).map_or(0, |m| m.len());
    let response = with_user_db(&state, user, move |conn, media| {
        // The permit lives on the blocking thread: a dropped handler (the client went away)
        // must not free the slots while this write still holds the batch in memory.
        let _permit = permit;
        // Quota: the account's total after this batch.
        if let Some(quota) = quota {
            let (_, mut bytes) = live_stats(conn)?;
            for item in &incoming {
                if let Some((_, old)) = lookup(conn, &item.fname)? {
                    bytes = bytes.saturating_sub(old);
                }
                if let Some((_, data)) = &item.content {
                    bytes += data.len() as u64;
                }
            }
            if collection_bytes + bytes > quota {
                return Err(ServerError::new(ErrorKind::Quota, "media quota exceeded")
                    .with_status(StatusCode::PAYLOAD_TOO_LARGE));
            }
        }
        let tx = conn.transaction()?;
        let usn = media_usn(&tx)? + 1;
        let mut released = Vec::new();
        for item in &incoming {
            if let Some((Some(old), _)) = lookup(&tx, &item.fname)? {
                released.push(old);
            }
            let (sha1, size) = match &item.content {
                Some((sha1, data)) => {
                    // Blob and reference first: a crash later can only leak, never lose data.
                    media.store.put(sha1, data)?;
                    media.store.retain(sha1)?;
                    (Some(sha1.clone()), data.len() as u64)
                }
                None => (None, 0),
            };
            tx.execute(
                "INSERT OR REPLACE INTO media (fname, sha1, size, usn) VALUES (?1, ?2, ?3, ?4)",
                params![
                    item.fname,
                    sha1,
                    i64::try_from(size).unwrap_or(i64::MAX),
                    usn
                ],
            )?;
        }
        tx.execute("UPDATE meta SET usn = ?1 WHERE id = 1", [usn])?;
        tx.commit()?;
        for sha1 in released {
            media.store.release(&sha1)?;
        }
        Ok(MediaUploadResponse {
            processed: u32::try_from(incoming.len()).unwrap_or(u32::MAX),
            media_usn: usn,
        })
    })
    .await?;
    Ok(Wire(response).into_response())
}

/// `POST /v1/media/sanity { file_count }`.
pub async fn sanity(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<MediaSanityResponse>> {
    let req: MediaSanityRequest = decode_body(&headers, &body, state.config.max_auth_body_bytes)?;
    let (count, _) = with_user_db(&state, user, |c, _| Ok(live_stats(c)?)).await?;
    Ok(Wire(if count == req.file_count {
        MediaSanityResponse::Ok
    } else {
        MediaSanityResponse::Mismatch {
            server_file_count: count,
        }
    }))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use axum::body::Body;

    use super::*;
    use crate::config::Config;

    /// Polls `cond` until it holds, sleeping 1 ms between checks so the blocking write and
    /// the runtime both get to run.
    async fn until(cond: impl Fn() -> bool) {
        while !cond() {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    }

    /// An upload zip that only marks `fname` deleted: valid, and no blobs to write.
    fn deletion_zip(fname: &str) -> Vec<u8> {
        let manifest = MediaManifest {
            entries: vec![MediaManifestEntry {
                fname: fname.to_owned(),
                sha1: None,
            }],
        };
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        writer
            .start_file(MEDIA_MANIFEST_NAME, SimpleFileOptions::default())
            .unwrap();
        writer
            .write_all(&serde_json::to_vec(&manifest).unwrap())
            .unwrap();
        writer.finish().unwrap().into_inner()
    }

    /// SYNC-EXPECT-FOLLOW-2b1 r1: a client that disconnects after its body was read drops the
    /// handler, but the write it started keeps running on a blocking thread with the batch in
    /// memory. Its slots stay taken until that write ends, so orphaned writes can never exceed
    /// `MAX_CONCURRENT_MEDIA_UPLOADS`.
    #[tokio::test]
    // The test holds the media lock across awaits on purpose: it is the write gate.
    #[allow(clippy::await_holding_lock)]
    async fn a_dropped_upload_keeps_its_slots_until_its_write_ends() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/test-scratch")
            .join(format!("media-orphan-write-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let state = AppState::with_system_clock(Config::for_tests(dir)).unwrap();
        let user = 1;
        // Hang guard only: the waits below end on events, not on a time bound, so a slow disk
        // (fsync under load) just makes them longer. Hitting this means a deadlock or a lost
        // permit (FLAKE-MEDIA-DROPPED-UPLOAD).
        let body = async {
            // The write gate: the test holds the user's media lock, so the write blocks on it.
            let lock = state.media.lock(user);
            let gate = lock.lock().unwrap();
            let handler = tokio::spawn(upload(
                State(state.clone()),
                AuthUser(user),
                Request::new(Body::from(deletion_zip("a.jpg"))),
            ));
            // The table and the test hold the lock's handle; the blocking write takes the third.
            until(|| Arc::strong_count(&lock) == 3).await;
            handler.abort();
            assert!(handler.await.unwrap_err().is_cancelled());
            assert_eq!(
                state.uploads.active(),
                1,
                "the orphaned write must keep its server slot"
            );
            drop(gate);
            // Returns once the orphaned write has dropped its permit, however long its fsyncs take.
            state.uploads.idle().await;
            let usn = with_user_db(&state, user, |c, _| Ok(media_usn(c)?))
                .await
                .unwrap();
            assert_eq!(usn, 1, "the orphaned write still lands");
        };
        tokio::time::timeout(Duration::from_secs(120), body)
            .await
            .expect("hang guard: the test stalled for 120 s (deadlock or lost permit)");
    }
}
