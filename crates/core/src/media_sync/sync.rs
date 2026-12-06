//! Client media sync (SYNC_PROTOCOL §5) over the `media.db` tracking table.
//!
//! Order: scan → begin → apply server changes (download in batches of ≤ 25 files) → upload
//! dirty entries (≤ 25 files / 100 MB per zip) → sanity. `last_media_usn` only moves at the
//! end, so an interrupted run is simply repeated: every step is idempotent (same name and
//! SHA-1 = already in sync).
//!
//! Media sync never loses a local file:
//! - A server deletion moves the local file to the media trash, as Anki's `remove_files`
//!   does (anki-ref `rslib/src/sync/media/syncer.rs:143-147` → `rslib/src/media/mod.rs:92-97`
//!   → `rslib/src/media/files.rs:333-372`), with two differences: the trash is
//!   `<media folder>.trash`, not Anki's `media.trash` (`files.rs:376`), and a different file
//!   already in the trash under that name is kept, the new one going in as `name-<sha1>.ext`,
//!   where Anki's rename overwrites it (`files.rs:357`).
//! - Conflicts (same name, both changed): the server's file wins; the local one is kept as
//!   `name-<sha1>.ext` (cut to fit the 120-byte limit when needed), tracked as a new local
//!   addition and uploaded. When that name holds a different or unreadable file, or this OS
//!   refuses it, the local file goes to the media trash instead; nothing is ever replaced.
//!
//! The move to the trash always comes before the tracking change, and `last_media_usn` only
//! after both, so a failed move leaves the file, its entry and the usn as they were and the
//! next sync repeats it.

use std::io::{Cursor, Read, Write};
use std::path::Path;

use jade_sync_types::codec::CONTENT_TYPE_ZIP;
use jade_sync_types::endpoints as ep;
use jade_sync_types::{
    MAX_MEDIA_FILES_PER_ZIP, MAX_MEDIA_ZIP_BYTES, MEDIA_MANIFEST_NAME, MediaBeginResponse,
    MediaChange, MediaChangesResponse, MediaDownloadRequest, MediaManifest, MediaManifestEntry,
    MediaSanityRequest, MediaSanityResponse, MediaUploadResponse, is_safe_media_filename,
};
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use super::{MediaDb, MediaEntry, mtime_millis};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::media::{add_hash_suffix_to_file_stem, file_sha1, sha1_hex, validate_filename};
use crate::progress::JobContext;
use crate::sync_client::SyncAuth;
use crate::sync_client::client::Client;
use crate::sync_client::transport::SyncTransport;

/// Progress labels (the sync UI maps them to i18n strings in `app/src/features/sync/strings.ts`
/// PHASES, with the folder scan's `MEDIA_SCAN_LABEL`).
pub const MEDIA_DOWNLOAD_LABEL: &str = "media-sync-download";
pub const MEDIA_UPLOAD_LABEL: &str = "media-sync-upload";

/// Largest download zip accepted.
const MAX_DOWNLOAD_ZIP: usize = 2 * MAX_MEDIA_ZIP_BYTES as usize;

fn bad_zip() -> AppError {
    AppError::io("malformed media zip from the sync server")
}

/// `name-<sha1>.ext` for a local file that lost a conflict.
fn conflict_name(name: &str, sha1: &str) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem}-{sha1}.{ext}"),
        _ => format!("{name}-{sha1}"),
    }
}

/// A tracked entry for a file now on disk, clean (it matches the server).
fn entry_for(path: &Path, fname: &str, sha1: String, dirty: bool) -> Result<MediaEntry> {
    let meta = std::fs::metadata(path)?;
    Ok(MediaEntry {
        fname: fname.to_owned(),
        sha1: Some(sha1),
        mtime: mtime_millis(&meta)?,
        size: i64::try_from(meta.len()).unwrap_or(i64::MAX),
        dirty,
    })
}

fn zip_with_manifest(manifest: &MediaManifest, files: &[(usize, Vec<u8>)]) -> Result<Vec<u8>> {
    let mut w = ZipWriter::new(Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default();
    let zip_err = |_| AppError::internal("could not build the media zip");
    for (index, data) in files {
        w.start_file(MediaManifest::zip_entry_name(*index), opts)
            .map_err(zip_err)?;
        w.write_all(data)?;
    }
    w.start_file(MEDIA_MANIFEST_NAME, opts).map_err(zip_err)?;
    w.write_all(
        &serde_json::to_vec(manifest).map_err(|_| AppError::internal("manifest encoding"))?,
    )?;
    Ok(w.finish().map_err(zip_err)?.into_inner())
}

impl Collection {
    /// Media sync through `transport` (SYNC_PROTOCOL §5).
    pub fn sync_media_with(
        &mut self,
        transport: &dyn SyncTransport,
        auth: &SyncAuth,
        job: &JobContext,
    ) -> Result<()> {
        let client = Client::new(transport, Some(&auth.access_token));
        self.register_media_changes(job)?;
        let folder = self.media_folder()?;
        std::fs::create_dir_all(&folder)?;
        let mut mdb = MediaDb::open(&self.paths().media_db)?;
        let begin: MediaBeginResponse = client.post(ep::MEDIA_BEGIN, &serde_json::json!({}))?;
        let mut last = mdb.last_media_usn()?;
        if begin.media_usn < last {
            // The server lost history (reset or restore): compare everything again.
            mdb.mark_all_present_dirty()?;
            last = 0;
        }
        let mut final_usn = begin.media_usn;
        if begin.media_usn != last {
            let changes: MediaChangesResponse =
                client.get(&format!("{}?since={last}", ep::MEDIA_CHANGES))?;
            let wanted = self.media_apply_server_changes(&mut mdb, &changes.changes)?;
            self.media_download(&client, &mut mdb, &wanted, job)?;
            if let Some(max) = changes.changes.iter().map(|c| c.usn).max() {
                final_usn = final_usn.max(max);
            }
        }
        if let Some(usn) = self.media_upload(&client, &mut mdb, job)? {
            final_usn = usn;
        }
        job.check_cancelled()?;
        let sanity: MediaSanityResponse = client.post(
            ep::MEDIA_SANITY,
            &MediaSanityRequest {
                file_count: mdb.present_count()?,
            },
        )?;
        if sanity != MediaSanityResponse::Ok {
            // Re-offer every local file next time and fetch the full server list.
            mdb.mark_all_present_dirty()?;
            mdb.set_last_media_usn(0)?;
            return Err(AppError::sync_conflict(
                "media out of sync with the server; sync again to repair",
            ));
        }
        mdb.set_last_media_usn(final_usn)?;
        Ok(())
    }

    /// Applies server deletions and decides which files to download.
    fn media_apply_server_changes(
        &mut self,
        mdb: &mut MediaDb,
        changes: &[MediaChange],
    ) -> Result<Vec<String>> {
        let mut wanted = Vec::new();
        for change in changes {
            if !is_safe_media_filename(&change.fname) {
                continue;
            }
            let Ok(path) = self.media_file_path(&change.fname) else {
                continue;
            };
            let local = mdb.entry(&change.fname)?;
            let local_sha1 = local.as_ref().and_then(|e| e.sha1.clone());
            if local_sha1 == change.sha1 {
                // Already the same (including both deleted).
                mdb.mark_clean(std::slice::from_ref(&change.fname))?;
                continue;
            }
            // Local edits that lose to the server are kept under a new name.
            if let (Some(entry), Some(sha1)) = (&local, &local_sha1)
                && entry.dirty
                && path.exists()
            {
                self.keep_conflicted_local(mdb, &change.fname, &path, sha1)?;
            }
            match &change.sha1 {
                None => {
                    self.trash_media_files(std::slice::from_ref(&change.fname))?;
                    mdb.remove(&change.fname)?;
                }
                Some(_) => wanted.push(change.fname.clone()),
            }
        }
        Ok(wanted)
    }

    /// Keeps a local edit that lost a conflict: renamed to `name-<sha1>.ext` (or Anki's
    /// cut-to-fit form when that is over the length limit) and tracked as a new addition.
    /// A different or unreadable file under the new name is never replaced, and a name this
    /// OS refuses is not used: then the local file goes to the media trash.
    fn keep_conflicted_local(
        &mut self,
        mdb: &MediaDb,
        fname: &str,
        path: &Path,
        sha1: &str,
    ) -> Result<()> {
        let target = [
            conflict_name(fname, sha1),
            add_hash_suffix_to_file_stem(fname, sha1),
        ]
        .into_iter()
        .find_map(|name| self.media_file_path(&name).ok().map(|p| (name, p)));
        if let Some((renamed, new_path)) = target {
            let free = match file_sha1(&new_path) {
                Ok(None) => true,
                Ok(Some(existing)) => existing == sha1,
                // Unreadable (a folder, no permission): taken. Erroring here would stop every
                // media sync at this file.
                Err(_) => false,
            };
            if free {
                std::fs::rename(path, &new_path)?;
                mdb.put(&entry_for(&new_path, &renamed, sha1.to_owned(), true)?)?;
                return Ok(());
            }
        }
        self.trash_media_files(&[fname.to_owned()])
    }

    fn media_download(
        &mut self,
        client: &Client<'_>,
        mdb: &mut MediaDb,
        wanted: &[String],
        job: &JobContext,
    ) -> Result<()> {
        let total = u32::try_from(wanted.len()).unwrap_or(u32::MAX);
        let mut done = 0u32;
        for batch in wanted.chunks(MAX_MEDIA_FILES_PER_ZIP) {
            job.check_cancelled()?;
            job.report(MEDIA_DOWNLOAD_LABEL, done, Some(total));
            let response = client.raw(
                "POST",
                ep::MEDIA_DOWNLOAD,
                serde_json::to_vec(&MediaDownloadRequest {
                    fnames: batch.to_vec(),
                })
                .map_err(|_| AppError::internal("request encoding"))?,
                Some(jade_sync_types::codec::CONTENT_TYPE_JSON),
                None,
            )?;
            if response.body.len() > MAX_DOWNLOAD_ZIP {
                return Err(bad_zip());
            }
            let mut zip = ZipArchive::new(Cursor::new(response.body)).map_err(|_| bad_zip())?;
            let mut raw = Vec::new();
            zip.by_name(MEDIA_MANIFEST_NAME)
                .map_err(|_| bad_zip())?
                .take(1024 * 1024)
                .read_to_end(&mut raw)?;
            let manifest: MediaManifest = serde_json::from_slice(&raw).map_err(|_| bad_zip())?;
            for (index, item) in manifest.entries.iter().enumerate() {
                if !batch.contains(&item.fname) {
                    continue;
                }
                let path = self.media_file_path(&item.fname)?;
                let Some(sha1) = &item.sha1 else {
                    // Deleted on the server since the change list was read.
                    self.trash_media_files(std::slice::from_ref(&item.fname))?;
                    mdb.remove(&item.fname)?;
                    continue;
                };
                let mut data = Vec::new();
                zip.by_name(&MediaManifest::zip_entry_name(index))
                    .map_err(|_| bad_zip())?
                    .take(MAX_MEDIA_ZIP_BYTES)
                    .read_to_end(&mut data)?;
                if &sha1_hex(&data) != sha1 {
                    return Err(bad_zip());
                }
                std::fs::write(&path, &data)?;
                mdb.put(&entry_for(&path, &item.fname, sha1.clone(), false)?)?;
                done = done.saturating_add(1);
            }
        }
        Ok(())
    }

    /// Uploads dirty entries. Returns the server's media usn after the last batch.
    pub(super) fn media_upload(
        &mut self,
        client: &Client<'_>,
        mdb: &mut MediaDb,
        job: &JobContext,
    ) -> Result<Option<i32>> {
        let dirty = mdb.dirty_entries()?;
        let total = u32::try_from(dirty.len()).unwrap_or(u32::MAX);
        let mut usn = None;
        let mut sent = 0u32;
        let mut pending = dirty.iter().peekable();
        while pending.peek().is_some() {
            job.check_cancelled()?;
            job.report(MEDIA_UPLOAD_LABEL, sent, Some(total));
            let mut manifest = MediaManifest::default();
            let mut files = Vec::new();
            let mut clean = Vec::new();
            let mut bytes = 0u64;
            while let Some(entry) = pending.peek() {
                if manifest.entries.len() >= MAX_MEDIA_FILES_PER_ZIP {
                    break;
                }
                // As Anki's `gather_zip_data_for_upload` (anki-ref
                // `rslib/src/sync/media/upload.rs:36-73`): a deletion is sent by name alone, so a
                // name the normaliser no longer accepts (`con.tar.gz`, synced before Jade took
                // Anki's rules) still reaches the server; an addition under such a name is
                // dropped from tracking (`:75-81`; the scan never adds one; Check Media renames
                // the file). Any other failure to reach the file is an error.
                let data = match &entry.sha1 {
                    None => None,
                    Some(_) => {
                        if validate_filename(&entry.fname).is_err() {
                            mdb.remove(&entry.fname)?;
                            pending.next();
                            continue;
                        }
                        let path = self.media_file_path(&entry.fname)?;
                        match std::fs::read(&path) {
                            Ok(data) => Some(data),
                            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                            Err(e) => return Err(e.into()),
                        }
                    }
                };
                let size = data.as_ref().map_or(0, |d| d.len() as u64);
                if size > MAX_MEDIA_ZIP_BYTES {
                    return Err(AppError::invalid_input(
                        "a media file is larger than the sync limit",
                    ));
                }
                if !manifest.entries.is_empty() && bytes + size > MAX_MEDIA_ZIP_BYTES {
                    break;
                }
                bytes += size;
                let sha1 = data.as_deref().map(sha1_hex);
                // Changed again since the scan: send what is there now, keep it dirty.
                if sha1 == entry.sha1 {
                    clean.push(entry.fname.clone());
                }
                if let Some(data) = data {
                    files.push((manifest.entries.len(), data));
                }
                manifest.entries.push(MediaManifestEntry {
                    fname: entry.fname.clone(),
                    sha1,
                });
                pending.next();
            }
            if manifest.entries.is_empty() {
                // Every entry was dropped: nothing to send. Anki discards such a batch and
                // asks for the next one, stopping when none is left (anki-ref
                // `rslib/src/sync/media/syncer.rs:193-211`).
                continue;
            }
            let body = zip_with_manifest(&manifest, &files)?;
            let response =
                client.raw("POST", ep::MEDIA_UPLOAD, body, Some(CONTENT_TYPE_ZIP), None)?;
            let up: MediaUploadResponse = serde_json::from_slice(&response.body)
                .map_err(|_| AppError::io("unreadable response from the sync server"))?;
            mdb.mark_clean(&clean)?;
            usn = Some(up.media_usn);
            sent = sent.saturating_add(u32::try_from(manifest.entries.len()).unwrap_or(0));
        }
        Ok(usn)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conflict_names_keep_the_extension() {
        assert_eq!(conflict_name("a.jpg", "abc"), "a-abc.jpg");
        assert_eq!(conflict_name("noext", "abc"), "noext-abc");
        assert_eq!(conflict_name(".hidden", "abc"), ".hidden-abc");
    }

    #[test]
    fn sha1_is_lower_hex() {
        assert_eq!(sha1_hex(b""), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
    }
}
