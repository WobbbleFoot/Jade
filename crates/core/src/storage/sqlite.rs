//! Opening and closing the SQLite connection (ADR-0002, ADR-0008, ANALYSIS §3.1).
//!
//! Every connection gets the Unicode-aware `unicase` collation and the session pragmas before any
//! statement touches the schema. Transactions are explicit (`begin_trx` / `commit_trx` /
//! `rollback_trx`) so `Collection::transact` (P01.10) can wrap whole operations.

use std::cmp::Ordering;
use std::path::Path;

use rusqlite::{Connection, ErrorCode};
use unicase::UniCase;

use super::SqliteStorage;
use super::checkpointer::{
    Checkpointer, JOURNAL_SIZE_LIMIT_BYTES, Policy, WAL_AUTOCHECKPOINT_PAGES,
};
use crate::error::{AppError, Result};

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

impl SqliteStorage {
    /// Opens (creating if missing) the database file and prepares the connection.
    /// Does not touch the schema; see `upgrade_or_create`.
    ///
    /// A file-backed collection also starts its background PASSIVE checkpointer (PERF-CHECKPOINT);
    /// it is stopped and joined by `close` and by dropping the storage.
    pub(crate) fn open_file(path: &Path) -> Result<Self> {
        let mut storage = Self::prepare(Connection::open(path)?)?;
        let file = watched_file(storage.db.path(), path);
        storage.checkpointer = Checkpointer::spawn(file, Policy::default());
        Ok(storage)
    }

    /// A fresh in-memory database, prepared like a file connection (tests).
    pub(crate) fn open_in_memory() -> Result<Self> {
        Self::prepare(Connection::open_in_memory()?)
    }

    /// Registers the collation and applies the session pragmas (ADR-0008).
    fn prepare(db: Connection) -> Result<Self> {
        db.create_collation(UNICASE_COLLATION, unicase_compare)?;
        // Search functions (`regexp`, `strip_combining`, `field_at_index`, …; P06.02).
        crate::search::register_search_functions(&db)?;
        // `extract_fsrs_retrievability` for `prop:r` and retrievability orders (P04.04).
        crate::scheduler::fsrs::retrievability::register_sql_functions(&db)?;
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
        db.pragma_update(None, "journal_size_limit", JOURNAL_SIZE_LIMIT_BYTES)?;
        Ok(Self {
            checkpointer: None,
            db,
            recorder: std::cell::RefCell::new(None),
        })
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
            return Err(AppError::db(
                "WAL checkpoint could not complete (database busy)",
            ));
        }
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
    /// `NotFound`, everything else is `Db`. Messages carry SQLite's text, never bound values.
    fn from(err: rusqlite::Error) -> Self {
        match &err {
            rusqlite::Error::SqliteFailure(failure, _)
                if failure.code == ErrorCode::ConstraintViolation =>
            {
                AppError::conflict(err.to_string())
            }
            rusqlite::Error::QueryReturnedNoRows => AppError::not_found(err.to_string()),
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
}
