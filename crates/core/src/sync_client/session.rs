//! The client side of collection sync (SYNC_PROTOCOL §4): meta, the incremental session as one
//! local transaction, and one-way full syncs.
//!
//! Incremental sync runs every step from `start` to `finish` inside one
//! `col.transact(Op::SkipUndo, …)`: any failure (network, server error, cancellation, sanity
//! mismatch) rolls the local collection back and sends `abort` so the server discards its side
//! too. Only after `finish` succeeded are pending rows stamped with the session usn, in the same
//! transaction.

use std::path::{Path, PathBuf};

use jade_sync_types::codec::{CONTENT_TYPE_ZSTD, compress, decompress_bounded};
use jade_sync_types::conflict::Side;
use jade_sync_types::endpoints as ep;
use jade_sync_types::{
    AbortRequest, ChunkUpload, FinishRequest, FinishResponse, FullSyncReason as WireReason,
    FullUploadResponse, Graves, GravesRequest, MAX_CHUNK_ROWS, MAX_CLOCK_SKEW_SECS, MetaRequest,
    MetaResponse, SanityRequest, SanityResponse, SmallRequest, SmallResponse, StartRequest,
    StartResponse, SyncDecision,
};
use serde::de::IgnoredAny;

use super::client::{Client, error_reason};
use super::engine::{ApplyContext, Changed};
use super::reason;
use super::transport::SyncTransport;
use super::{FullSyncDirection, FullSyncReason, SyncAuth, SyncOutcome};
use crate::collection::Collection;
use crate::error::{AppError, AppErrorKind, Result};
use crate::import_export::package::tempfile::TempFile;
use crate::ops::Op;
use crate::progress::JobContext;
use crate::storage::SqliteStorage;

/// Largest collection accepted from a full download (decompressed).
const MAX_DOWNLOAD_BYTES: usize = 4 * 1024 * 1024 * 1024;

/// Progress labels (the UI maps them to i18n strings).
pub mod progress_labels {
    pub const META: &str = "sync-meta";
    pub const GRAVES: &str = "sync-graves";
    pub const SMALL: &str = "sync-small";
    pub const DOWNLOAD_CHUNK: &str = "sync-download-chunk";
    pub const UPLOAD_CHUNK: &str = "sync-upload-chunk";
    pub const SANITY: &str = "sync-sanity";
    pub const FINISH: &str = "sync-finish";
    pub const FULL_UPLOAD: &str = "sync-full-upload";
    pub const FULL_DOWNLOAD: &str = "sync-full-download";
}
use progress_labels as label;

pub(super) fn client_version() -> String {
    format!(
        "{}/{} ({})",
        crate::brand::APP_NAME.to_lowercase(),
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS
    )
}

fn map_reason(reason: WireReason) -> FullSyncReason {
    match reason {
        WireReason::SchemaChanged => FullSyncReason::SchemaChanged,
        WireReason::FirstSync => FullSyncReason::FirstSync,
        WireReason::SanityFailed => FullSyncReason::SanityFailed,
        WireReason::ServerReset => FullSyncReason::ServerReset,
    }
}

/// Marker for a sanity mismatch inside the session (turned into an outcome after rollback).
fn sanity_failed() -> AppError {
    let mut err = AppError::sync_conflict("sanity check failed; a full sync is required");
    err.details = Some(serde_json::json!({
        "reason": reason::CONFLICT_FULL_SYNC_REQUIRED,
        "fullSyncReason": WireReason::SanityFailed.as_str(),
    }));
    err
}

/// A session error that means "full sync required" (server-side reason, or a schema mismatch
/// found while applying server rows).
fn full_sync_reason_of(err: &AppError) -> Option<FullSyncReason> {
    if let Some(reason) = error_reason(err) {
        return Some(map_reason(reason));
    }
    (err.kind == AppErrorKind::SyncConflict && err.message.contains("full sync is required"))
        .then_some(FullSyncReason::SchemaChanged)
}

/// Largest integer JavaScript represents exactly (owner answer A-Q6).
const JS_SAFE: i64 = (1 << 53) - 1;

fn check_safe(what: &str, field: &str, value: i64) -> Result<()> {
    if (-JS_SAFE..=JS_SAFE).contains(&value) {
        Ok(())
    } else {
        Err(AppError::invalid_input(format!(
            "sync data contains a {what} with an out-of-range {field} ({value}); the limit is ±{JS_SAFE}"
        )))
    }
}

/// A-Q6: ids and mtimes from the other side (applied in `engine`, so the server enforces it too) must fit ±(2^53−1) (usns are i32, always in range).
pub(super) fn check_graves(graves: &Graves) -> Result<()> {
    for (what, ids) in [
        ("card grave", &graves.cards),
        ("note grave", &graves.notes),
        ("deck grave", &graves.decks),
    ] {
        for &id in ids {
            check_safe(what, "id", id)?;
        }
    }
    Ok(())
}

pub(super) fn check_small(small: &jade_sync_types::SmallChanges) -> Result<()> {
    for d in &small.decks {
        check_safe("deck", "id", d.id)?;
        check_safe("deck", "mtime", d.mtime)?;
    }
    for d in &small.deck_configs {
        check_safe("deck preset", "id", d.id)?;
        check_safe("deck preset", "mtime", d.mtime)?;
    }
    for n in &small.notetypes {
        check_safe("notetype", "id", n.id)?;
        check_safe("notetype", "mtime", n.mtime)?;
        for t in &n.templates {
            check_safe("card template", "mtime", t.mtime)?;
        }
    }
    for c in &small.config {
        check_safe("config entry", "mtime", c.mtime)?;
    }
    Ok(())
}

pub(super) fn check_chunk(chunk: &jade_sync_types::Chunk) -> Result<()> {
    for c in &chunk.cards {
        for (field, v) in [
            ("id", c.id),
            ("note id", c.note_id),
            ("deck id", c.deck_id),
            ("mtime", c.mtime),
        ] {
            check_safe("card", field, v)?;
        }
    }
    for n in &chunk.notes {
        for (field, v) in [
            ("id", n.id),
            ("notetype id", n.notetype_id),
            ("mtime", n.mtime),
        ] {
            check_safe("note", field, v)?;
        }
    }
    for r in &chunk.revlog {
        check_safe("review log entry", "id", r.id)?;
        check_safe("review log entry", "card id", r.card_id)?;
    }
    Ok(())
}

fn sidecars(path: &Path) -> [PathBuf; 2] {
    let with = |suffix: &str| {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        PathBuf::from(name)
    };
    [with("-wal"), with("-shm")]
}

fn remove_if_exists(path: &Path) -> Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

impl Collection {
    /// The server usn at the end of the last successful sync (`col.usn` on a client); 0 = never.
    pub fn last_sync_usn(&self) -> Result<i32> {
        Ok(self.sync_meta()?.usn)
    }

    /// Incremental sync through `transport` (SYNC_PROTOCOL §4.1–§4.2). Full syncs are run
    /// automatically only when one side is empty; otherwise the outcome asks the user.
    pub fn sync_collection_with(
        &mut self,
        transport: &dyn SyncTransport,
        auth: &SyncAuth,
        job: &JobContext,
    ) -> Result<SyncOutcome> {
        let client = Client::new(transport, Some(&auth.access_token));
        job.check_cancelled()?;
        job.report(label::META, 0, None);
        let local = self.sync_meta()?;
        let meta: MetaResponse = client.post(
            ep::SYNC_META,
            &MetaRequest {
                client_version: client_version(),
                scm: local.schema_modified,
                modified: local.modified,
                last_sync_usn: local.usn,
                empty: local.empty,
                pending_changes: self.sync_has_pending()?,
                want_counts: false,
            },
        )?;
        if (meta.server_time - self.now_secs().0).abs() > MAX_CLOCK_SKEW_SECS {
            return Err(reason::with_reason(
                AppError::sync_conflict(
                    "this device's clock differs from the server's; fix the clock and sync again",
                ),
                reason::CLOCK_SKEW,
            ));
        }
        match meta.decision {
            SyncDecision::NoChanges => Ok(SyncOutcome::NoChanges),
            SyncDecision::FullSyncRequired { reason } => {
                // Never auto-resolve when both sides have content (§6).
                if local.empty {
                    self.full_sync_with(transport, auth, FullSyncDirection::Download, job)?;
                    Ok(SyncOutcome::Success)
                } else if meta.empty {
                    self.full_sync_with(transport, auth, FullSyncDirection::Upload, job)?;
                    Ok(SyncOutcome::Success)
                } else {
                    Ok(SyncOutcome::FullSyncRequired(map_reason(reason)))
                }
            }
            SyncDecision::Incremental => self.sync_incremental(&client, local.usn, job),
        }
    }

    fn sync_incremental(
        &mut self,
        client: &Client<'_>,
        last_sync_usn: i32,
        job: &JobContext,
    ) -> Result<SyncOutcome> {
        let mut session: Option<String> = None;
        let result = self.transact(Op::SkipUndo, |col| {
            col.sync_session(client, last_sync_usn, &mut session, job)
        });
        match result {
            Ok(out) => {
                let fin = out.output;
                self.sync_set_client_state(fin.new_usn, fin.modified, None)?;
                Ok(SyncOutcome::Success)
            }
            Err(err) => {
                if let Some(session_id) = session {
                    // Best effort: the server also drops idle sessions after a timeout.
                    let _: Result<IgnoredAny> =
                        client.post(ep::SYNC_ABORT, &AbortRequest { session_id });
                }
                match full_sync_reason_of(&err) {
                    Some(reason) => Ok(SyncOutcome::FullSyncRequired(reason)),
                    None => Err(err),
                }
            }
        }
    }

    /// §4.2 steps 1–6 inside the caller's transaction. Returns the finish response with every
    /// pending row already stamped.
    fn sync_session(
        &mut self,
        client: &Client<'_>,
        last_sync_usn: i32,
        session: &mut Option<String>,
        job: &JobContext,
    ) -> Result<FinishResponse> {
        let ctx = ApplyContext {
            side: Side::Client,
            last_sync_usn,
            stamp: None,
        };
        let start: StartResponse = client.post(ep::SYNC_START, &StartRequest { last_sync_usn })?;
        let sid = start.session_id.clone();
        *session = Some(sid.clone());

        // 1–2. Deletions both ways.
        job.check_cancelled()?;
        job.report(label::GRAVES, 0, None);
        check_graves(&start.server_graves)?;
        self.sync_apply_graves(&start.server_graves, None)?;
        let graves = self.sync_graves(Changed::Pending)?;
        for piece in split_graves(&graves) {
            let _: IgnoredAny = client.post(
                ep::SYNC_GRAVES,
                &GravesRequest {
                    session_id: sid.clone(),
                    graves: piece,
                },
            )?;
        }

        // 3. Small objects.
        job.check_cancelled()?;
        job.report(label::SMALL, 0, None);
        let small = self.sync_small_changes(Changed::Pending)?;
        let theirs: SmallResponse = client.post(
            ep::SYNC_SMALL,
            &SmallRequest {
                session_id: sid.clone(),
                changes: small,
            },
        )?;
        check_small(&theirs.changes)?;
        self.sync_apply_small(&theirs.changes, &ctx)?;

        // 4. Large objects: ours are fixed before the server's are applied (those keep their
        // server usn, so they never look pending).
        let mine = self.sync_changed_ids(Changed::Pending)?;
        let mut seq: u32 = 0;
        loop {
            job.check_cancelled()?;
            job.report(label::DOWNLOAD_CHUNK, seq, None);
            let chunk: jade_sync_types::Chunk =
                client.get(&format!("{}?session_id={sid}&seq={seq}", ep::SYNC_CHUNK))?;
            check_chunk(&chunk)?;
            self.sync_apply_chunk(&chunk, &ctx)?;
            if chunk.done {
                break;
            }
            seq = seq.saturating_add(1);
        }
        let total = mine.chunk_count();
        for seq in 0..total {
            job.check_cancelled()?;
            job.report(label::UPLOAD_CHUNK, seq, Some(total));
            let chunk = self.sync_chunk(&mine, seq)?;
            let _: IgnoredAny = client.post(
                ep::SYNC_CHUNK,
                &ChunkUpload {
                    session_id: sid.clone(),
                    chunk,
                },
            )?;
        }

        // 5. Sanity.
        job.check_cancelled()?;
        job.report(label::SANITY, 0, None);
        let counts = self.sync_sanity_counts()?;
        let sanity: SanityResponse = client.post(
            ep::SYNC_SANITY,
            &SanityRequest {
                session_id: sid.clone(),
                counts,
            },
        )?;
        if sanity != SanityResponse::Ok {
            return Err(sanity_failed());
        }

        // 6. Finish; past this point the server has committed.
        job.check_cancelled()?;
        job.report(label::FINISH, 0, None);
        let fin: FinishResponse =
            client.post(ep::SYNC_FINISH, &FinishRequest { session_id: sid })?;
        *session = None;
        self.sync_stamp_pending(fin.new_usn)?;
        Ok(fin)
    }

    /// One-way full sync through `transport` (§4.3). A download backs up the local collection
    /// first and verifies the downloaded file before swapping it in.
    pub fn full_sync_with(
        &mut self,
        transport: &dyn SyncTransport,
        auth: &SyncAuth,
        direction: FullSyncDirection,
        job: &JobContext,
    ) -> Result<()> {
        let client = Client::new(transport, Some(&auth.access_token));
        job.check_cancelled()?;
        match direction {
            FullSyncDirection::Upload => self.full_upload(&client, job),
            FullSyncDirection::Download => self.full_download(&client, job),
        }
    }

    fn collection_file(&self) -> Result<PathBuf> {
        let path = self.paths().collection.clone();
        if path.as_os_str() == ":memory:" {
            return Err(AppError::invalid_input(
                "an in-memory collection can't be fully synced",
            ));
        }
        Ok(path)
    }

    fn full_upload(&mut self, client: &Client<'_>, job: &JobContext) -> Result<()> {
        let path = self.collection_file()?;
        job.report(label::FULL_UPLOAD, 0, None);
        // Copied through SQLite (WAL pages included) into a private file: reading the live file
        // with std::fs would drop SQLite's locks on it (STORAGE-FD-LOCKS). Anki closes first.
        let dir = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let (copy, file) = TempFile::create_in(dir, ".upload.db")?;
        drop(file);
        self.storage.copy_to(copy.path())?;
        let raw = std::fs::read(copy.path())?;
        drop(copy);
        let body = compress(&raw).map_err(|_| AppError::internal("could not compress"))?;
        job.check_cancelled()?;
        let response = client.raw("POST", ep::SYNC_UPLOAD, body, Some(CONTENT_TYPE_ZSTD), None)?;
        let up: FullUploadResponse = serde_json::from_slice(&response.body)
            .map_err(|_| AppError::io("unreadable response from the sync server"))?;
        // The server stamped pending rows with `server_usn`; mirror that here.
        self.sync_stamp_pending(up.server_usn)?;
        self.sync_set_client_state(up.server_usn, up.modified, Some(up.scm))?;
        job.report(label::FULL_UPLOAD, 1, Some(1));
        Ok(())
    }

    fn full_download(&mut self, client: &Client<'_>, job: &JobContext) -> Result<()> {
        let path = self.collection_file()?;
        job.report(label::FULL_DOWNLOAD, 0, None);
        let response = client.raw("GET", ep::SYNC_DOWNLOAD, Vec::new(), None, None)?;
        job.check_cancelled()?;
        let raw = decompress_bounded(&response.body, MAX_DOWNLOAD_BYTES)
            .map_err(|_| AppError::io("the downloaded collection is not valid zstd"))?;
        let mut tmp = path.as_os_str().to_owned();
        tmp.push(".download.tmp");
        let tmp = PathBuf::from(tmp);
        let cleanup = |tmp: &Path| {
            let _ = std::fs::remove_file(tmp);
            for side in sidecars(tmp) {
                let _ = std::fs::remove_file(side);
            }
        };
        cleanup(&tmp);
        std::fs::write(&tmp, raw)?;
        if let Err(err) = self.prepare_download(&tmp) {
            cleanup(&tmp);
            return Err(err);
        }
        job.check_cancelled()?;
        if let Err(err) = self.backup_before_download(&path) {
            cleanup(&tmp);
            return Err(err);
        }
        self.swap_collection_file(&tmp, &path)?;
        job.report(label::FULL_DOWNLOAD, 1, Some(1));
        Ok(())
    }

    /// Verifies a downloaded file (opens with core, integrity check) and records it as synced:
    /// the server's `col.usn` is its next usn, so `last_sync_usn` is one less.
    fn prepare_download(&self, tmp: &Path) -> Result<()> {
        let invalid = || AppError::io("the downloaded collection is damaged");
        let mut col = crate::collection::CollectionBuilder::new(tmp)
            .clock(self.clock.clone())
            .create(false)
            .build()
            .map_err(|_| invalid())?;
        if !col.sync_integrity_ok()? {
            return Err(invalid());
        }
        let meta = col.sync_meta()?;
        col.sync_set_client_state((meta.usn - 1).max(0), meta.modified, None)?;
        col.close()
    }

    /// Backup before a full download replaces the collection (§4.3). Uses the backup API
    /// (P08.05, a forced `maybe_backup`).
    fn backup_before_download(&mut self, path: &Path) -> Result<()> {
        let folder = path
            .parent()
            .map_or_else(|| PathBuf::from("backups"), |dir| dir.join("backups"));
        std::fs::create_dir_all(&folder)?;
        self.maybe_backup(&folder, true).map(|_| ())
    }

    /// Closes the open collection, moves `tmp` over `path` and reopens it.
    fn swap_collection_file(&mut self, tmp: &Path, path: &Path) -> Result<()> {
        let old = std::mem::replace(&mut self.storage, SqliteStorage::open_in_memory()?);
        old.close()?;
        let swapped = (|| -> Result<()> {
            for side in sidecars(path) {
                remove_if_exists(&side)?;
            }
            for side in sidecars(tmp) {
                remove_if_exists(&side)?;
            }
            std::fs::rename(tmp, path)?;
            Ok(())
        })();
        // Reopen whatever is at `path` now (the new file, or the old one if the swap failed).
        let storage = SqliteStorage::open_file(path)?;
        storage.upgrade_or_create(self.clock.as_ref())?;
        self.storage = storage;
        self.state = crate::collection::CollectionState {
            fuzz: self.state.fuzz,
            ..Default::default()
        };
        swapped
    }
}

/// Graves in pieces of at most [`MAX_CHUNK_ROWS`] ids per kind (at least one piece).
fn split_graves(graves: &Graves) -> Vec<Graves> {
    let pieces = graves
        .cards
        .len()
        .max(graves.notes.len())
        .max(graves.decks.len())
        .div_ceil(MAX_CHUNK_ROWS)
        .max(1);
    let part = |ids: &[i64], i: usize| {
        ids.iter()
            .skip(i * MAX_CHUNK_ROWS)
            .take(MAX_CHUNK_ROWS)
            .copied()
            .collect()
    };
    (0..pieces)
        .map(|i| Graves {
            cards: part(&graves.cards, i),
            notes: part(&graves.notes, i),
            decks: part(&graves.decks, i),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn graves_are_split_into_bounded_pieces() {
        let graves = Graves {
            cards: (0..1001).collect(),
            notes: vec![1],
            decks: vec![],
        };
        let pieces = split_graves(&graves);
        assert_eq!(pieces.len(), 3);
        assert!(pieces.iter().all(|p| p.cards.len() <= MAX_CHUNK_ROWS));
        assert_eq!(pieces.iter().map(Graves::len).sum::<usize>(), 1002);
        assert_eq!(split_graves(&Graves::default()).len(), 1);
    }

    #[test]
    fn out_of_js_range_values_are_rejected() {
        // Owner answer A-Q6.
        let mut chunk = jade_sync_types::Chunk::default();
        assert!(check_chunk(&chunk).is_ok());
        chunk.notes.push(jade_sync_types::NoteRow {
            id: JS_SAFE + 1,
            guid: "g".into(),
            notetype_id: 1,
            mtime: 1,
            usn: 1,
            tags: vec![],
            fields: vec![],
        });
        let err = check_chunk(&chunk).unwrap_err();
        assert!(err.message.contains("note"), "{}", err.message);
        assert!(
            check_graves(&Graves {
                cards: vec![-JS_SAFE - 1],
                ..Graves::default()
            })
            .is_err()
        );
        assert!(
            check_graves(&Graves {
                cards: vec![JS_SAFE],
                ..Graves::default()
            })
            .is_ok()
        );
    }

    // DAMAGED-WAY-OUT: it would replace the user's collection with an empty one.
    #[test]
    fn an_empty_download_is_damaged_not_a_new_collection() {
        let col = Collection::new_in_memory(crate::time::FixedClock::at_secs(1_000_000)).unwrap();
        let tmp = std::env::temp_dir().join(format!("jade-download-{}.tmp", std::process::id()));
        std::fs::write(&tmp, "").unwrap();
        let checked = col.prepare_download(&tmp);
        let size = std::fs::metadata(&tmp).unwrap().len();
        std::fs::remove_file(&tmp).unwrap();
        assert!(checked.is_err_and(|err| err.message.contains("damaged")));
        assert_eq!(size, 0);
    }

    #[test]
    fn sanity_marker_maps_to_full_sync() {
        assert_eq!(
            full_sync_reason_of(&sanity_failed()),
            Some(FullSyncReason::SanityFailed)
        );
        assert_eq!(full_sync_reason_of(&AppError::io("x")), None);
    }
}
