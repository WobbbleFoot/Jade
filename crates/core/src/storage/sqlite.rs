//! Opening and closing the SQLite connection (ADR-0002, ADR-0008, ANALYSIS §3.1).
//!
//! Every connection gets the Unicode-aware `unicase` collation and the session pragmas before any
//! statement touches the schema. Transactions are explicit (`begin_trx` / `commit_trx` /
//! `rollback_trx`) so `Collection::transact` (P01.10) can wrap whole operations.

use std::cmp::Ordering;
use std::path::{Path, PathBuf};

use rusqlite::config::DbConfig;
use rusqlite::{Connection, ErrorCode, OpenFlags};
use unicase::UniCase;

use super::checkpointer::{
    Checkpointer, JOURNAL_SIZE_LIMIT_BYTES, Policy, WAL_AUTOCHECKPOINT_PAGES, committed_frames,
};
use super::{APP_SCHEMA_VERSION, SqliteStorage};
use crate::error::{AppError, Result};
use crate::time::Clock;

/// Name of the case-insensitive collation Anki registers (ANALYSIS §3.1).
pub(crate) const UNICASE_COLLATION: &str = "unicase";

/// Page cache size: negative = KiB, so 40 MiB (Anki uses the same value).
const CACHE_SIZE_KIB: i64 = -40 * 1024;

/// `checkpoint_truncate`: busy timeout per attempt, attempts, and pause between them (worst case
/// about 0.3 s under the collection lock for the attempts; pausing our own checkpointer before
/// them can add up to `PAUSE_WAIT`, 2 s, when a pass in flight does not end on its interrupt).
const CHECKPOINT_BUSY_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(50);
const CHECKPOINT_ATTEMPTS: u32 = 4;
const CHECKPOINT_RETRY_PAUSE: std::time::Duration = std::time::Duration::from_millis(25);

/// Unicode case-folding comparison, identical to Anki's (`UniCase::new(a).cmp(&UniCase::new(b))`):
/// ASCII is compared case-insensitively, everything else by full Unicode case folding
/// (`'Ä' == 'ä'`, `"straße" == "STRASSE"`).
pub(crate) fn unicase_compare(a: &str, b: &str) -> Ordering {
    UniCase::new(a).cmp(&UniCase::new(b))
}

/// The file the checkpointer watches: the one SQLite opened (`sqlite_path`, `given` when SQLite
/// reports none), absolute and with symlinks resolved, so the thread watches the `-wal` SQLite
/// writes (it lives beside the real file) whatever the cwd does. Resolved first; a path that
/// cannot be resolved (it does not exist yet) is made absolute as it is.
///
/// Unix only resolves: on Windows `canonicalize` returns a `\\?\` verbatim path, a different
/// string for the same file than the one SQLite opened, and SQLite keys its shared wal-index
/// mapping by that string; SQLite's own full path is used there as it is.
pub(super) fn watched_file(sqlite_path: Option<&str>, given: &Path) -> std::path::PathBuf {
    let path = match sqlite_path {
        Some(real) if !real.is_empty() => Path::new(real),
        _ => given,
    };
    #[cfg(unix)]
    if let Ok(real) = std::fs::canonicalize(path) {
        return real;
    }
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf())
}

/// `<path><suffix>`: SQLite's `-wal` and `-journal`.
pub(crate) fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Size of a file, 0 when it does not exist.
fn file_len(path: &Path) -> Result<u64> {
    match std::fs::metadata(path) {
        Ok(meta) => Ok(meta.len()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(0),
        Err(err) => Err(with_reason(err.into(), "unreadable")),
    }
}

/// Adds `details.reason` to an error of opening a collection, unless it has one: `missing`,
/// `damaged`, `inUse`, `newer` (a newer app wrote it) or `unreadable` (the disk or the folder).
pub(crate) fn with_reason(mut err: AppError, reason: &str) -> AppError {
    let details = err.details.get_or_insert_with(|| serde_json::json!({}));
    if let Some(details) = details.as_object_mut() {
        details.entry("reason").or_insert_with(|| reason.into());
    }
    err
}

/// An SQLite error while opening. A busy file or a full disk must not be called damage: the way
/// out of damage is to replace the file.
pub(super) fn open_error(err: rusqlite::Error) -> AppError {
    let reason = match err.sqlite_error_code() {
        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => "inUse",
        Some(
            ErrorCode::CannotOpen
            | ErrorCode::PermissionDenied
            | ErrorCode::ReadOnly
            | ErrorCode::DiskFull
            | ErrorCode::SystemIoFailure
            | ErrorCode::FileLockingProtocolFailed
            | ErrorCode::OutOfMemory,
        ) => "unreadable",
        _ => "damaged",
    };
    with_reason(err.into(), reason)
}

fn missing() -> AppError {
    with_reason(
        AppError::db("the collection file is missing or empty"),
        "missing",
    )
}

impl SqliteStorage {
    /// Opens the collection at `path` and brings its schema up to date; true if this created it,
    /// which an empty or missing file allows only with `create`.
    ///
    /// A refused file keeps every byte, and so do its `-wal` and `-journal`: they may be all that
    /// is left of the user's data. Every error has `details.reason` ([`with_reason`]).
    pub(crate) fn open_collection(
        path: &Path,
        create: bool,
        clock: &dyn Clock,
    ) -> Result<(Self, bool)> {
        let open = || -> Result<(Self, bool)> {
            if file_len(&sidecar(path, "-journal"))? > 0 {
                Self::try_on_a_copy(path, create, clock)?;
            }
            let mut storage = Self::open_checked(path, create)?;
            let created = storage.upgrade_or_create(clock)?;
            storage.start(path)?;
            Ok((storage, created))
        };
        open().map_err(|err| with_reason(err, "damaged"))
    }

    /// SQLite's first read plays a `-journal` back into the file and deletes it, before anything
    /// can tell whether the result is a collection. So that is tried on a copy first.
    fn try_on_a_copy(path: &Path, create: bool, clock: &dyn Clock) -> Result<()> {
        let folder = sidecar(path, &format!(".check-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        let copy = folder.join("collection.db");
        let tried = (|| -> std::io::Result<()> {
            std::fs::create_dir(&folder)?;
            for suffix in ["", "-wal", "-journal"] {
                match std::fs::copy(sidecar(path, suffix), sidecar(&copy, suffix)) {
                    Err(err) if err.kind() != std::io::ErrorKind::NotFound => return Err(err),
                    _ => {}
                }
            }
            Ok(())
        })()
        .map_err(|err| with_reason(err.into(), "unreadable"))
        .and_then(|()| Self::open_checked(&copy, create)?.upgrade_or_create(clock));
        let _ = std::fs::remove_dir_all(&folder);
        tried.map(|_| ())
    }

    /// Opens (creating if missing) the database file and prepares the connection.
    /// Does not upgrade the schema; see `upgrade_or_create`.
    pub(crate) fn open_file(path: &Path) -> Result<Self> {
        let mut storage = Self::open_checked(path, true)?;
        storage.start(path)?;
        Ok(storage)
    }

    /// Opens the file and reads enough to refuse one we can't use, before anything writes to it.
    /// [`SqliteStorage::start`] ends that care.
    fn open_checked(path: &Path, create: bool) -> Result<Self> {
        let wal = sidecar(path, "-wal");
        // Decided without SQLite, which deletes the `-wal` of an empty file.
        if file_len(path)? == 0 && (!create || file_len(&wal)? > 0) {
            return Err(missing());
        }
        let mut flags = OpenFlags::default();
        flags.set(OpenFlags::SQLITE_OPEN_CREATE, create);
        let db = Connection::open_with_flags(path, flags).map_err(open_error)?;
        // Closing the last connection would write a `-wal` left by a crash into the file and
        // delete it.
        db.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, wal.exists())?;
        let storage = Self::register(db)?;
        if storage.supported_version(APP_SCHEMA_VERSION)? > 0 {
            storage.check_col_version()?;
            storage.check_size(path)?;
        } else if !create {
            return Err(missing());
        }
        storage.apply_pragmas().map_err(open_error)?;
        Ok(storage)
    }

    /// With a `-wal`, SQLite takes the size from there and doesn't notice a main file cut short.
    /// The pages it lacks have to be in the `-wal`, which holds at most one per frame. (A file that
    /// lost no more pages than that is not noticed here: it fails when such a page is read.)
    fn check_size(&self, path: &Path) -> Result<()> {
        let number = |pragma: &str| self.db.query_row(pragma, [], |r| r.get::<_, i64>(0));
        let pages = number("PRAGMA page_count").map_err(open_error)?;
        let page_size = number("PRAGMA page_size").map_err(open_error)?;
        // Before the file's size: a checkpoint in between only makes the file longer.
        let frames = committed_frames(&self.db).map_err(open_error)?.max(0);
        let in_file = i64::try_from(file_len(path)?).unwrap_or(i64::MAX) / page_size.max(1);
        // One to spare: SQLite never writes the page that holds its lock bytes, at 1 GiB.
        if pages > in_file.saturating_add(frames).saturating_add(1) {
            return Err(AppError::db(format!(
                "the collection file is cut short: {in_file} of {pages} pages"
            )));
        }
        Ok(())
    }

    /// The collection is open: closing checkpoints again, and the background PASSIVE checkpointer
    /// starts (PERF-CHECKPOINT). `close` and dropping the storage stop and join it.
    fn start(&mut self, path: &Path) -> Result<()> {
        self.db
            .set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, false)?;
        let file = watched_file(self.db.path(), path);
        self.checkpointer = Checkpointer::spawn(file, Policy::default());
        Ok(())
    }

    /// A fresh in-memory database, prepared like a file connection (tests).
    pub(crate) fn open_in_memory() -> Result<Self> {
        let storage = Self::register(Connection::open_in_memory()?)?;
        storage.apply_pragmas()?;
        Ok(storage)
    }

    /// Registers the collation and our SQL functions.
    fn register(db: Connection) -> Result<Self> {
        db.create_collation(UNICASE_COLLATION, unicase_compare)?;
        // Search functions (`regexp`, `strip_combining`, `field_at_index`, …; P06.02).
        crate::search::register_search_functions(&db)?;
        // `extract_fsrs_retrievability` for `prop:r` and retrievability orders (P04.04).
        crate::scheduler::fsrs::retrievability::register_sql_functions(&db)?;
        Ok(Self {
            checkpointer: None,
            db,
            recorder: std::cell::RefCell::new(None),
        })
    }

    /// The session pragmas (ADR-0008). `journal_mode` writes to a file not yet in WAL mode.
    fn apply_pragmas(&self) -> rusqlite::Result<()> {
        let db = &self.db;
        // `journal_mode` reports the resulting mode; in-memory databases stay "memory".
        let _mode: String =
            db.pragma_update_and_check(None, "journal_mode", "wal", |row| row.get(0))?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.pragma_update(None, "foreign_keys", true)?;
        db.pragma_update(None, "temp_store", "MEMORY")?;
        db.pragma_update(None, "cache_size", CACHE_SIZE_KIB)?;
        // A commit never checkpoints in normal use: the background checkpointer flushes the WAL
        // long before this backstop, and a big write that outruns it is still bounded. Keep the
        // file from staying huge once a checkpoint has caught up (PERF-CHECKPOINT).
        db.pragma_update(None, "wal_autocheckpoint", WAL_AUTOCHECKPOINT_PAGES)?;
        db.pragma_update(None, "journal_size_limit", JOURNAL_SIZE_LIMIT_BYTES)
    }

    /// Trace: the WAL counters of this file (tests and benches).
    #[cfg(test)]
    pub(crate) fn trace_wal_frames(&self) -> Option<super::checkpointer::WalFrames> {
        self.db
            .path()
            .and_then(|path| super::checkpointer::wal_frames(Path::new(path)))
    }

    /// Trace: what the pause found, filled into the backup trace.
    #[cfg(test)]
    fn trace_pause(
        &self,
        pause: Option<&super::checkpointer::Pause>,
        before: Option<super::checkpointer::WalFrames>,
        waited: std::time::Duration,
    ) {
        let frames_after = self.trace_wal_frames();
        let shared = self.checkpointer.as_ref().map(Checkpointer::shared_arc);
        super::checkpointer::trace::update(|t| {
            t.pause = pause
                .map(super::checkpointer::Pause::report)
                .unwrap_or_default();
            t.pause.waited = waited;
            t.frames_before_pause = before;
            t.frames_after_pause = frames_after;
            if let Some(shared) = shared {
                t.passes = shared.pass_log();
                t.interrupts_sent_total = shared.interrupts_sent();
            }
        });
    }

    /// Trace: passes the checkpointer thread has started (the answer probe counts them).
    #[cfg(test)]
    pub(crate) fn trace_passes_started(&self) -> u32 {
        self.checkpointer
            .as_ref()
            .map_or(0, |c| c.shared_arc().passes_started())
    }

    /// Stops the checkpointer thread (the perf probe's "before" baseline).
    #[cfg(test)]
    pub(crate) fn stop_checkpointer_for_bench(&mut self) {
        if let Some(mut checkpointer) = self.checkpointer.take() {
            checkpointer.stop();
        }
    }

    /// The raw connection, for the table files in `storage/`. Writes must go through the row
    /// helpers in `rows.rs` (undo recording, P01.10).
    pub(crate) fn db(&self) -> &Connection {
        &self.db
    }

    /// Starts a write transaction (takes the write lock immediately).
    pub(crate) fn begin_trx(&self) -> Result<()> {
        self.db.execute_batch("BEGIN IMMEDIATE")?;
        Ok(())
    }

    /// Commits the open transaction.
    pub(crate) fn commit_trx(&self) -> Result<()> {
        self.db.execute_batch("COMMIT")?;
        Ok(())
    }

    /// Rolls back the open transaction (no-op if none is open).
    pub(crate) fn rollback_trx(&self) -> Result<()> {
        if !self.db.is_autocommit() {
            self.db.execute_batch("ROLLBACK")?;
        }
        Ok(())
    }

    /// Runs `f` in one transaction: committed on `Ok`, rolled back on `Err`.
    pub(crate) fn in_trx<T>(&self, f: impl FnOnce(&Self) -> Result<T>) -> Result<T> {
        self.begin_trx()?;
        match f(self) {
            Ok(value) => {
                self.commit_trx()?;
                Ok(value)
            }
            Err(err) => {
                // The original error matters more than a failed rollback.
                let _ = self.rollback_trx();
                Err(err)
            }
        }
    }

    /// Flushes the whole WAL into the main file and truncates it (`TRUNCATE` checkpoint), so
    /// the main file alone is a complete, consistent collection: safe to copy (Anki's
    /// `checkpoint`, `rslib/src/storage/sqlite.rs:561-575`; PERF-BACKUP).
    ///
    /// Refused inside a transaction. A checkpoint blocked by another connection's reader or
    /// writer is retried a few times with a short busy timeout (the caller holds the collection
    /// lock, so this must stay bounded) and then fails with `Conflict`,
    /// `details.reason = "checkpointBusy"`.
    pub(crate) fn checkpoint_truncate(&self) -> Result<()> {
        self.checkpoint_truncate_counted().map(|_| ())
    }

    /// [`SqliteStorage::checkpoint_truncate`], returning how many attempts it needed (tests
    /// assert a backup never has to retry).
    pub(crate) fn checkpoint_truncate_counted(&self) -> Result<u32> {
        if !self.db.is_autocommit() {
            return Err(
                AppError::conflict("cannot checkpoint while a transaction is open")
                    .with_details(serde_json::json!({ "reason": "transactionOpen" })),
            );
        }
        #[cfg(test)]
        let frames_before = self.trace_wal_frames();
        #[cfg(test)]
        let pause_began = std::time::Instant::now();
        // Our own background pass must not hold the checkpoint lock against this one: pause the
        // thread until this function returns, on every path. The named binding is load-bearing:
        // `let _ = ...` would drop the guard (and resume the thread) at once.
        #[cfg_attr(not(test), allow(unused_variables))]
        let pause = self.checkpointer.as_ref().map(Checkpointer::pause);
        #[cfg(test)]
        self.trace_pause(pause.as_ref(), frames_before, pause_began.elapsed());
        #[cfg(test)]
        let truncate_began = std::time::Instant::now();
        let previous: i64 = self
            .db
            .query_row("PRAGMA busy_timeout", [], |row| row.get(0))?;
        self.db.busy_timeout(CHECKPOINT_BUSY_TIMEOUT)?;
        let mut busy = 1;
        let mut outcome = Ok(());
        let mut attempts = 0;
        for attempt in 0..CHECKPOINT_ATTEMPTS {
            attempts = attempt + 1;
            if attempt > 0 {
                std::thread::sleep(CHECKPOINT_RETRY_PAUSE);
            }
            match self
                .db
                .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
                    row.get::<_, i64>(0)
                }) {
                Ok(0) => {
                    busy = 0;
                    break;
                }
                Ok(_) => {}
                Err(err) => {
                    outcome = Err(AppError::from(err));
                    break;
                }
            }
        }
        #[cfg(test)]
        super::checkpointer::trace::update(|t| {
            t.truncate = truncate_began.elapsed();
            t.attempts = attempts;
        });
        // Put the session's timeout back before reporting anything.
        let previous = u64::try_from(previous).unwrap_or(0);
        self.db
            .busy_timeout(std::time::Duration::from_millis(previous))?;
        outcome?;
        if busy != 0 {
            return Err(AppError::conflict(
                "the collection is busy; the WAL could not be checkpointed",
            )
            .with_details(serde_json::json!({ "reason": "checkpointBusy" })));
        }
        Ok(attempts)
    }

    /// Copies the open collection, WAL pages included, into `dst` (an existing empty file the
    /// caller created) with SQLite's online backup API, in one read transaction (STORAGE-FD-LOCKS).
    ///
    /// Never read the live file with `std::fs` instead: closing that descriptor drops every POSIX
    /// lock the process holds on the file, and in WAL mode SQLite never re-takes its SHARED lock,
    /// so another process could then checkpoint and delete `-wal`/`-shm` under us
    /// (sqlite.org/howtocorrupt.html §2.2). Refused inside a transaction (`Conflict`,
    /// `transactionOpen`: the copy would carry uncommitted rows); `Conflict`, `checkpointBusy`
    /// when SQLite cannot take the locks it needs now. A full disk or an unwritable `dst` is named
    /// in `details.cause` (`diskFull`, `notWritable`).
    pub(crate) fn copy_to(&self, dst: &Path) -> Result<()> {
        if !self.db.is_autocommit() {
            return Err(AppError::conflict(
                "cannot copy the collection while a transaction is open",
            )
            .with_details(serde_json::json!({ "reason": "transactionOpen" })));
        }
        // No CREATE (the caller made the file with `create_new`) and no URI parsing of the path.
        let mut target = Connection::open_with_flags(
            dst,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        // A scratch copy: if we crash mid-copy nobody reads it, so skip the fsyncs.
        target.pragma_update(None, "synchronous", "OFF")?;
        let step = rusqlite::backup::Backup::new(&self.db, &mut target)
            .and_then(|backup| backup.step(-1))
            .map_err(copy_failed)?;
        if step != rusqlite::backup::StepResult::Done {
            return Err(
                AppError::conflict("the collection is busy; it could not be copied")
                    .with_details(serde_json::json!({ "reason": "checkpointBusy" })),
            );
        }
        target.close().map_err(|(_, err)| copy_failed(err))
    }

    /// Flushes the WAL into the main file (`FULL` checkpoint, ADR-0008) and closes.
    ///
    /// The checkpointer thread is stopped and joined first, so nothing else touches the file
    /// while the final checkpoint runs (and, on Windows, no handle outlives the close).
    pub(crate) fn close(mut self) -> Result<()> {
        if let Some(mut checkpointer) = self.checkpointer.take() {
            checkpointer.stop();
        }
        let busy: i64 = self
            .db
            .query_row("PRAGMA wal_checkpoint(FULL)", [], |row| row.get(0))?;
        if busy != 0 {
            return Err(with_reason(
                AppError::db("WAL checkpoint could not complete (database busy)"),
                "inUse",
            ));
        }
        self.db.close().map_err(|(_, err)| AppError::from(err))
    }

    /// Closes and leaves the files as they are: the `-wal` is neither written into the main file
    /// nor deleted.
    pub(crate) fn close_without_checkpoint(mut self) -> Result<()> {
        if let Some(mut checkpointer) = self.checkpointer.take() {
            checkpointer.stop();
        }
        self.db
            .set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)?;
        self.db.close().map_err(|(_, err)| AppError::from(err))
    }
}

/// An error of [`SqliteStorage::copy_to`], with the causes the user can do something about.
fn copy_failed(err: rusqlite::Error) -> AppError {
    let cause = match err.sqlite_error_code() {
        Some(ErrorCode::DiskFull) => "diskFull",
        Some(ErrorCode::ReadOnly | ErrorCode::CannotOpen | ErrorCode::PermissionDenied) => {
            "notWritable"
        }
        _ => return err.into(),
    };
    AppError::from(err).with_details(serde_json::json!({ "cause": cause }))
}

impl From<rusqlite::Error> for AppError {
    /// Constraint violations (e.g. a unicase name clash) are `Conflict`, a missing row is
    /// `NotFound`, everything else is `Db`; a full disk is named in `details.cause` (`diskFull`).
    /// Messages carry SQLite's text, never bound values.
    fn from(err: rusqlite::Error) -> Self {
        match &err {
            rusqlite::Error::SqliteFailure(failure, _)
                if failure.code == ErrorCode::ConstraintViolation =>
            {
                AppError::conflict(err.to_string())
            }
            rusqlite::Error::QueryReturnedNoRows => AppError::not_found(err.to_string()),
            _ if err.sqlite_error_code() == Some(ErrorCode::DiskFull) => {
                AppError::db(err.to_string())
                    .with_details(serde_json::json!({ "cause": "diskFull" }))
            }
            _ => AppError::db(err.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    /// WIRE-R-CS: a freshly opened collection can call `extract_fsrs_retrievability`.
    #[test]
    fn retrievability_function_is_registered_on_open() {
        let col =
            crate::Collection::new_in_memory(crate::time::FixedClock::at_secs(1_000_000)).unwrap();
        let db = col.storage.db();
        let r: Option<f64> = db
            .query_row(
                "SELECT extract_fsrs_retrievability(?1, 0, 10, 0, 1000000, 1000000)",
                [r#"{"s":10.0,"d":5.0,"lrt":136000}"#],
                |row| row.get(0),
            )
            .unwrap();
        let r = r.unwrap();
        assert!(r > 0.0 && r < 1.0, "{r}");
        let none: Option<f64> = db
            .query_row(
                "SELECT extract_fsrs_retrievability(NULL, 0, 10, 0, 1000000, 1000000)",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(none, None);
    }

    use super::*;
    use crate::error::AppErrorKind;

    /// A copy that runs out of disk space says so (CHECK-DB-BACKUP).
    #[test]
    fn a_failed_copy_names_a_full_disk() {
        let failure = |code| {
            copy_failed(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(code),
                None,
            ))
        };
        let full = failure(rusqlite::ffi::SQLITE_FULL);
        assert_eq!(full.kind, AppErrorKind::Db);
        assert_eq!(
            full.details,
            Some(serde_json::json!({ "cause": "diskFull" }))
        );
        assert_eq!(failure(rusqlite::ffi::SQLITE_IOERR).details, None);
    }

    fn conn() -> SqliteStorage {
        SqliteStorage::open_in_memory().unwrap()
    }

    fn eq_unicase(db: &SqliteStorage, a: &str, b: &str) -> bool {
        db.db()
            .query_row("SELECT ?1 = ?2 COLLATE unicase", [a, b], |row| row.get(0))
            .unwrap()
    }

    // ANALYSIS §3.1: unicase must be Unicode-aware, not ASCII-only.
    #[test]
    fn unicase_collation_matches_non_ascii_case_variants() {
        let db = conn();
        assert!(eq_unicase(&db, "Ä", "ä"));
        assert!(eq_unicase(&db, "Ärger::Übung", "ärger::übung"));
        assert!(eq_unicase(&db, "ΣΊΣΥΦΟΣ", "σίσυφος"));
        assert!(eq_unicase(&db, "straße", "STRASSE"));
        assert!(eq_unicase(&db, "Default", "DEFAULT"));
        assert!(!eq_unicase(&db, "a", "á"));
    }

    #[test]
    fn unicase_collation_orders_case_insensitively() {
        let db = conn();
        let less: bool = db
            .db()
            .query_row("SELECT 'apple' < 'Banana' COLLATE unicase", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert!(less, "binary order would put 'B' first");
        assert_eq!(unicase_compare("é", "É"), Ordering::Equal);
        assert_eq!(unicase_compare("a", "B"), Ordering::Less);
    }

    #[test]
    fn constraint_violations_map_to_conflict_and_missing_rows_to_not_found() {
        let db = conn();
        db.db()
            .execute_batch("CREATE TABLE t (name text PRIMARY KEY COLLATE unicase)")
            .unwrap();
        db.db().execute("INSERT INTO t VALUES ('Ä')", []).unwrap();
        let err = AppError::from(
            db.db()
                .execute("INSERT INTO t VALUES ('ä')", [])
                .unwrap_err(),
        );
        assert_eq!(err.kind, AppErrorKind::Conflict);
        let err = AppError::from(
            db.db()
                .query_row("SELECT name FROM t WHERE 0", [], |r| r.get::<_, String>(0))
                .unwrap_err(),
        );
        assert_eq!(err.kind, AppErrorKind::NotFound);
        let err = AppError::from(db.db().execute_batch("SELEC nonsense").unwrap_err());
        assert_eq!(err.kind, AppErrorKind::Db);
    }

    #[test]
    fn in_trx_rolls_back_on_error_and_commits_on_ok() {
        let db = conn();
        db.db().execute_batch("CREATE TABLE t (x integer)").unwrap();
        let failed: Result<()> = db.in_trx(|s| {
            s.db().execute("INSERT INTO t VALUES (1)", [])?;
            Err(AppError::internal("boom"))
        });
        assert!(failed.is_err());
        db.in_trx(|s| Ok(s.db().execute("INSERT INTO t VALUES (2)", [])?))
            .unwrap();
        let rows: Vec<i64> = db
            .db()
            .prepare("SELECT x FROM t")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap();
        assert_eq!(rows, vec![2]);
        assert!(db.db().is_autocommit());
    }

    fn reason(err: &AppError) -> &str {
        let details = err.details.as_ref();
        details.and_then(|d| d["reason"].as_str()).unwrap_or("")
    }

    #[test]
    fn a_busy_file_or_a_full_disk_is_not_called_damage() {
        use rusqlite::ffi;
        let full = rusqlite::Error::SqliteFailure(ffi::Error::new(ffi::SQLITE_FULL), None);
        let details = AppError::from(full).details;
        assert_eq!(details, Some(serde_json::json!({ "cause": "diskFull" })));
        for (code, expected) in [
            (ffi::SQLITE_LOCKED, "inUse"),
            (ffi::SQLITE_FULL, "unreadable"),
            (ffi::SQLITE_READONLY, "unreadable"),
            (ffi::SQLITE_CANTOPEN, "unreadable"),
            (ffi::SQLITE_IOERR, "unreadable"),
            (ffi::SQLITE_NOTADB, "damaged"),
            (ffi::SQLITE_CORRUPT, "damaged"),
        ] {
            let err = rusqlite::Error::SqliteFailure(ffi::Error::new(code), None);
            assert_eq!(reason(&open_error(err)), expected, "{code}");
        }

        // Another program is writing: reading works, our own write transaction does not.
        let path = std::env::temp_dir().join(format!("jade-busy-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let clock = crate::time::FixedClock::at_secs(1_000_000);
        let (storage, created) = SqliteStorage::open_collection(&path, true, &clock).unwrap();
        assert!(created);
        storage.begin_trx().unwrap();
        let second = SqliteStorage::open_checked(&path, false).unwrap();
        second.db.busy_timeout(std::time::Duration::ZERO).unwrap();
        let err = second.upgrade_or_create(&clock).unwrap_err();
        assert_eq!(reason(&err), "inUse", "{}", err.message);
        drop((second, storage));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn every_step_of_an_open_names_a_busy_file() {
        let path = std::env::temp_dir().join(format!("jade-steps-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let clock = crate::time::FixedClock::at_secs(1_000_000);
        let (storage, _) = SqliteStorage::open_collection(&path, true, &clock).unwrap();
        storage.close().unwrap();
        let other = Connection::open(&path).unwrap();
        other
            .pragma_update_and_check(None, "journal_mode", "delete", |_| Ok(()))
            .unwrap();
        other.execute_batch("BEGIN EXCLUSIVE").unwrap();
        let storage = SqliteStorage::register(Connection::open(&path).unwrap()).unwrap();
        storage.db.busy_timeout(std::time::Duration::ZERO).unwrap();
        let steps = [
            (
                "version",
                storage.supported_version(APP_SCHEMA_VERSION).map(|_| ()),
            ),
            ("app_meta", storage.get_meta("schemaVersion").map(|_| ())),
            ("other tables", storage.has_foreign_tables().map(|_| ())),
            ("col row", storage.check_col_version()),
            (
                "default deck",
                storage.ensure_default_deck(clock.now_secs()),
            ),
        ];
        let wrong: Vec<_> = steps
            .iter()
            .filter(|(_, result)| result.as_ref().map_err(reason) != Err("inUse"))
            .collect();
        drop((storage, other));
        let _ = std::fs::remove_file(&path);
        assert!(wrong.is_empty(), "{wrong:?}");
    }

    #[test]
    fn a_disk_that_fills_up_while_creating_is_named() {
        let clock = crate::time::FixedClock::at_secs(1_000_000);
        let mut wrong = Vec::new();
        for pages in 1.. {
            let storage = SqliteStorage::open_in_memory().unwrap();
            storage
                .db
                .query_row(&format!("PRAGMA max_page_count = {pages}"), [], |_| Ok(()))
                .unwrap();
            match storage.upgrade_or_create(&clock) {
                Ok(_) => {
                    assert!(pages > 10, "the limit never applied");
                    break;
                }
                Err(err) if reason(&err) != "unreadable" => wrong.push((pages, err)),
                Err(_) => {}
            }
        }
        assert!(wrong.is_empty(), "{wrong:?}");
    }
}
