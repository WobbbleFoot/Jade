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
//! Two writers: [`Collection::keep_raw_copy`] for an open collection, and [`keep_closed_copy`]
//! for a file that doesn't open or that is about to be replaced.
//!
//! [`list_backups`], thinning and restore know only `backup-*.colpkg`, so they never see one.
//! Putting one back is done by hand.

use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

use super::job::{Scratch, publish, sync_dir, sync_file};
use super::{BackupInfo, file_stamp, list_all_backups, parse_file_stamp};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::storage::sidecar;
use crate::time::TimestampSecs;

fn raw_copy_name(stamp: TimestampSecs) -> String {
    format!("unrepaired-{}.db", file_stamp(stamp))
}

/// The copy a file belongs to: the `.db` itself, or what SQLite keeps beside it.
fn parse_raw_copy_name(name: &str) -> Option<TimestampSecs> {
    let (stem, sibling) = name.strip_prefix("unrepaired-")?.split_once(".db")?;
    matches!(sibling, "" | "-wal" | "-journal" | "-shm").then(|| parse_file_stamp(stem))?
}

/// Whether `path` is named like a raw copy's `.db`.
pub(crate) fn is_raw_copy(path: &Path) -> bool {
    path.extension().is_some_and(|e| e == "db")
        && path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(parse_raw_copy_name)
            .is_some()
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
    /// Kept are the newest copy, the first since the last normal backup (the only one from before
    /// any repair) and the oldest of the last 30 days. The others are deleted, but only after the
    /// new one is safely written.
    ///
    /// Errors have `details.reason = "noCopy"` and `details.cause`: `diskFull`, `notWritable` or
    /// `other`.
    pub fn keep_raw_copy(&self, folder: &Path) -> Result<PathBuf> {
        let copy = self.write_raw_copy(folder).map_err(no_copy)?;
        // Best effort: an old copy that can't be deleted must not fail the new one.
        let _ = thin_raw_copies(folder, &copy, self.now_secs(), list_all_backups(folder));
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
        let stamp = free_stamp(folder, self.now_secs()).map_err(io_cause)?;
        let copy = publish(&scratch.path, folder, stamp, raw_copy_name)?;
        sync_dir(folder);
        Ok(copy)
    }
}

/// The first stamp from `now` on that no raw copy has. Leftover siblings count too: a new copy
/// under their stamp would read them as its own.
fn free_stamp(folder: &Path, now: TimestampSecs) -> std::io::Result<TimestampSecs> {
    let taken = raw_copies(folder)?;
    let mut stamp = now;
    while taken.contains_key(&stamp) {
        stamp.0 += 1;
    }
    Ok(stamp)
}

/// What SQLite needs beside a database to read all of it. The `-shm` is rebuilt from the `-wal`.
const CONTENT_SIBLINGS: [&str; 2] = ["-wal", "-journal"];

/// Whether SQLite left rows beside `col_path`: a `-wal` or `-journal` with something in it.
pub(crate) fn has_content_beside(col_path: &Path) -> bool {
    CONTENT_SIBLINGS
        .iter()
        .any(|s| std::fs::metadata(sidecar(col_path, s)).is_ok_and(|m| m.len() > 0))
}

/// Copies the closed collection file `col_path` byte for byte to `unrepaired-<stamp>.db` in
/// `folder`, with its `-wal` and `-journal` if they hold anything; returns the new `.db`. For a
/// file that doesn't open, or before one is replaced. Reads only; which older copies stay is
/// decided as for [`Collection::keep_raw_copy`].
///
/// The caller holds the profile's lock and has no connection open on the file: closing our
/// descriptor would drop that connection's locks (STORAGE-FD-LOCKS), and it could still write.
///
/// `None` when there is nothing to copy: no file, and nothing beside it. A missing file with a
/// `-wal` or `-journal` is copied as an empty `.db` with them.
///
/// Each file is written under a dot-name, synced and read back before any gets its name. The
/// errors are [`Collection::keep_raw_copy`]'s.
pub fn keep_closed_copy(
    col_path: &Path,
    folder: &Path,
    now: TimestampSecs,
) -> Result<Option<PathBuf>> {
    keep_closed_copy_hooked(col_path, folder, now, &mut |_| true)
}

/// `published` is called with each file that got its name; `false` stops there as a killed
/// process would (tests).
pub(super) fn keep_closed_copy_hooked(
    col_path: &Path,
    folder: &Path,
    now: TimestampSecs,
    published: &mut dyn FnMut(&Path) -> bool,
) -> Result<Option<PathBuf>> {
    let exists = col_path.try_exists().map_err(|e| no_copy(e.into()))?;
    if !exists && !has_content_beside(col_path) {
        return Ok(None);
    }
    let copy = write_closed_copy(col_path, exists, folder, now, published).map_err(no_copy)?;
    let _ = thin_raw_copies(folder, &copy, now, list_all_backups(folder));
    Ok(Some(copy))
}

fn write_closed_copy(
    col_path: &Path,
    exists: bool,
    folder: &Path,
    now: TimestampSecs,
    published: &mut dyn FnMut(&Path) -> bool,
) -> Result<PathBuf> {
    std::fs::create_dir_all(folder).map_err(io_cause)?;
    let mut parts = Vec::new();
    for suffix in CONTENT_SIBLINGS {
        let source = sidecar(col_path, suffix);
        if std::fs::metadata(&source).is_ok_and(|m| m.len() > 0) {
            parts.push((suffix, copy_verified(Some(&source), folder)?));
        }
    }
    // Last, so it is published last: siblings without their `.db` are leftovers, but a `.db`
    // without its `-wal` would pass for a whole copy.
    parts.push(("", copy_verified(exists.then_some(col_path), folder)?));

    let stamp = free_stamp(folder, now).map_err(io_cause)?;
    let copy = folder.join(raw_copy_name(stamp));
    let mut done: Vec<PathBuf> = Vec::new();
    for (suffix, part) in &parts {
        let target = sidecar(&copy, suffix);
        if let Err(err) = publish_as(&part.path, &target) {
            for file in &done {
                let _ = std::fs::remove_file(file);
            }
            return Err(io_cause(err));
        }
        if !published(&target) {
            return Err(AppError::interrupted());
        }
        done.push(target);
    }
    sync_dir(folder);
    Ok(copy)
}

/// Gives `build` the name `target`, never replacing a file (as [`publish`], for one fixed name).
fn publish_as(build: &Path, target: &Path) -> std::io::Result<()> {
    match std::fs::hard_link(build, target) {
        Err(e) if e.kind() != ErrorKind::AlreadyExists && !target.exists() => {
            std::fs::rename(build, target)
        }
        linked => linked,
    }
}

/// Copies `source` (`None`: an empty file) to a new dot-file in `folder`, syncs it and compares
/// it with the source again. Not `std::fs::copy`: that can keep the source's modified time, by
/// which a restore tells this run's copy from an old one.
fn copy_verified(source: Option<&Path>, folder: &Path) -> Result<Scratch> {
    let scratch = Scratch::named(folder, "raw", ".db");
    let mut out = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&scratch.path)
        .map_err(io_cause)?;
    let Some(source) = source else {
        out.sync_all().map_err(io_cause)?;
        return Ok(scratch);
    };
    // An error of the source must not be blamed on the backup folder: no `io_cause`.
    let mut from = File::open(source)?;
    let mut block = vec![0; 1 << 20];
    loop {
        let n = from.read(&mut block)?;
        if n == 0 {
            break;
        }
        out.write_all(&block[..n]).map_err(io_cause)?;
    }
    out.sync_all().map_err(io_cause)?;
    drop(out);
    if !same_bytes(source, &scratch.path)? {
        return Err(AppError::io("the copy differs from the collection file"));
    }
    Ok(scratch)
}

pub(crate) fn same_bytes(a: &Path, b: &Path) -> std::io::Result<bool> {
    let (mut a, mut b) = (File::open(a)?, File::open(b)?);
    if a.metadata()?.len() != b.metadata()?.len() {
        return Ok(false);
    }
    let (mut left, mut right) = (vec![0; 1 << 20], vec![0; 1 << 20]);
    loop {
        let n = a.read(&mut left)?;
        if n == 0 {
            return Ok(b.read(&mut right)? == 0);
        }
        match b.read_exact(&mut right[..n]) {
            Ok(()) if left[..n] == right[..n] => {}
            Err(e) if e.kind() != ErrorKind::UnexpectedEof => return Err(e),
            _ => return Ok(false),
        }
    }
}
/// How long the oldest raw copy stays whatever backups were made since: a normal backup of a
/// rebuilt file succeeds, but lacks the rows the rebuild lost.
const KEEP_OLDEST_SECS: i64 = 30 * 86_400;

/// Deletes the raw copies that `new`, just written, makes unnecessary: all but the first since the
/// last normal backup and the oldest of the last 30 days. A copy goes with its siblings; siblings
/// without their `.db` are no copy (so a writer of siblings publishes the `.db` last) and always
/// go. Without a complete list of the `backups` nothing is deleted: the one it goes by may be
/// missing.
pub(super) fn thin_raw_copies(
    folder: &Path,
    new: &Path,
    now: TimestampSecs,
    backups: Result<Vec<BackupInfo>>,
) -> Result<()> {
    let mut older = raw_copies(folder)?;
    older.retain(|_, files| !files.iter().any(|file| file == new));
    // A backup made while the clock was ahead says nothing about now (as in `plan_backup`).
    let last_backup = backups?
        .into_iter()
        .map(|b| b.created)
        .find(|created| *created <= now);
    let first_from = |from: TimestampSecs| {
        older
            .range(from..)
            .find(|(_, files)| {
                files
                    .iter()
                    .any(|f| f.extension().is_some_and(|e| e == "db"))
            })
            .map(|(stamp, _)| *stamp)
    };
    let keep = [
        first_from(last_backup.unwrap_or(TimestampSecs(i64::MIN))),
        first_from(TimestampSecs(now.0 - KEEP_OLDEST_SECS)),
    ];
    for (_, files) in older
        .iter()
        .filter(|(stamp, _)| !keep.contains(&Some(**stamp)))
    {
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
