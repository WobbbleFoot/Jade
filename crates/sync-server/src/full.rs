//! Full sync (SYNC_PROTOCOL §4.3): one side's collection replaces the other's.
//!
//! **Upload:** the body (a zstd-compressed SQLite file) is decompressed frame by frame into
//! `users/<id>/collection.upload.tmp`, capped at `MAX_COLLECTION_BYTES` and the account quota. It
//! is then checked:
//! - it is SQLite with a `col` table;
//! - `PRAGMA integrity_check` is `ok`;
//! - `athena-core` opens it (schema/version check).
//!
//! It is then prepared:
//! - rows still pending (`usn = -1`) are stamped with `U = max(col.usn, 1)`;
//! - `col.usn` becomes `U + 1`;
//! - `scm` is bumped, so every other device gets `schema_changed` and full-syncs too.
//!
//! Finally it atomically replaces `collection.db`, keeping the old file as `collection.prev.db`,
//! and clears the sanity-failed marker. Any running session is aborted (rolled back) first.
//!
//! **Download:** the collection is checkpointed (opened and closed through `athena-core`) and
//! sent zstd-compressed. The compressed copy is built in memory.

use std::fs::{self, File};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use athena_core::collection::CollectionBuilder;
use athena_core::{AppError, Op};
use athena_sync_types::codec::{CONTENT_TYPE_ZSTD, ZSTD_LEVEL};
use athena_sync_types::{ErrorKind, FullUploadResponse};
use axum::body::Body;
use axum::extract::State;
use axum::http::StatusCode;
use axum::http::header::CONTENT_TYPE;
use axum::response::{IntoResponse, Response};
use http_body_util::BodyExt;

use crate::accounts::COLLECTION_FILE;
use crate::app::{AppState, AuthUser};
use crate::sync::SANITY_FAILED_MARKER;
use crate::wire::{ServerError, Wire};

/// Kept beside `collection.db` after an upload replaced it.
pub const PREVIOUS_FILE: &str = "collection.prev.db";
/// Where an upload is assembled before it is checked and swapped in.
pub const UPLOAD_TMP_FILE: &str = "collection.upload.tmp";

type Result<T> = std::result::Result<T, ServerError>;

/// A writer that fails once more than `limit` bytes went through it.
struct Capped<W> {
    inner: W,
    written: u64,
    limit: u64,
}

impl<W: Write> Write for Capped<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.written += buf.len() as u64;
        if self.written > self.limit {
            return Err(io::Error::new(
                io::ErrorKind::FileTooLarge,
                "collection too large",
            ));
        }
        self.inner.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

fn too_large() -> ServerError {
    ServerError::new(ErrorKind::Quota, "collection is larger than allowed")
        .with_status(StatusCode::PAYLOAD_TOO_LARGE)
}

fn remove_if_exists(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// SQLite sidecar files of `path` (`-wal`, `-shm`).
fn sidecars(path: &Path) -> [PathBuf; 2] {
    let with = |suffix: &str| {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        PathBuf::from(name)
    };
    [with("-wal"), with("-shm")]
}

/// Checks and prepares an uploaded file in place. Returns the response values.
fn verify_and_prepare(path: &Path) -> std::result::Result<FullUploadResponse, ServerError> {
    let invalid = |msg: &str| ServerError::invalid(msg);
    {
        let conn =
            // Read-write: a WAL-mode file needs its -shm, which only a writer may create. It is our temp copy.
            rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
                .map_err(|_| invalid("not a SQLite database"))?;
        let has_col: bool = conn
            .query_row(
                "SELECT count(*) > 0 FROM sqlite_master WHERE type = 'table' AND name = 'col'",
                [],
                |r| r.get(0),
            )
            .map_err(|_| invalid("not a SQLite database"))?;
        if !has_col {
            return Err(invalid("not a collection"));
        }
    }
    let mut col = CollectionBuilder::new(path)
        .build()
        .map_err(|_| invalid("collection schema not supported"))?;
    // Through core's connection: the indexes use its `unicase` collation.
    if !col.sync_integrity_ok().unwrap_or(false) {
        return Err(invalid("integrity check failed"));
    }
    let prepare = |col: &mut athena_core::Collection| -> std::result::Result<_, AppError> {
        let usn = col.sync_meta()?.usn.max(1);
        col.sync_stamp_pending(usn)?;
        col.transact(Op::SkipUndo, |col| col.set_schema_modified())?;
        let modified = col.sync_finish_server(usn + 1)?;
        let scm = col.sync_meta()?.schema_modified;
        Ok(FullUploadResponse {
            server_usn: usn,
            scm,
            modified,
        })
    };
    let response = prepare(&mut col).map_err(ServerError::internal)?;
    col.close(false).map_err(ServerError::internal)?;
    Ok(response)
}

/// `POST /v1/sync/upload`.
pub async fn upload(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    body: Body,
) -> Result<Wire<FullUploadResponse>> {
    let _files = state.sessions.exclusive(user).await;
    let dir = state.user_dir(user);
    fs::create_dir_all(&dir).map_err(ServerError::internal)?;
    let tmp = dir.join(UPLOAD_TMP_FILE);
    let limit = match state.config.quota_bytes {
        Some(quota) => quota.min(state.config.max_collection_bytes),
        None => state.config.max_collection_bytes,
    };

    let file = File::create(&tmp).map_err(ServerError::internal)?;
    let mut decoder = zstd::stream::write::Decoder::new(Capped {
        inner: BufWriter::new(file),
        written: 0,
        limit,
    })
    .map_err(ServerError::internal)?;
    let mut body = body;
    let streamed: Result<()> = async {
        while let Some(frame) = body.frame().await {
            let frame = frame.map_err(|_| ServerError::invalid("upload interrupted"))?;
            if let Ok(data) = frame.into_data() {
                decoder.write_all(&data).map_err(|e| match e.kind() {
                    io::ErrorKind::FileTooLarge => too_large(),
                    _ => ServerError::invalid("invalid zstd body"),
                })?;
            }
        }
        decoder.flush().map_err(|e| match e.kind() {
            io::ErrorKind::FileTooLarge => too_large(),
            _ => ServerError::invalid("invalid zstd body"),
        })?;
        Ok(())
    }
    .await;
    let finished = streamed.and_then(|()| {
        let mut capped = decoder.into_inner();
        capped.flush().map_err(ServerError::internal)?;
        Ok(())
    });
    if let Err(err) = finished {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }

    let target = dir.join(COLLECTION_FILE);
    let previous = dir.join(PREVIOUS_FILE);
    let marker = dir.join(SANITY_FAILED_MARKER);
    let tmp_for_task = tmp.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<FullUploadResponse> {
        let response = verify_and_prepare(&tmp_for_task)?;
        for side in sidecars(&tmp_for_task) {
            remove_if_exists(&side).map_err(ServerError::internal)?;
        }
        // The live file was closed by every session (we hold the file lock).
        for side in sidecars(&target) {
            remove_if_exists(&side).map_err(ServerError::internal)?;
        }
        if target.exists() {
            fs::rename(&target, &previous).map_err(ServerError::internal)?;
        }
        fs::rename(&tmp_for_task, &target).map_err(ServerError::internal)?;
        remove_if_exists(&marker).map_err(ServerError::internal)?;
        Ok(response)
    })
    .await?;
    match result {
        Ok(response) => {
            tracing::info!(user_id = user, "full upload replaced the collection");
            Ok(Wire(response))
        }
        Err(err) => {
            let _ = fs::remove_file(&tmp);
            for side in sidecars(&tmp) {
                let _ = remove_if_exists(&side);
            }
            Err(err)
        }
    }
}

/// `GET /v1/sync/download`.
pub async fn download(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
) -> Result<Response> {
    let _files = state.sessions.exclusive(user).await;
    let path = state.user_dir(user).join(COLLECTION_FILE);
    if !path.exists() {
        return Err(ServerError::invalid("no collection on the server yet")
            .with_status(StatusCode::NOT_FOUND));
    }
    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>> {
        // Opening and closing through core runs a full WAL checkpoint, so the file is complete.
        let col = CollectionBuilder::new(&path)
            .build()
            .map_err(ServerError::internal)?;
        col.close(false).map_err(ServerError::internal)?;
        let file = File::open(&path).map_err(ServerError::internal)?;
        zstd::stream::encode_all(file, ZSTD_LEVEL).map_err(ServerError::internal)
    })
    .await??;
    Ok(([(CONTENT_TYPE, CONTENT_TYPE_ZSTD)], bytes).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capped_writer_stops_at_the_limit() {
        let mut w = Capped {
            inner: Vec::new(),
            written: 0,
            limit: 4,
        };
        assert!(w.write_all(b"1234").is_ok());
        assert_eq!(
            w.write_all(b"5").unwrap_err().kind(),
            io::ErrorKind::FileTooLarge
        );
    }
}
