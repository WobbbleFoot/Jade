//! Raw copies: the way back when a normal backup can't be made (CHECK-DB-BACKUP).
//!
//! A normal backup decodes every row, so one row it can't read stops it, and that is just when
//! Check Database is needed. A raw copy is the collection file itself, copied page by page
//! through SQLite: nothing is decoded, and rows still in the `-wal` are included.
//!
//! The copies are `unrepaired-<stamp>.db` in the backup folder. A copy of a closed collection
//! file (DAMAGED-WAY-OUT) also has its `-wal` or `-journal` beside it, which belong to it: they
//! are kept, counted and removed as one. This file alone knows the names ([`raw_copies`]) and
//! which copies stay ([`thin_raw_copies`]).
//!
//! [`list_backups`], thinning and restore know only `backup-*.colpkg`, so they never see one.
//! Putting one back is done by hand.

use std::collections::BTreeMap;
use std::fs::OpenOptions;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use super::job::{Scratch, publish, sync_dir, sync_file};
use super::{file_stamp, list_backups, parse_file_stamp};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::time::TimestampSecs;

fn raw_copy_name(stamp: TimestampSecs) -> String {
    format!("unrepaired-{}.db", file_stamp(stamp))
}

/// The copy a file belongs to: the `.db` itself, or what SQLite keeps beside it.
fn parse_raw_copy_name(name: &str) -> Option<TimestampSecs> {
    let (stem, sibling) = name.strip_prefix("unrepaired-")?.split_once(".db")?;
    matches!(sibling, "" | "-wal" | "-journal" | "-shm").then(|| parse_file_stamp(stem))?
}

/// The files of every raw copy in `folder`, oldest copy first, the `.db` first in each.
fn raw_copies(folder: &Path) -> std::io::Result<BTreeMap<TimestampSecs, Vec<PathBuf>>> {
    let mut copies: BTreeMap<_, Vec<PathBuf>> = BTreeMap::new();
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        if let Some(stamp) = entry.file_name().to_str().and_then(parse_raw_copy_name) {
            copies.entry(stamp).or_default().push(entry.path());
        }
    }
    for files in copies.values_mut() {
        files.sort_unstable();
    }
    Ok(copies)
}

impl Collection {
    /// Copies the collection as it is, unreadable rows included, to `unrepaired-<stamp>.db` in
    /// `folder`; returns the new file. Changes nothing in the collection.
    ///
    /// Of the copies made since the last normal backup, the first (the only one from before any
    /// repair) and the newest are kept. Older copies are deleted, but only after the new one is
    /// safely written.
    ///
    /// Errors have `details.reason = "noCopy"` and `details.cause`: `diskFull`, `notWritable` or
    /// `other`.
    pub fn keep_raw_copy(&self, folder: &Path) -> Result<PathBuf> {
        let copy = self.write_raw_copy(folder).map_err(no_copy)?;
        // Best effort: an old copy that can't be deleted must not fail the new one.
        let _ = thin_raw_copies(folder, &copy);
        Ok(copy)
    }

    fn write_raw_copy(&self, folder: &Path) -> Result<PathBuf> {
        std::fs::create_dir_all(folder).map_err(io_cause)?;
        // Deleted on every early return; a crash leaves a dot-file the next backup sweeps.
        let scratch = Scratch::named(folder, "raw", ".db");
        // `create_new`: an existing file or a planted symlink is never reused.
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&scratch.path)
            .map_err(io_cause)?;
        self.storage.copy_to(&scratch.path)?;
        sync_file(&scratch.path).map_err(io_cause)?;
        // Not a stamp whose siblings are still there: they would be read as this copy's own.
        let taken = raw_copies(folder).map_err(io_cause)?;
        let mut stamp = self.now_secs();
        while taken.contains_key(&stamp) {
            stamp.0 += 1;
        }
        let copy = publish(&scratch.path, folder, stamp, raw_copy_name)?;
        sync_dir(folder);
        Ok(copy)
    }
}

/// Deletes the raw copies that `new`, just written, makes unnecessary: all but the first since the
/// last normal backup. A copy goes with its siblings; siblings without their `.db` are no copy
/// (so a writer of siblings publishes the `.db` last) and always go.
fn thin_raw_copies(folder: &Path, new: &Path) -> Result<()> {
    let mut older = raw_copies(folder)?;
    older.retain(|_, files| !files.iter().any(|file| file == new));
    // Copies from before a normal backup belong to damage that is long repaired.
    let last_backup = list_backups(folder)?.first().map(|b| b.created);
    let first = older
        .iter()
        .find(|(stamp, files)| {
            last_backup.is_none_or(|b| **stamp >= b)
                && files
                    .iter()
                    .any(|f| f.extension().is_some_and(|e| e == "db"))
        })
        .map(|(stamp, _)| *stamp);
    for (_, files) in older.iter().filter(|(stamp, _)| Some(**stamp) != first) {
        // The `.db` first: alone, it would pass for a copy without the rows of its `-wal`.
        for file in files {
            let _ = std::fs::remove_file(file);
        }
    }
    Ok(())
}

/// Keeps the cause of an I/O error, which [`AppError`]'s own conversion reduces to its text.
pub(super) fn io_cause(err: std::io::Error) -> AppError {
    let cause = match err.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => "diskFull",
        ErrorKind::PermissionDenied
        | ErrorKind::ReadOnlyFilesystem
        | ErrorKind::NotADirectory
        | ErrorKind::AlreadyExists => "notWritable",
        _ => "other",
    };
    AppError::io(err.to_string()).with_details(serde_json::json!({ "cause": cause }))
}

fn no_copy(err: AppError) -> AppError {
    let cause = err
        .details
        .as_ref()
        .and_then(|d| d.get("cause"))
        .and_then(|c| c.as_str())
        .unwrap_or("other")
        .to_owned();
    err.with_details(serde_json::json!({ "reason": "noCopy", "cause": cause }))
}
