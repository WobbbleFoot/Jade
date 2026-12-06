//! Media change tracking for sync: `media.db` with `media(fname, sha1, mtime, dirty)` and
//! `meta(last_media_usn)` (SYNC_PROTOCOL §5).
//!
//! Owner: sync (P07.03). Contract: master.
//!
//! The scan is incremental: a file whose (mtime, size) matches the last scan is not re-hashed.
//! Additions, content changes and deletions are marked dirty for the next media sync. Touching
//! a file without changing its content updates the stored mtime but doesn't mark it dirty.
//! `media.db` is separate from the collection, so scans don't create undo entries or bump
//! collection usns.

mod db;
mod sync;

use std::collections::HashSet;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::progress::JobContext;

pub(crate) use db::{MediaDb, MediaEntry};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct MediaChanges {
    pub added: u32,
    pub changed: u32,
    pub removed: u32,
}

/// Progress label of the folder scan (the UI maps it to an i18n string, as the sync labels).
pub const MEDIA_SCAN_LABEL: &str = "media-scan";

/// Progress is reported and cancellation checked every this many files.
const PROGRESS_EVERY: u32 = 100;

impl Collection {
    /// Incrementally rescans the media folder (by mtime/size), marking changes dirty.
    ///
    /// The whole scan is one `media.db` transaction: an error or cancellation leaves the
    /// tracking state unchanged.
    pub fn register_media_changes(&mut self, job: &JobContext) -> Result<MediaChanges> {
        let folder = self.media_folder()?;
        let mut mdb = MediaDb::open(&self.paths().media_db)?;
        let known = mdb.all_entries()?;
        let mut changes = MediaChanges::default();
        let mut seen: HashSet<String> = HashSet::new();

        let dir = match std::fs::read_dir(&folder) {
            Ok(dir) => Some(dir),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(e.into()),
        };
        let tx = mdb.transaction()?;
        let mut checked = 0u32;
        for dirent in dir.into_iter().flatten() {
            let dirent = dirent?;
            checked += 1;
            if checked.is_multiple_of(PROGRESS_EVERY) {
                job.check_cancelled()?;
                job.report(MEDIA_SCAN_LABEL, checked, None);
            }
            if !dirent.file_type()?.is_file() {
                continue;
            }
            // Names that aren't valid normalised media names are left for Check Media to fix.
            let Some(name) = dirent.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if self.media_file_path(&name).is_err() {
                continue;
            }
            let meta = dirent.metadata()?;
            let mtime = mtime_millis(&meta)?;
            let size = i64::try_from(meta.len()).unwrap_or(i64::MAX);
            let previous = known.get(&name);
            if let Some(prev) = previous
                && prev.sha1.is_some()
                && prev.mtime == mtime
                && prev.size == size
            {
                seen.insert(name);
                continue;
            }
            // Vanished between listing and hashing: treat as absent.
            let Some(sha1) = self.media_file_sha1(&name)? else {
                continue;
            };
            let dirty = match previous {
                Some(prev) if prev.sha1.as_deref() == Some(sha1.as_str()) => prev.dirty,
                Some(prev) if prev.sha1.is_some() => {
                    changes.changed += 1;
                    true
                }
                _ => {
                    changes.added += 1;
                    true
                }
            };
            db::upsert(
                &tx,
                &MediaEntry {
                    fname: name.clone(),
                    sha1: Some(sha1),
                    mtime,
                    size,
                    dirty,
                },
            )?;
            seen.insert(name);
        }
        job.check_cancelled()?;
        for entry in known.values() {
            if entry.sha1.is_some() && !seen.contains(&entry.fname) {
                changes.removed += 1;
                db::upsert(
                    &tx,
                    &MediaEntry {
                        sha1: None,
                        dirty: true,
                        ..entry.clone()
                    },
                )?;
            }
        }
        tx.commit()?;
        Ok(changes)
    }

    /// Files awaiting upload.
    pub fn dirty_media_count(&self) -> Result<u32> {
        // In-memory collections have no media folder, hence nothing to track.
        self.media_folder()?;
        MediaDb::open(&self.paths().media_db)?.dirty_count()
    }
}

/// File modification time in ms since the epoch (filesystem data, not the wall clock).
fn mtime_millis(meta: &std::fs::Metadata) -> Result<i64> {
    let modified = meta.modified()?;
    let millis = match modified.duration_since(UNIX_EPOCH) {
        Ok(d) => i64::try_from(d.as_millis()).unwrap_or(i64::MAX),
        Err(e) => -i64::try_from(e.duration().as_millis()).unwrap_or(i64::MAX),
    };
    if millis == i64::MAX {
        return Err(AppError::io("media file mtime out of range"));
    }
    Ok(millis)
}

#[cfg(test)]
mod tests;
