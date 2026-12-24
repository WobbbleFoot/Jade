//! Backups that leave the collection lock early (PERF-BACKUP; audit §2.1).
//!
//! Anki's approach (`rslib/src/storage/sqlite.rs:561-575`, `collection/backup.rs:28-48`): under
//! the collection lock only decide, checkpoint the WAL and copy the main file; build, compress
//! and publish the `.colpkg` afterwards from that copy, off the lock.
//!
//! * **Under the lock** ([`Collection::start_backup`]): due check, per-folder guard, autocommit
//!   check, `wal_checkpoint(TRUNCATE)` (bounded retry, else `Conflict`), a copy of the collection
//!   to a dot-file snapshot beside it through SQLite's backup API (Anki reads the live file with a
//!   second descriptor, which drops SQLite's POSIX locks: STORAGE-FD-LOCKS), choice of the
//!   backup's name.
//! * **Off the lock** ([`BackupJob::run`]): open the snapshot as a private collection, run the
//!   unchanged `export_colpkg` into `.athena-backup-build-*`, fsync, verify, publish with a
//!   no-clobber hard link to `backup-<stamp>.colpkg`, fsync the folder, and only then thin.
//!
//! No `backup-*` name exists before the final link and every temporary is a dot-file, so a crash
//! at any point leaves no partial backup and deletes nothing; the next backup sweeps leftovers.

use std::collections::BTreeSet;
use std::fs::OpenOptions;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, PoisonError};

use super::{BackupLimits, backup_file_name, backups_to_delete, list_all_backups, list_backups};
use crate::collection::{Collection, CollectionBuilder};
use crate::error::{AppError, Result};
use crate::import_export::package::PackageReader;
use crate::progress::JobContext;
use crate::scheduler::fuzz::FuzzMode;
use crate::time::{Clock, TimestampMillis, TimestampSecs};

/// Backup folders with a backup in flight (canonical paths). A second backup into the same
/// folder must not start; synchronous callers wait instead.
static ACTIVE: (Mutex<BTreeSet<PathBuf>>, Condvar) = (Mutex::new(BTreeSet::new()), Condvar::new());

/// RAII claim on a backup folder.
#[derive(Debug)]
struct FolderGuard(PathBuf);

impl FolderGuard {
    /// `None` when the folder is taken and `wait` is false.
    fn acquire(folder: &Path, wait: bool) -> Option<Self> {
        let key = std::fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
        let mut held = ACTIVE.0.lock().unwrap_or_else(PoisonError::into_inner);
        while held.contains(&key) {
            if !wait {
                return None;
            }
            held = ACTIVE.1.wait(held).unwrap_or_else(PoisonError::into_inner);
        }
        held.insert(key.clone());
        Some(Self(key))
    }
}

impl Drop for FolderGuard {
    fn drop(&mut self) {
        ACTIVE
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&self.0);
        ACTIVE.1.notify_all();
    }
}

/// A dot-file that is deleted (with its SQLite siblings) on drop unless `keep` is set (only a
/// test hook simulating a crash sets it).
#[derive(Debug)]
pub(super) struct Scratch {
    pub(super) path: PathBuf,
    keep: bool,
}

impl Scratch {
    /// A new, not yet created name `.athena-backup-<kind>-<random><suffix>` in `dir`.
    pub(super) fn named(dir: &Path, kind: &str, suffix: &str) -> Self {
        let name = format!(
            ".athena-backup-{kind}-{:016x}{suffix}",
            rand::random::<u64>()
        );
        Self {
            path: dir.join(name),
            keep: false,
        }
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        if self.keep {
            return;
        }
        // Best effort: a leftover dot-file is harmless and the next backup sweeps it.
        let _ = std::fs::remove_file(&self.path);
        for sibling in ["-wal", "-shm", "-journal"] {
            let mut name = self.path.clone().into_os_string();
            name.push(sibling);
            let _ = std::fs::remove_file(PathBuf::from(name));
        }
    }
}

/// Everything decided under the lock.
#[derive(Debug)]
pub(super) struct Plan {
    _guard: FolderGuard,
    folder: PathBuf,
    stamp: TimestampSecs,
    now: TimestampSecs,
    /// `col.mod` as it goes into the backup.
    modified: TimestampMillis,
    /// Thin old backups to these counts afterwards; `None` keeps every file.
    thin: Option<BackupLimits>,
}

/// The last backup this session made (Anki's `last_backup_modified`).
#[derive(Debug, Clone, Copy)]
pub(crate) struct LastBackup {
    modified: TimestampMillis,
    stamp: TimestampSecs,
}

/// How many seconds [`publish`] may move a backup's stamp on when the name is taken.
const STAMP_TRIES: i64 = 64;

/// Where a running job is, for the crash-simulation hook of the tests.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Stage {
    /// The snapshot exists; nothing is built yet.
    Snapshot,
    /// The `.colpkg` is built under its dot-file name.
    Built,
    /// Fsynced and verified; not yet published.
    BeforePublish,
    /// Published (and the folder synced); old backups not yet thinned.
    BeforeThin,
}

/// What the test hook asks for at a [`Stage`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Hook {
    Continue,
    /// Stop here as a killed process would: return an error and leave every temporary behind.
    Crash,
}

pub(crate) type StageHook<'a> = dyn FnMut(Stage) -> Hook + 'a;

/// A backup whose snapshot is taken: run it off the collection lock.
///
/// Holds the folder guard, so no other backup into the same folder runs until this one finishes
/// or is dropped. Dropping an unrun job deletes its snapshot.
#[derive(Debug)]
pub struct BackupJob {
    plan: Plan,
    snapshot: Scratch,
    clock: Arc<dyn Clock>,
}

impl BackupJob {
    /// Builds, verifies and publishes the backup from the snapshot, then thins old backups.
    /// Returns the new file. Touches no shared state, so it may run on any thread while the
    /// collection stays in use. Cancellation is honoured between stages.
    pub fn run(self, job: &JobContext) -> Result<PathBuf> {
        self.run_hooked(job, &mut |_| Hook::Continue)
    }

    pub(crate) fn run_hooked(self, job: &JobContext, hook: &mut StageHook) -> Result<PathBuf> {
        let Self {
            plan,
            mut snapshot,
            clock,
        } = self;
        if hook(Stage::Snapshot) == Hook::Crash {
            snapshot.keep = true;
            return Err(crashed());
        }
        job.check_cancelled()?;
        let mut build = Scratch::named(&plan.folder, "build", ".colpkg");
        {
            let mut col = CollectionBuilder::new(&snapshot.path)
                .clock(clock)
                .fuzz(FuzzMode::Off)
                .build()?;
            col.export_colpkg(&build.path, false, false, job)?;
        }
        drop(snapshot);
        if hook(Stage::Built) == Hook::Crash {
            build.keep = true;
            return Err(crashed());
        }
        plan.finish(build, job, hook)
    }
}

fn crashed() -> AppError {
    AppError::interrupted()
}

impl Plan {
    fn last_backup(&self) -> LastBackup {
        LastBackup {
            modified: self.modified,
            stamp: self.stamp,
        }
    }

    /// fsync, verify, publish, sync the folder, thin.
    fn finish(self, mut build: Scratch, job: &JobContext, hook: &mut StageHook) -> Result<PathBuf> {
        job.check_cancelled()?;
        sync_file(&build.path)?;
        PackageReader::open_colpkg(&build.path).map_err(|e| {
            AppError::internal(format!("the new backup is unreadable: {}", e.message))
        })?;
        if hook(Stage::BeforePublish) == Hook::Crash {
            build.keep = true;
            return Err(crashed());
        }
        let published = publish(&build.path, &self.folder, self.stamp, backup_file_name)?;
        sync_dir(&self.folder);
        if hook(Stage::BeforeThin) == Hook::Crash {
            build.keep = true;
            return Err(crashed());
        }
        drop(build);
        if let Some(limits) = self.thin {
            // If one can't be read now, the next backup thins: this one is made all the same.
            let all = list_all_backups(&self.folder).unwrap_or_default();
            for doomed in backups_to_delete(&all, self.now, limits) {
                // Best effort: an undeletable old backup must not fail the new one.
                let _ = std::fs::remove_file(&doomed.path);
            }
        }
        Ok(published)
    }
}

/// Links `build` to `name(stamp)` without ever replacing an existing file (the stamp moves on by a
/// second if the name is taken). A filesystem without hard links falls back to a rename; the
/// folder guard keeps this process's own backups from racing (a raw copy: the collection lock).
pub(super) fn publish(
    build: &Path,
    folder: &Path,
    mut stamp: TimestampSecs,
    name: fn(TimestampSecs) -> String,
) -> Result<PathBuf> {
    for _ in 0..STAMP_TRIES {
        let target = folder.join(name(stamp));
        match std::fs::hard_link(build, &target) {
            Ok(()) => return Ok(target),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => stamp.0 += 1,
            Err(_) if !target.exists() => {
                std::fs::rename(build, &target)?;
                return Ok(target);
            }
            Err(_) => stamp.0 += 1,
        }
    }
    Err(AppError::conflict("no free backup file name"))
}

pub(super) fn sync_file(path: &Path) -> std::io::Result<()> {
    // Write access: Windows refuses to flush a read-only handle.
    OpenOptions::new().write(true).open(path)?.sync_all()
}

/// Makes the new directory entry durable (a no-op where directories cannot be opened).
pub(super) fn sync_dir(dir: &Path) {
    #[cfg(unix)]
    if let Ok(handle) = std::fs::File::open(dir) {
        let _ = handle.sync_all();
    }
    #[cfg(not(unix))]
    let _ = dir;
}

/// Temporaries of a backup or import that died (crash, kill) are deleted by the next backup once
/// they are this old. A running job's files are younger, and its folder is guarded anyway.
const STALE_AFTER_SECS: i64 = 3600;

/// Deletes `.athena-backup-*` and `.athena-import-*` files in `dir` (the dot-file temporaries of
/// backups, exports and restores) last written more than [`STALE_AFTER_SECS`] before `now`.
/// Best effort: nothing here may fail a backup. Only `now` (the injected clock) is compared with
/// the file times, so a clock behind the file system never deletes anything.
fn sweep_stale(dir: &Path, now: TimestampSecs) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if !name.starts_with(".athena-backup-") && !name.starts_with(".athena-import-") {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let written = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .and_then(|d| i64::try_from(d.as_secs()).ok());
        if meta.is_file() && written.is_some_and(|w| now.0 - w > STALE_AFTER_SECS) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

impl Collection {
    /// Like [`Collection::maybe_backup`], but returns after the quick part: the due check, a
    /// checkpoint and a copy of the collection. Run the returned job (any thread) to build and
    /// publish the backup without holding the collection (PERF-BACKUP).
    ///
    /// `Ok(None)`: not due, or another backup into `backup_folder` is still running. Errors:
    /// `Conflict` (`details.reason`: `transactionOpen`, `checkpointBusy`) when no consistent
    /// snapshot can be taken now (try again later); `InvalidInput` for an in-memory collection.
    pub fn start_backup(&mut self, backup_folder: &Path, force: bool) -> Result<Option<BackupJob>> {
        let limits = self.backup_limits()?;
        self.start_backup_inner(backup_folder, force, limits, !force)
    }

    /// [`Collection::start_backup`] with custom limits, thinning a forced backup's folder too.
    pub fn start_backup_with(
        &mut self,
        backup_folder: &Path,
        force: bool,
        limits: BackupLimits,
    ) -> Result<Option<BackupJob>> {
        self.start_backup_inner(backup_folder, force, limits, true)
    }

    fn start_backup_inner(
        &mut self,
        backup_folder: &Path,
        force: bool,
        limits: BackupLimits,
        thin: bool,
    ) -> Result<Option<BackupJob>> {
        #[cfg(test)]
        {
            let _ = crate::storage::checkpointer_trace::take();
        }
        #[cfg(test)]
        let plan_began = std::time::Instant::now();
        let Some(mut plan) = self.plan_backup(backup_folder, force, limits, false)? else {
            return Ok(None);
        };
        plan.thin = thin.then_some(limits);
        #[cfg(test)]
        crate::storage::checkpointer_trace::update(|t| t.plan = plan_began.elapsed());
        let snapshot = self.take_snapshot()?;
        self.state.last_backup = Some(plan.last_backup());
        Ok(Some(BackupJob {
            plan,
            snapshot,
            clock: Arc::clone(&self.clock),
        }))
    }

    /// The synchronous backup: waits for a running one, snapshots and runs inline. In-memory
    /// collections, and collections whose snapshot cannot be taken now (open transaction, busy
    /// checkpoint), are exported live like before.
    pub(super) fn backup_now(
        &mut self,
        backup_folder: &Path,
        force: bool,
        limits: BackupLimits,
        thin: bool,
    ) -> Result<Option<PathBuf>> {
        let Some(mut plan) = self.plan_backup(backup_folder, force, limits, true)? else {
            return Ok(None);
        };
        plan.thin = thin.then_some(limits);
        self.state.last_backup = Some(plan.last_backup());
        if self.is_in_memory() {
            return self.backup_live(plan).map(Some);
        }
        match self.take_snapshot() {
            Ok(snapshot) => BackupJob {
                plan,
                snapshot,
                clock: Arc::clone(&self.clock),
            }
            .run(&JobContext::none())
            .map(Some),
            Err(err) if err.kind == crate::error::AppErrorKind::Conflict => {
                self.backup_live(plan).map(Some)
            }
            Err(err) => Err(err),
        }
    }

    fn is_in_memory(&self) -> bool {
        self.storage
            .db()
            .path()
            .is_none_or(|p| p.is_empty() || p == ":memory:")
    }

    /// Export straight from the live collection (on the caller's thread, under its lock).
    pub(super) fn backup_live(&mut self, plan: Plan) -> Result<PathBuf> {
        let build = Scratch::named(&plan.folder, "build", ".colpkg");
        let job = JobContext::none();
        self.export_colpkg(&build.path, false, false, &job)?;
        plan.finish(build, &job, &mut |_| Hook::Continue)
    }

    /// The part of a backup that is decided from the backup folder alone: the folder guard, the
    /// due check (identical to the old `maybe_backup`) and the new file's stamp.
    pub(super) fn plan_backup(
        &self,
        folder: &Path,
        force: bool,
        limits: BackupLimits,
        wait: bool,
    ) -> Result<Option<Plan>> {
        std::fs::create_dir_all(folder)?;
        let Some(guard) = FolderGuard::acquire(folder, wait) else {
            return Ok(None);
        };
        let now = self.now_secs();
        let modified = self.storage.modified()?;
        let existing = list_backups(folder)?;
        // One made while the clock was ahead says nothing about now (Anki skips those too).
        let newest = existing.iter().find(|b| b.created.0 <= now.0);
        if !force && let Some(newest) = newest {
            let interval = i64::from(limits.minimum_interval_mins) * 60;
            let too_soon = now.0 - newest.created.0 < interval;
            // The collection's stamp at the last backup, compared for equality as Anki does
            // (`changed_since_last_backup`): the order says nothing once the clock was corrected.
            // Only while that file is there: a job can fail after its snapshot. A new session has
            // no stamp yet and goes by the files.
            let unchanged = match self.state.last_backup {
                Some(last) => {
                    last.modified == modified
                        && existing.iter().any(|b| {
                            (last.stamp.0..last.stamp.0 + STAMP_TRIES).contains(&b.created.0)
                        })
                }
                None => modified.0.div_euclid(1000) < newest.created.0,
            };
            if too_soon || unchanged {
                return Ok(None);
            }
        }
        // A backup is going to happen: clear what an earlier crashed one left behind.
        sweep_stale(folder, now);
        if !self.is_in_memory()
            && let Some(dir) = self
                .paths
                .collection
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
        {
            sweep_stale(dir, now);
        }
        let mut stamp = now;
        // Two forced backups in the same second must not overwrite each other.
        while existing.iter().any(|b| b.created == stamp) {
            stamp.0 += 1;
        }
        Ok(Some(Plan {
            _guard: guard,
            folder: folder.to_path_buf(),
            stamp,
            now,
            modified,
            thin: Some(limits),
        }))
    }

    /// Checkpoints the WAL and copies the collection through SQLite (never a second descriptor on
    /// the live file, STORAGE-FD-LOCKS) to a dot-file beside it.
    fn take_snapshot(&mut self) -> Result<Scratch> {
        if self.is_in_memory() {
            return Err(AppError::invalid_input(
                "an in-memory collection has no file to snapshot",
            ));
        }
        // Refuses inside a transaction; `Conflict` when the checkpoint stays busy.
        self.storage.checkpoint_truncate()?;
        let dir = self
            .paths
            .collection
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let snapshot = Scratch::named(dir, "snap", ".db");
        #[cfg(test)]
        let copy_began = std::time::Instant::now();
        // `create_new`: an existing file or a planted symlink is never reused.
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&snapshot.path)?;
        self.storage.copy_to(&snapshot.path)?;
        #[cfg(test)]
        crate::storage::checkpointer_trace::update(|t| t.copy = copy_began.elapsed());
        Ok(snapshot)
    }
}
