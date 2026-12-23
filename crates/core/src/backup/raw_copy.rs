//! Raw copies: the way back when a normal backup can't be made (CHECK-DB-BACKUP).
//!
//! A normal backup decodes every row, so one row it can't read stops it, and that is just when
//! Check Database is needed. A raw copy is the collection file itself, copied page by page
//! through SQLite: nothing is decoded, and rows still in the `-wal` are included.
//!
//! The copies are `unrepaired-<stamp>.db` in the backup folder. [`list_backups`], thinning and
//! restore know only `backup-*.colpkg`, so they never see one. Putting one back is done by hand.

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

fn parse_raw_copy_name(name: &str) -> Option<TimestampSecs> {
    parse_file_stamp(name.strip_prefix("unrepaired-")?.strip_suffix(".db")?)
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
        let copy = publish(&scratch.path, folder, self.now_secs(), raw_copy_name)?;
        sync_dir(folder);
        Ok(copy)
    }
}

fn thin_raw_copies(folder: &Path, new: &Path) -> Result<()> {
    let mut older: Vec<(TimestampSecs, PathBuf)> = Vec::new();
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        let stamp = entry.file_name().to_str().and_then(parse_raw_copy_name);
        if let Some(stamp) = stamp
            && entry.path() != new
        {
            older.push((stamp, entry.path()));
        }
    }
    older.sort_unstable();
    let last_backup = list_backups(folder)?.first().map(|b| b.created);
    // Copies from before a normal backup belong to damage that is long repaired.
    let settled = older.partition_point(|(stamp, _)| last_backup.is_some_and(|b| *stamp < b));
    for (i, (_, path)) in older.iter().enumerate() {
        if i != settled {
            let _ = std::fs::remove_file(path);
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
