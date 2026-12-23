//! The background WAL checkpointer (PERF-CHECKPOINT, ADR-0008).
//!
//! Audit §2.3: SQLite's default autocheckpoint ran a PASSIVE checkpoint inside the COMMIT of an
//! answer (56-67 ms every ~65 answers, 0.5-1.9 s after a big write). Now a commit never
//! checkpoints in normal use (`wal_autocheckpoint` is only a 10 000-page backstop) and this
//! thread flushes the WAL off the answer path:
//!
//! - It polls `<db>-wal` every [`Policy::poll`] and decides on the file's length and mtime, plus
//!   the committed backlog when a rule needs it (asked on a private connection, never the
//!   collection's, so no contention with the collection lock). It never opens `-wal`, `-shm` or
//!   the database with `std::fs` (see [`probe`]); `stat` opens nothing. On a small WAL already
//!   flushed the backlog probe backs off from 0.5 s to one every 30 s (a file past `size_bytes`
//!   is probed every poll, for the size rule), and a backup's pause or a stop interrupts a probe
//!   like a pass (see [`probe`]).
//! - A pass runs when the WAL file is larger than a reset leaves behind (`size_bytes`, the
//!   `journal_size_limit`) AND at least [`MIN_BACKLOG_FRAMES`] committed frames are waiting, or
//!   when it changed and has been quiet for [`Policy::idle`]. An unchanged WAL (same length and
//!   mtime) is not checkpointed twice unless its backlog shows frames waiting (a coarse mtime can
//!   hide a commit). A PASSIVE pass leaves the file at its high-water length, so length alone
//!   cannot say "there is work"; mtime and the backlog can.
//! - The backlog test matters for one huge transaction (an import): its frames reach the WAL
//!   file while it runs, but only a COMMIT makes them count. A pass started in the middle can
//!   only cover what was committed before (46 frames in the measured case), yet it holds the
//!   checkpoint lock, and the transaction's own COMMIT then skips its backstop autocheckpoint, so
//!   the whole WAL is left for a backup's TRUNCATE under the collection lock (PERF-CHECKPOINT R2:
//!   408-692 ms for 55 MiB). With the test, no pass starts there and the COMMIT flushes itself.
//!   The backlog is read through SQLite ([`probe`], a `NOOP` checkpoint); any failure to
//!   read it falls back to the size rule alone. Known limit: a legitimate pass (a real backlog)
//!   running at the moment of a huge COMMIT still makes it skip the backstop, and that flush
//!   lands under a backup's lock again; BACKUP-FLUSH-OUTSIDE-LOCK is the follow-up for that.
//! - A pass opens its own short-lived connection and runs `wal_checkpoint(PASSIVE)`: it never
//!   waits for a reader or the writer, and a reader that pins the tail only leaves that part for
//!   the next pass. Busy results and errors are ignored (retried after [`Policy::retry_pause`]);
//!   nothing here can fail a user operation or panic.
//! - A backup pauses the thread (see [`Pause`]): `checkpoint_truncate` interrupts a pass in
//!   flight through its connection's interrupt handle, waits (bounded) for it to return, runs
//!   its TRUNCATE, and resumes the thread on every path. A multi-second pass after a huge write
//!   would otherwise make the backup's bounded TRUNCATE fail with `checkpointBusy`. An
//!   interrupted pass keeps nothing: `nBackfill` only advances when a pass finishes (SQLite
//!   `walCheckpoint`), so the next checkpoint copies those pages again.
//! - A full sync upload does not checkpoint at all: it copies the collection, WAL pages
//!   included, with SQLite's backup API (`SqliteStorage::copy_to`, STORAGE-FD-LOCKS), which
//!   needs only a read transaction, so a pass in flight cannot make it fail.
//! - `SqliteStorage::close` and `Drop` stop and join the thread (a stop interrupts a pass in
//!   flight like a pause does, and a `Condvar` wakes the thread at once) before the final `FULL`
//!   checkpoint and before the connection closes, so no handle outlives the collection (Windows
//!   cannot delete a file with an open handle).
//!
//! Only `Instant` times anything; the WAL's mtime is read from the file system as a change
//! signature, never compared with the wall clock.

use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime};

use rusqlite::{Connection, InterruptHandle, OpenFlags};

use crate::error::{AppError, Result};

/// `wal_autocheckpoint` in pages. SQLite's default is 1000, which put a checkpoint inside commits;
/// this is only a backstop for a write that outruns the checkpointer (about 41 MiB of WAL).
pub(crate) const WAL_AUTOCHECKPOINT_PAGES: i64 = 10_000;

/// `journal_size_limit` in bytes: after a checkpoint has caught up, the next write restarts the
/// WAL and the file is truncated to this, so one big import does not leave a huge file behind.
pub(crate) const JOURNAL_SIZE_LIMIT_BYTES: i64 = 4 * 1024 * 1024;

/// Committed frames that must be waiting before the size rule fires. One 4 KiB page is a
/// 4120-byte WAL frame, so 1000 frames is about the 4 MiB `size_bytes`: less than a reset leaves
/// behind is not worth a pass. In the R2 traces the pointless mid-transaction pass saw 46
/// committed frames while the WAL file held 14 129; a real backlog of an outrunning writer is
/// in the thousands.
pub(crate) const MIN_BACKLOG_FRAMES: u32 = 1_000;

/// Timing and size rules of the checkpointer thread.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Policy {
    /// How often the WAL file is looked at.
    pub(crate) poll: Duration,
    /// Quiet time after the last WAL change before a pass runs.
    pub(crate) idle: Duration,
    /// A WAL file larger than this (a reset keeps at most `journal_size_limit`) is flushed at
    /// once, idle or not.
    pub(crate) size_bytes: u64,
    /// The size rule also needs this many committed frames waiting ([`MIN_BACKLOG_FRAMES`]); when
    /// the backlog cannot be read the size rule alone applies. 0 = the round-1 rule.
    pub(crate) min_backlog_frames: u32,
    /// Minimum wait before trying again after a pass that did not finish (a pinned reader).
    pub(crate) retry_pause: Duration,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            poll: Duration::from_millis(500),
            idle: Duration::from_secs(2),
            size_bytes: u64::try_from(JOURNAL_SIZE_LIMIT_BYTES).unwrap_or(4 * 1024 * 1024),
            min_backlog_frames: MIN_BACKLOG_FRAMES,
            retry_pause: Duration::from_secs(2),
        }
    }
}

/// What the WAL file looks like: any commit changes the mtime, even when the file is reused in
/// place at the same length.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WalSig {
    pub(crate) len: u64,
    pub(crate) modified: Option<SystemTime>,
}

/// The result of one `wal_checkpoint(PASSIVE)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Pass {
    /// 1 if a lock stopped the checkpoint (never for PASSIVE; kept to report what SQLite said).
    pub(crate) busy: i64,
    /// Frames in the WAL (-1 when the database is not in WAL mode).
    pub(crate) log: i64,
    /// Frames now in the main file.
    pub(crate) checkpointed: i64,
}

impl Pass {
    /// Every frame reached the main file (nothing pinned by a reader).
    pub(crate) fn complete(&self) -> bool {
        self.busy == 0 && self.checkpointed >= self.log
    }
}

/// `<db>-wal`.
fn wal_path(db: &Path) -> PathBuf {
    let mut name = db.as_os_str().to_os_string();
    name.push("-wal");
    PathBuf::from(name)
}

/// Length and mtime of the WAL, `None` when it does not exist.
pub(crate) fn wal_signature(db: &Path) -> Option<WalSig> {
    let meta = std::fs::metadata(wal_path(db)).ok()?;
    Some(WalSig {
        len: meta.len(),
        modified: meta.modified().ok(),
    })
}

/// Tests: committed frames not yet written back to the main file (`mxFrame - nBackfill`), from
/// one [`probe`] made without the thread's registration. `None` when the counters are unknown.
#[cfg(test)]
pub(crate) fn wal_backlog(db: &Path) -> Option<u32> {
    probe(db, None).backlog()
}

/// What one backlog probe found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Probe {
    /// The wal-index counters.
    Counters {
        /// `mxFrame`: frames in the WAL.
        frames: u32,
        /// `nBackfill`: frames already in the main file.
        backfilled: u32,
    },
    /// The counters could not be read: the database cannot be opened, the checkpoint erred or was
    /// busy, or the database is not in WAL mode (SQLite reports -1 for both: unknown, not
    /// "nothing waiting").
    Unknown,
    /// A pause or a stop refused the probe or interrupted it: the poll does nothing.
    Paused,
}

impl Probe {
    /// Committed frames waiting; `None` unless the counters were read.
    fn backlog(self) -> Option<u32> {
        match self {
            Self::Counters { frames, backfilled } => frames.checked_sub(backfilled),
            Self::Unknown | Self::Paused => None,
        }
    }
}

/// Asks SQLite for the WAL counters: `PRAGMA wal_checkpoint(NOOP)` on a short-lived private
/// connection, so the caller can apply the size rule alone when they are unknown. Never through
/// `std::fs`: closing any descriptor to `<db>-shm` drops every POSIX lock the process holds on
/// it, SQLite's included, and another opener could then reset the wal-index under us
/// (sqlite.org/howtocorrupt.html §2.2). SQLite shares one descriptor per file within the process
/// and defers closes while locks are held.
///
/// NOOP
/// copies nothing and takes no checkpoint or writer lock (sqlite3.c 71299-71356, SQLite 3.54.1),
/// but the pragma loads the schema first (`PragFlg_NeedSchema`, sqlite3.c 145330-145334 and
/// 145838-145839), and on a fresh connection that is a read transaction: for its moment it pins
/// the WAL against a backup's TRUNCATE like any reader. So with `shared` (the thread) the probe
/// registers its interrupt handle like a pass does: a [`Pause`] or a stop interrupts it and waits
/// for it, and none starts while one is held ([`Probe::Paused`]).
fn probe(db: &Path, shared: Option<&Shared>) -> Probe {
    #[cfg(test)]
    {
        PROBES.with(|n| n.set(n.get() + 1));
        if UNREADABLE_WAL_COUNTERS.with(std::cell::Cell::get) {
            return Probe::Unknown;
        }
    }
    let Ok(conn) = open_private(db) else {
        return Probe::Unknown;
    };
    let mut registration = None;
    if let Some(shared) = shared {
        registration = shared.begin_work(conn.get_interrupt_handle());
        if registration.is_none() {
            let _ = conn.close();
            return Probe::Paused;
        }
    }
    #[cfg(test)]
    let result = match shared {
        Some(shared) => shared.run_registered_probe(&conn),
        None => wal_checkpoint(&conn, CheckpointMode::Noop),
    };
    #[cfg(not(test))]
    let result = wal_checkpoint(&conn, CheckpointMode::Noop);
    // An error while a pause or stop is held is most likely its interrupt. Read while the probe is
    // still registered: a pause waits for the registration to go, so it is still held here, but
    // once it is gone a quick backup can finish and resume the thread before the error is
    // classified, and the poll would then go on with the size rule alone (the R2 case).
    let interrupted = result.is_err() && shared.is_some_and(Shared::is_held);
    // The probe is over: a pause may stop waiting (see `run_once_with` for the order).
    drop(registration);
    #[cfg(test)]
    if let Some(shared) = shared {
        shared.run_after_probe_hook();
    }
    let _ = conn.close();
    match result {
        Ok(found) if found.busy == 0 => {
            match (u32::try_from(found.log), u32::try_from(found.checkpointed)) {
                (Ok(frames), Ok(backfilled)) => Probe::Counters { frames, backfilled },
                _ => Probe::Unknown,
            }
        }
        Err(_) if interrupted => Probe::Paused,
        Ok(_) | Err(_) => Probe::Unknown,
    }
}

/// The busy timeout of a pass's and a probe's private connection: zero, so a lock that needs the
/// busy handler (the writer's, or a reader's in a waiting checkpoint mode) is answered with
/// `SQLITE_BUSY` at once instead of a wait. PASSIVE never calls the busy handler at all.
/// SQLite's `SQLITE_SETLK_TIMEOUT` blocking locks are not compiled into the bundled
/// libsqlite3-sys 0.40.0. Not covered by either: SQLite's own short retry sleeps when it begins
/// the read transaction the pragma needs (`walTryBeginRead`, up to about 10 s under heavy WAL
/// churn), which no setting here turns off.
pub(crate) const PASS_BUSY_TIMEOUT: Duration = Duration::ZERO;

/// The private connection a pass or a backlog probe uses: no create, no mutex (one thread), and
/// busy timeout [`PASS_BUSY_TIMEOUT`], so it never waits on the busy handler for a reader or the
/// writer.
fn open_private(db: &Path) -> Result<Connection> {
    let conn = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(PASS_BUSY_TIMEOUT)?;
    // Test builds record the timeout SQLite actually applied, then replace it with a handler that
    // behaves the same (it gives up at once) but counts its calls (FLAKE-PINNING-READER).
    #[cfg(test)]
    let conn = {
        let applied: i64 = conn.query_row("PRAGMA busy_timeout", [], |r| r.get(0))?;
        busy_wait_counter::record_applied_timeout(applied);
        let mut conn = conn;
        conn.busy_handler(Some(busy_wait_counter::count))?;
        conn
    };
    Ok(conn)
}

/// Test builds: what [`open_private`] did on this thread. Thread-local, so it sees only the
/// passes and probes a test runs on its own thread (`run_once`, `poll_once`); passes on a
/// background [`Checkpointer`] thread are not counted.
#[cfg(test)]
pub(crate) mod busy_wait_counter {
    use std::cell::Cell;

    thread_local! {
        static WAITS: Cell<u64> = const { Cell::new(0) };
        static APPLIED_TIMEOUT_MS: Cell<Option<i64>> = const { Cell::new(None) };
    }

    /// The handler: records the call and gives up at once, as a zero busy timeout does.
    pub(super) fn count(_attempt: i32) -> bool {
        WAITS.with(|w| w.set(w.get() + 1));
        false
    }

    pub(super) fn record_applied_timeout(ms: i64) {
        APPLIED_TIMEOUT_MS.with(|t| t.set(Some(ms)));
    }

    /// Busy-handler calls so far on this thread; compare two readings.
    pub(crate) fn busy_waits() -> u64 {
        WAITS.with(Cell::get)
    }

    /// `PRAGMA busy_timeout` (ms) of the last private connection opened on this thread, read
    /// after `open_private` set it and before the counting handler replaced it.
    pub(crate) fn last_applied_timeout_ms() -> Option<i64> {
        APPLIED_TIMEOUT_MS.with(Cell::get)
    }
}

/// The `wal_checkpoint` modes the checkpointer uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CheckpointMode {
    /// Reads the counters; copies nothing.
    Noop,
    /// Copies what no reader pins; never waits for a lock.
    Passive,
    /// Waits (through the busy handler) for readers on an old snapshot; tests only, as the
    /// positive control of the busy-wait counter.
    #[cfg(test)]
    Full,
}

impl CheckpointMode {
    fn sql(self) -> &'static str {
        match self {
            Self::Noop => "PRAGMA wal_checkpoint(NOOP)",
            Self::Passive => "PRAGMA wal_checkpoint(PASSIVE)",
            #[cfg(test)]
            Self::Full => "PRAGMA wal_checkpoint(FULL)",
        }
    }
}

/// `PRAGMA wal_checkpoint(<mode>)` and its three result columns.
fn wal_checkpoint(conn: &Connection, mode: CheckpointMode) -> rusqlite::Result<Pass> {
    conn.query_row(mode.sql(), [], |row| {
        Ok(Pass {
            busy: row.get(0)?,
            log: row.get(1)?,
            checkpointed: row.get(2)?,
        })
    })
}

/// Committed frames in the `-wal` (`mxFrame`), -1 outside WAL mode. Copies nothing.
pub(super) fn committed_frames(conn: &Connection) -> rusqlite::Result<i64> {
    wal_checkpoint(conn, CheckpointMode::Noop).map(|pass| pass.log)
}

/// When to run a pass: the pure part of the policy, driven by (signature, `Instant`) so it is
/// testable without a clock or a file.
#[derive(Debug)]
pub(crate) struct Trigger {
    policy: Policy,
    /// The signature last seen and when it first appeared.
    seen: Option<(WalSig, Instant)>,
    /// The signature after the last finished pass: nothing to do until it changes.
    done: Option<WalSig>,
    /// No pass before this (after an unfinished one).
    hold_until: Option<Instant>,
    /// The backlog probe's back-off on the signature marked done.
    backoff: Option<Backoff>,
}

/// First wait between two backlog probes of a WAL already marked done; it doubles after each.
const PROBE_BACKOFF_FIRST: Duration = Duration::from_millis(500);
/// The longest wait between two such probes: a commit hidden by an unchanged signature (a coarse
/// mtime) is found within this.
const PROBE_BACKOFF_MAX: Duration = Duration::from_secs(30);

/// When the next backlog probe of the done signature `sig` may run, and the wait after that one.
#[derive(Debug, Clone, Copy)]
struct Backoff {
    sig: WalSig,
    next: Instant,
    step: Duration,
}

impl Trigger {
    pub(crate) fn new(policy: Policy, _now: Instant) -> Self {
        Self {
            policy,
            seen: None,
            done: None,
            hold_until: None,
            backoff: None,
        }
    }

    /// Sets the done mark; the probe back-off starts over with it.
    fn mark_done(&mut self, done: Option<WalSig>) {
        self.done = done;
        self.backoff = None;
    }

    /// Whether a backlog probe should run now for `sig`: only where
    /// [`Trigger::decide_with_backlog`] would look at the backlog (each probe opens a connection).
    /// Changes nothing; [`Trigger::note_backlog_probe`] moves the back-off on.
    ///
    /// A file past `size_bytes` is probed on every poll, done or not: the size rule must see a
    /// large backlog at once, also one a commit hides behind an unchanged signature. Only a small
    /// WAL already marked done backs off ([`PROBE_BACKOFF_FIRST`], doubling up to
    /// [`PROBE_BACKOFF_MAX`]): an idle collection would otherwise open a connection every poll.
    pub(crate) fn backlog_probe_due(&self, sig: Option<WalSig>, now: Instant) -> bool {
        let Some(sig) = sig.filter(|s| s.len > 0 && self.backlog_counts(*s)) else {
            return false;
        };
        if sig.len > self.policy.size_bytes || self.done != Some(sig) {
            return true;
        }
        match self.backoff {
            Some(backoff) if backoff.sig == sig => now >= backoff.next,
            _ => true,
        }
    }

    /// A probe for `sig` returned the counters: the back-off on a done signature takes its next
    /// step. Only then: a probe a pause interrupted, or one that read nothing, used up no wait.
    /// The back-off starts over when the signature or the done mark changes.
    pub(crate) fn note_backlog_probe(&mut self, sig: Option<WalSig>, now: Instant) {
        let Some(sig) = sig.filter(|s| self.done == Some(*s) && s.len <= self.policy.size_bytes)
        else {
            return;
        };
        let step = match self.backoff {
            Some(backoff) if backoff.sig == sig => backoff.step,
            _ => PROBE_BACKOFF_FIRST,
        };
        self.backoff = Some(Backoff {
            sig,
            next: now + step,
            step: (step * 2).min(PROBE_BACKOFF_MAX),
        });
    }

    /// Whether the backlog changes the decision for `sig`: for a file past `size_bytes` (the size
    /// rule) or one already marked done (a commit hidden by an unchanged signature).
    fn backlog_counts(&self, sig: WalSig) -> bool {
        sig.len > self.policy.size_bytes || self.done == Some(sig)
    }

    /// Whether a pass should run now, given what the WAL file looks like (the size rule alone:
    /// round 1's rule, and what [`Trigger::decide_with_backlog`] does when the backlog is
    /// unknown).
    #[cfg(test)]
    pub(crate) fn decide(&mut self, sig: Option<WalSig>, now: Instant) -> bool {
        self.decide_with_backlog(sig, None, now)
    }

    /// [`Trigger::decide`] with the committed backlog (`None` = unknown): the size rule needs
    /// `policy.min_backlog_frames` of it, the idle rule does not. A WAL whose signature is the
    /// one marked done is left alone unless frames are known to be waiting: a commit that reuses
    /// the file in place within one mtime tick keeps the signature but not the backlog. Such a
    /// commit is treated as a change seen now: the mark is cleared, and the idle rule waits its
    /// quiet time from here (the size rule still fires at once on a large backlog).
    pub(crate) fn decide_with_backlog(
        &mut self,
        sig: Option<WalSig>,
        backlog: Option<u32>,
        now: Instant,
    ) -> bool {
        let Some(sig) = sig.filter(|s| s.len > 0) else {
            self.seen = None;
            return false;
        };
        // Only where `backlog_probe_due` would ask for it.
        let backlog = backlog.filter(|_| self.backlog_counts(sig));
        let mut since = match self.seen {
            Some((seen, since)) if seen == sig => since,
            _ => {
                self.seen = Some((sig, now));
                now
            }
        };
        if self.done == Some(sig) {
            if !backlog.is_some_and(|frames| frames > 0) {
                return false;
            }
            self.mark_done(None);
            self.seen = Some((sig, now));
            since = now;
        }
        if self.hold_until.is_some_and(|until| now < until) {
            return false;
        }
        let big = sig.len > self.policy.size_bytes
            && backlog.is_none_or(|frames| frames >= self.policy.min_backlog_frames);
        big || now.saturating_duration_since(since) >= self.policy.idle
    }

    /// Records the outcome of a pass: `after` is the WAL's signature once it ended, or `None`
    /// when something new is waiting in it (see `settled_signature`): nothing is marked done.
    pub(crate) fn record(&mut self, after: Option<WalSig>, complete: bool, now: Instant) {
        if complete {
            self.mark_done(after);
            self.hold_until = None;
        } else {
            self.hold_until = Some(now + self.policy.retry_pause);
        }
    }
}

/// One non-blocking checkpoint on a private connection: `PRAGMA wal_checkpoint(PASSIVE)`.
///
/// Never waits for a reader or the writer (busy timeout 0; PASSIVE does not call the busy
/// handler; see [`PASS_BUSY_TIMEOUT`] for SQLite's own short retry sleeps), never creates the file, and closes the connection explicitly, so a leaked statement
/// or handle is an error here rather than a Windows "file in use" later.
#[cfg(test)]
pub(crate) fn run_once(db: &Path) -> Result<Pass> {
    run_once_with(db, None)
}

/// [`run_once`] through the same path but as `wal_checkpoint(FULL)`, which waits on the busy
/// handler for a reader on an old snapshot: the positive control of the busy-wait counter.
#[cfg(test)]
pub(crate) fn run_once_full(db: &Path) -> Result<Pass> {
    run_once_in(db, None, CheckpointMode::Full)
}

/// [`run_once`] as the thread runs it: with `shared`, the pass registers its connection's
/// interrupt handle so a backup can interrupt it (see [`Pause`]), and it does not start while a
/// pause is held (the error is then `Conflict`, and the trigger retries after its pause).
fn run_once_with(db: &Path, shared: Option<&Shared>) -> Result<Pass> {
    run_once_in(db, shared, CheckpointMode::Passive)
}

/// The body of a pass; `mode` is always PASSIVE outside tests.
fn run_once_in(db: &Path, shared: Option<&Shared>, mode: CheckpointMode) -> Result<Pass> {
    let conn = open_private(db)?;
    let mut registration = None;
    if let Some(shared) = shared {
        registration = shared.begin_work(conn.get_interrupt_handle());
        if registration.is_none() {
            let _ = conn.close();
            return Err(AppError::conflict("the checkpointer is paused"));
        }
        #[cfg(test)]
        shared.signal_pass_start();
    }
    #[cfg(test)]
    let started = Instant::now();
    let pass = wal_checkpoint(&conn, mode);
    #[cfg(test)]
    if let Some(shared) = shared {
        shared.record_pass(PassRecord {
            duration: started.elapsed(),
            ok: pass.is_ok(),
            complete: pass.as_ref().is_ok_and(Pass::complete),
        });
        shared.run_after_pass_hook();
    }
    // The pass is over: a pause may stop waiting. The connection closes after, which is safe (an
    // interrupt handle does nothing once its connection is closed).
    drop(registration);
    // Close even when the checkpoint failed; the checkpoint's error is the one that matters.
    let closed = conn.close().map_err(|(_, err)| AppError::from(err));
    let pass = pass?;
    closed?;
    Ok(pass)
}

/// One poll: look at the WAL, and run a pass if the trigger says so. `None` = nothing to do.
#[cfg(test)]
pub(crate) fn poll_once(db: &Path, trigger: &mut Trigger, now: Instant) -> Option<Result<Pass>> {
    poll_once_with(db, trigger, now, None)
}

/// [`poll_once`] for the thread: nothing happens while a [`Pause`] is held (the trigger keeps its
/// state, so the pass it wanted runs right after the resume).
pub(crate) fn poll_once_with(
    db: &Path,
    trigger: &mut Trigger,
    now: Instant,
    shared: Option<&Shared>,
) -> Option<Result<Pass>> {
    if shared.is_some_and(Shared::is_paused) {
        return None;
    }
    let sig = wal_signature(db);
    let backlog = if trigger.backlog_probe_due(sig, now) {
        match probe(db, shared) {
            Probe::Paused => return None,
            Probe::Unknown => None,
            found @ Probe::Counters { .. } => {
                trigger.note_backlog_probe(sig, now);
                found.backlog()
            }
        }
    } else {
        None
    };
    if !trigger.decide_with_backlog(sig, backlog, now) {
        return None;
    }
    let outcome = run_once_with(db, shared);
    let complete = outcome.as_ref().is_ok_and(Pass::complete);
    // `record` only reads the signature after a complete pass: spare the probe otherwise.
    let after = if complete {
        settled_signature(db, sig, shared)
    } else {
        None
    };
    trigger.record(after, complete, now);
    Some(outcome)
}

/// The WAL's signature after a pass, if nothing new is waiting in it: then the trigger may treat
/// that signature as done. `None` when a commit landed while the pass ran (after its copy), so
/// the idle rule flushes it later instead of the signature hiding it for good. With the backlog
/// readable it decides (0 frames waiting); otherwise the signature must equal `before`, the one
/// the pass was decided on. The signature is read first: a commit between the two reads makes
/// the backlog non-zero, never a stale "done". A probe a pause refused or interrupted says
/// nothing, so nothing is marked done.
fn settled_signature(db: &Path, before: Option<WalSig>, shared: Option<&Shared>) -> Option<WalSig> {
    let after = wal_signature(db);
    let found = if after.is_some_and(|s| s.len > 0) {
        probe(db, shared)
    } else {
        Probe::Unknown
    };
    let settled = match (found, found.backlog()) {
        (Probe::Paused, _) => false,
        (_, Some(backlog)) => backlog == 0,
        (_, None) => after == before,
    };
    if settled { after } else { None }
}

/// How long a [`Pause`] waits for a pass it has interrupted. The interrupt is re-sent every few
/// milliseconds, because one sent just before the statement starts is lost. Bounded, so a backup
/// never waits on the thread for long; after it, the backup's own TRUNCATE retry and
/// `checkpointBusy` still apply.
const PAUSE_WAIT: Duration = Duration::from_secs(2);
const PAUSE_REINTERRUPT: Duration = Duration::from_millis(5);

#[derive(Default)]
struct State {
    stop: bool,
    /// Held [`Pause`]s: while above 0 no pass or probe starts.
    pauses: u32,
    /// The running pass or backlog probe, if any: its connection's interrupt handle.
    work: Option<InterruptHandle>,
    /// Tests: told when a pass registers (just before its checkpoint statement).
    #[cfg(test)]
    on_pass_start: Option<Sender<()>>,
    /// Tests: run on the probe's thread just before its NOOP statement.
    #[cfg(test)]
    on_probe_start: Option<Box<dyn FnMut() + Send>>,
    /// Tests: run on the probe's thread right after its registration was dropped, before its
    /// result is classified.
    #[cfg(test)]
    after_probe: Option<Box<dyn FnMut() + Send>>,
    /// Tests: a registered probe keeps a statement active on its connection around the hook and
    /// the NOOP, so an interrupt sent before the NOOP starts is not lost (see
    /// `Shared::run_registered_probe`).
    #[cfg(test)]
    sticky_interrupt: bool,
    /// Tests: registered probes whose NOOP SQLite interrupted.
    #[cfg(test)]
    probes_interrupted: u32,
    /// Tests: run on the pass's thread right after its checkpoint statement returned.
    #[cfg(test)]
    after_pass: Option<Box<dyn FnMut() + Send>>,
    /// Trace: interrupts sent by pauses, passes started, every finished pass, polls done.
    #[cfg(test)]
    interrupts_sent: u32,
    #[cfg(test)]
    polls: u32,
    #[cfg(test)]
    passes_started: u32,
    #[cfg(test)]
    pass_log: Vec<PassRecord>,
    /// Tests: replaces [`PAUSE_WAIT`] for the pauses that begin after it is set.
    #[cfg(test)]
    pause_wait: Option<Duration>,
}

/// Trace (tests and benches only): one finished pass.
#[cfg(test)]
#[derive(Debug, Clone, Copy)]
pub(crate) struct PassRecord {
    /// How long the checkpoint statement ran.
    pub(crate) duration: Duration,
    /// False when SQLite returned an error (an interrupted pass is one).
    pub(crate) ok: bool,
    /// Every frame reached the main file.
    pub(crate) complete: bool,
}

impl std::fmt::Debug for State {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("State")
            .field("stop", &self.stop)
            .field("pauses", &self.pauses)
            .field("work_running", &self.work.is_some())
            .finish_non_exhaustive()
    }
}

/// What the owner and the thread share: the stop flag, the pause count and the running pass.
#[derive(Debug, Default)]
pub(crate) struct Shared {
    state: Mutex<State>,
    /// Wakes the thread (stop).
    wake: Condvar,
    /// Wakes a [`Pause`] waiting for the pass to end.
    pass_done: Condvar,
    /// Tests: wakes `wait_for_polls`.
    #[cfg(test)]
    polled: Condvar,
    /// Tests: wakes `wait_until_paused` and `wait_until_resumed`.
    #[cfg(test)]
    paused: Condvar,
}

impl Shared {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_paused(&self) -> bool {
        self.lock().pauses > 0
    }

    /// Tests: pauses that begin from now on wait up to `wait` (instead of [`PAUSE_WAIT`]) for an
    /// interrupted pass to end.
    #[cfg(test)]
    pub(crate) fn set_pause_wait(&self, wait: Duration) {
        self.lock().pause_wait = Some(wait);
    }

    /// How long a [`Pause`] waits for an interrupted pass: [`PAUSE_WAIT`], or the tests' override.
    #[cfg(not(test))]
    fn pause_wait(&self) -> Duration {
        PAUSE_WAIT
    }

    #[cfg(test)]
    fn pause_wait(&self) -> Duration {
        self.lock().pause_wait.unwrap_or(PAUSE_WAIT)
    }

    /// Registers the pass or probe that is about to run its statement, so a pause or a stop can
    /// interrupt it and wait for it. `None` when stopping or paused.
    pub(crate) fn begin_work(&self, handle: InterruptHandle) -> Option<WorkGuard<'_>> {
        let mut state = self.lock();
        if state.stop || state.pauses > 0 {
            return None;
        }
        state.work = Some(handle);
        Some(WorkGuard(self))
    }

    /// Stopping or paused: registered work may have been interrupted on purpose.
    fn is_held(&self) -> bool {
        let state = self.lock();
        state.stop || state.pauses > 0
    }

    /// Tests: installs `f`, run on the probe's thread just before each NOOP statement of a probe
    /// the thread (or `poll_once_with`) makes.
    #[cfg(test)]
    pub(crate) fn set_probe_start_hook(&self, f: impl FnMut() + Send + 'static) {
        self.lock().on_probe_start = Some(Box::new(f));
    }

    /// Tests: installs `f`, run on the probe's thread right after a registered probe dropped its
    /// registration and before its result is classified (where a pause may already be gone).
    #[cfg(test)]
    pub(crate) fn set_after_probe_hook(&self, f: impl FnMut() + Send + 'static) {
        self.lock().after_probe = Some(Box::new(f));
    }

    /// Tests: whether registered probes keep a pending interrupt (see `run_registered_probe`).
    #[cfg(test)]
    pub(crate) fn set_sticky_interrupt(&self, on: bool) {
        self.lock().sticky_interrupt = on;
    }

    /// Tests: removes the probe hooks and the sticky interrupt.
    #[cfg(test)]
    pub(crate) fn clear_probe_hooks(&self) {
        let mut state = self.lock();
        state.on_probe_start = None;
        state.after_probe = None;
        state.sticky_interrupt = false;
    }

    /// Tests: registered probes whose NOOP was interrupted.
    #[cfg(test)]
    pub(crate) fn probes_interrupted(&self) -> u32 {
        self.lock().probes_interrupted
    }

    /// Tests: a registered probe's NOOP, with the start hook run just before it.
    ///
    /// SQLite clears a pending interrupt when a statement starts on a connection with no other
    /// statement running (sqlite3.c 94104-94111 and 187595-187597, SQLite 3.54.1), and the NOOP
    /// takes well under a millisecond, so a pause's interrupt (re-sent every
    /// [`PAUSE_REINTERRUPT`]) only sometimes lands in it. With `sticky_interrupt` a statement that
    /// reads no table stays active around the hook and the NOOP, so an interrupt sent while the
    /// hook runs fails the NOOP for sure.
    #[cfg(test)]
    fn run_registered_probe(&self, conn: &Connection) -> rusqlite::Result<Pass> {
        let mut active = if self.lock().sticky_interrupt {
            Some(conn.prepare("SELECT 1 UNION ALL SELECT 2")?)
        } else {
            None
        };
        let mut rows = active.as_mut().map(|stmt| stmt.raw_query());
        if let Some(rows) = rows.as_mut() {
            rows.next()?;
        }
        let hook = self.lock().on_probe_start.take();
        if let Some(mut hook) = hook {
            // Taken out so the hook does not run under the state lock.
            hook();
            self.lock().on_probe_start = Some(hook);
        }
        let result = wal_checkpoint(conn, CheckpointMode::Noop);
        drop(rows);
        drop(active);
        if result.as_ref().is_err_and(|err| {
            err.sqlite_error_code() == Some(rusqlite::ErrorCode::OperationInterrupted)
        }) {
            self.lock().probes_interrupted += 1;
        }
        result
    }

    #[cfg(test)]
    fn run_after_probe_hook(&self) {
        // Taken out so the hook does not run under the state lock.
        let hook = self.lock().after_probe.take();
        if let Some(mut hook) = hook {
            hook();
            self.lock().after_probe = Some(hook);
        }
    }

    /// Tests: waits (on a `Condvar`, no sleeping) until no pause is held. `false` after 30 s.
    #[cfg(test)]
    pub(crate) fn wait_until_resumed(&self) -> bool {
        let (state, _) = self
            .paused
            .wait_timeout_while(self.lock(), Duration::from_secs(30), |s| s.pauses > 0)
            .unwrap_or_else(PoisonError::into_inner);
        state.pauses == 0
    }

    /// Tests: waits (on a `Condvar`, no sleeping) until a pause is held. `false` after 30 s.
    #[cfg(test)]
    pub(crate) fn wait_until_paused(&self) -> bool {
        let (state, _) = self
            .paused
            .wait_timeout_while(self.lock(), Duration::from_secs(30), |s| s.pauses == 0)
            .unwrap_or_else(PoisonError::into_inner);
        state.pauses > 0
    }

    #[cfg(test)]
    fn signal_pass_start(&self) {
        let mut state = self.lock();
        state.passes_started += 1;
        if let Some(tx) = &state.on_pass_start {
            let _ = tx.send(());
        }
    }

    /// Tests: the thread finished one poll (decision and, if any, pass).
    #[cfg(test)]
    fn note_poll(&self) {
        self.lock().polls += 1;
        self.polled.notify_all();
    }

    #[cfg(test)]
    fn record_pass(&self, record: PassRecord) {
        self.lock().pass_log.push(record);
    }

    /// Tests: installs `f`, run on the pass's thread right after each checkpoint statement (a
    /// commit that lands while the pass is still in progress, as far as the trigger can tell).
    #[cfg(test)]
    pub(crate) fn set_after_pass_hook(&self, f: impl FnMut() + Send + 'static) {
        self.lock().after_pass = Some(Box::new(f));
    }

    #[cfg(test)]
    fn run_after_pass_hook(&self) {
        // Taken out so the hook does not run under the state lock.
        let hook = self.lock().after_pass.take();
        if let Some(mut hook) = hook {
            hook();
            self.lock().after_pass = Some(hook);
        }
    }

    #[cfg(test)]
    pub(crate) fn interrupts_sent(&self) -> u32 {
        self.lock().interrupts_sent
    }

    #[cfg(test)]
    pub(crate) fn passes_started(&self) -> u32 {
        self.lock().passes_started
    }

    #[cfg(test)]
    pub(crate) fn pass_log(&self) -> Vec<PassRecord> {
        self.lock().pass_log.clone()
    }

    #[cfg(test)]
    pub(crate) fn polls(&self) -> u32 {
        self.lock().polls
    }

    /// Tests: waits (on a `Condvar`, no sleeping) until the thread has finished `target` polls.
    /// `false` after 30 s, so a stuck thread fails the test instead of hanging it.
    #[cfg(test)]
    pub(crate) fn wait_for_polls(&self, target: u32) -> bool {
        let (state, _) = self
            .polled
            .wait_timeout_while(self.lock(), Duration::from_secs(30), |s| s.polls < target)
            .unwrap_or_else(PoisonError::into_inner);
        state.polls >= target
    }
}

/// The running pass or probe, registered while its statement can run.
pub(crate) struct WorkGuard<'a>(&'a Shared);

impl Drop for WorkGuard<'_> {
    fn drop(&mut self) {
        self.0.lock().work = None;
        self.0.pass_done.notify_all();
    }
}

/// A held pause of the checkpointer: no pass starts, and a running one was interrupted and has
/// ended (or [`PAUSE_WAIT`] passed). Dropping resumes it at its next poll; pauses nest. A backup
/// holds one around its TRUNCATE checkpoint (`SqliteStorage::checkpoint_truncate`), so it neither
/// queues behind nor fails against our own pass. It owns its state, so it may outlive the checkpointer; a stop
/// wins over a pause.
pub(crate) struct Pause {
    shared: Arc<Shared>,
    #[cfg(test)]
    report: PauseReport,
}

/// Trace (tests and benches only): what a pause found and did.
#[cfg(test)]
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct PauseReport {
    /// How long the pause took to return.
    pub(crate) waited: Duration,
    /// A pass or a backlog probe was registered when the pause began (despite the name, a probe
    /// counts: its NOOP pins the WAL like a pass, see [`probe`]).
    pub(crate) pass_was_running: bool,
    /// Interrupts this pause sent.
    pub(crate) interrupts: u32,
    /// The pause gave up waiting with the pass still registered.
    pub(crate) deadline_hit: bool,
}

impl Pause {
    fn new(shared: &Arc<Shared>) -> Self {
        #[cfg(test)]
        let began = Instant::now();
        let deadline = Instant::now() + shared.pause_wait();
        let mut state = shared.lock();
        state.pauses += 1;
        #[cfg(test)]
        shared.paused.notify_all();
        #[cfg(test)]
        let (pass_was_running, interrupts_before) = (state.work.is_some(), state.interrupts_sent);
        while let Some(handle) = state.work.as_ref() {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            handle.interrupt();
            #[cfg(test)]
            {
                state.interrupts_sent += 1;
            }
            state = shared
                .pass_done
                .wait_timeout(state, PAUSE_REINTERRUPT.min(deadline - now))
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
        #[cfg(test)]
        let report = PauseReport {
            waited: began.elapsed(),
            pass_was_running,
            interrupts: state.interrupts_sent - interrupts_before,
            deadline_hit: state.work.is_some(),
        };
        drop(state);
        Self {
            shared: Arc::clone(shared),
            #[cfg(test)]
            report,
        }
    }

    #[cfg(test)]
    pub(crate) fn report(&self) -> PauseReport {
        self.report
    }
}

impl Drop for Pause {
    /// Resumes. The thread is not woken: it waits for `stop` only, and notices the resume at its
    /// next poll (at most [`Policy::poll`] later), which is the timing the R2 proof measured.
    fn drop(&mut self) {
        let mut state = self.shared.lock();
        state.pauses = state.pauses.saturating_sub(1);
        #[cfg(test)]
        self.shared.paused.notify_all();
    }
}

/// The running checkpointer thread of one file collection. Stopped and joined by
/// [`Checkpointer::stop`] and on drop.
#[derive(Debug)]
pub(crate) struct Checkpointer {
    shared: Arc<Shared>,
    handle: Option<JoinHandle<()>>,
    /// Tests: the database path the thread watches.
    #[cfg(test)]
    db: PathBuf,
}

impl Checkpointer {
    /// Starts the thread for the database file at `db`. `None` when the OS refuses a thread (the
    /// 10 000-page backstop still bounds the WAL) or, in tests, when [`NoCheckpointer`] is held.
    pub(crate) fn spawn(db: PathBuf, policy: Policy) -> Option<Self> {
        #[cfg(test)]
        if NO_CHECKPOINTER.with(std::cell::Cell::get) {
            return None;
        }
        Self::spawn_inner(db, policy, None)
    }

    /// Like [`Checkpointer::spawn`], reporting every finished pass on `observer` (tests wait on
    /// the channel instead of sleeping).
    #[cfg(test)]
    pub(crate) fn spawn_observed(
        db: PathBuf,
        policy: Policy,
        observer: Sender<Pass>,
    ) -> Option<Self> {
        Self::spawn_inner(db, policy, Some(observer))
    }

    fn spawn_inner(db: PathBuf, policy: Policy, observer: Option<Sender<Pass>>) -> Option<Self> {
        let shared = Arc::new(Shared::default());
        let thread_shared = Arc::clone(&shared);
        #[cfg(test)]
        let watched = db.clone();
        let handle = std::thread::Builder::new()
            .name("jade-checkpointer".into())
            .spawn(move || run_thread(&thread_shared, &db, policy, observer.as_ref()))
            .ok()?;
        Some(Self {
            shared,
            handle: Some(handle),
            #[cfg(test)]
            db: watched,
        })
    }

    /// Stops the thread and waits for it. A pass in flight is interrupted first, the way a
    /// [`Pause`] does it (bounded by [`PAUSE_WAIT`]), so `close` does not wait out a long pass
    /// before its own FULL checkpoint; an interrupted pass keeps nothing (see the module doc).
    /// Safe to call twice.
    pub(crate) fn stop(&mut self) {
        // Set first: from here no new pass can register.
        self.shared.lock().stop = true;
        let pause = Pause::new(&self.shared);
        self.shared.wake.notify_all();
        if let Some(handle) = self.handle.take() {
            // A panic in the thread has already been reported by the runtime; nothing to add.
            let _ = handle.join();
        }
        drop(pause);
    }

    /// Pauses the checkpointer until the returned guard drops: interrupts a pass in flight and
    /// waits (bounded) for it to end, so a TRUNCATE checkpoint right after finds the lock free.
    pub(crate) fn pause(&self) -> Pause {
        Pause::new(&self.shared)
    }

    #[cfg(test)]
    pub(crate) fn is_paused(&self) -> bool {
        self.shared.is_paused()
    }

    #[cfg(test)]
    pub(crate) fn shared(&self) -> &Shared {
        &self.shared
    }

    /// Tests: `tx` gets a message when a pass is about to run its checkpoint.
    #[cfg(test)]
    pub(crate) fn on_pass_start(&self, tx: Sender<()>) {
        self.shared.lock().on_pass_start = Some(tx);
    }

    /// Tests and benches: the shared state, by owner.
    #[cfg(test)]
    pub(crate) fn shared_arc(&self) -> Arc<Shared> {
        Arc::clone(&self.shared)
    }

    /// Tests: the database path the thread watches.
    #[cfg(test)]
    pub(crate) fn watched(&self) -> &Path {
        &self.db
    }

    /// Whether the thread has not been stopped and joined yet (tests).
    #[cfg(test)]
    pub(crate) fn is_running(&self) -> bool {
        self.handle.as_ref().is_some_and(|h| !h.is_finished())
    }

    /// A handle that is dead once the thread is gone (tests: proves the join happened).
    #[cfg(test)]
    pub(crate) fn weak(&self) -> std::sync::Weak<Shared> {
        Arc::downgrade(&self.shared)
    }
}

impl Drop for Checkpointer {
    fn drop(&mut self) {
        self.stop();
    }
}

fn run_thread(shared: &Shared, db: &Path, policy: Policy, observer: Option<&Sender<Pass>>) {
    let mut trigger = Trigger::new(policy, Instant::now());
    loop {
        {
            let guard = shared.lock();
            let (state, _) = shared
                .wake
                .wait_timeout_while(guard, policy.poll, |state| !state.stop)
                .unwrap_or_else(PoisonError::into_inner);
            if state.stop {
                return;
            }
        }
        // Errors are ignored on purpose: the pass is an optimisation, and the next one retries.
        if let Some(Ok(pass)) = poll_once_with(db, &mut trigger, Instant::now(), Some(shared))
            && let Some(observer) = observer
        {
            let _ = observer.send(pass);
        }
        #[cfg(test)]
        shared.note_poll();
    }
}

/// The WAL's counters as SQLite keeps them in the wal-index (tests and benches only).
#[cfg(test)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WalFrames {
    /// `WalIndexHdr.mxFrame`: the last valid frame in the WAL.
    pub(crate) mx_frame: u32,
    /// `WalCkptInfo.nBackfill`: frames written back into the main file.
    pub(crate) n_backfill: u32,
}

/// The frame counters, asked of SQLite like [`wal_backlog`] (a NOOP checkpoint copies nothing and
/// takes no checkpoint or writer lock). Never read from `<db>-shm` with `std::fs`, in test builds
/// either: closing that descriptor would drop the process's POSIX locks on it, and every test
/// that runs a backup reaches this through the trace. `None` as for [`wal_backlog`].
#[cfg(test)]
pub(crate) fn wal_frames(db: &Path) -> Option<WalFrames> {
    match probe(db, None) {
        Probe::Counters { frames, backfilled } => Some(WalFrames {
            mx_frame: frames,
            n_backfill: backfilled,
        }),
        Probe::Unknown | Probe::Paused => None,
    }
}

/// What the last backup on this thread did under the lock (tests and benches only). The pieces
/// are filled in by `SqliteStorage::checkpoint_truncate_counted` and `Collection::take_snapshot`;
/// read it with [`trace::take`] after `start_backup`.
#[cfg(test)]
pub(crate) mod trace {
    use std::cell::RefCell;
    use std::time::Duration;

    use super::{PassRecord, PauseReport, WalFrames};

    #[derive(Debug, Clone, Default)]
    pub(crate) struct BackupTrace {
        /// `plan_backup`: folder guard, due check, directory scans.
        pub(crate) plan: Duration,
        /// The pause: waiting for (or interrupting) our own pass.
        pub(crate) pause: PauseReport,
        /// WAL counters when the backup began, and after the pause.
        pub(crate) frames_before_pause: Option<WalFrames>,
        pub(crate) frames_after_pause: Option<WalFrames>,
        /// All TRUNCATE attempts together, and how many there were.
        pub(crate) truncate: Duration,
        pub(crate) attempts: u32,
        /// The snapshot copy (`SqliteStorage::copy_to`).
        pub(crate) copy: Duration,
        /// Every pass the thread finished so far.
        pub(crate) passes: Vec<PassRecord>,
        /// Interrupts sent to passes over the checkpointer's life.
        pub(crate) interrupts_sent_total: u32,
    }

    thread_local! {
        static LAST: RefCell<BackupTrace> = RefCell::new(BackupTrace::default());
    }

    pub(crate) fn update(f: impl FnOnce(&mut BackupTrace)) {
        LAST.with(|last| f(&mut last.borrow_mut()));
    }

    /// The trace of the latest backup on this thread; the next backup starts empty.
    pub(crate) fn take() -> BackupTrace {
        LAST.with(|last| std::mem::take(&mut *last.borrow_mut()))
    }
}

#[cfg(test)]
thread_local! {
    static NO_CHECKPOINTER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(test)]
thread_local! {
    /// Backlog probes this thread has made (each opens a connection).
    static PROBES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    static UNREADABLE_WAL_COUNTERS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Tests: backlog probes made on this thread so far (`wal_backlog`, `wal_frames` and the probes of
/// `poll_once` / `poll_once_with` called here).
#[cfg(test)]
pub(crate) fn probes_on_this_thread() -> u32 {
    PROBES.with(std::cell::Cell::get)
}

/// Test-only: while held, every probe on this thread finds the WAL counters unreadable
/// ([`Probe::Unknown`]), as on a platform where SQLite cannot report them.
#[cfg(test)]
pub(crate) struct UnreadableWalCounters;

#[cfg(test)]
impl UnreadableWalCounters {
    pub(crate) fn new() -> Self {
        UNREADABLE_WAL_COUNTERS.with(|flag| flag.set(true));
        Self
    }
}

#[cfg(test)]
impl Drop for UnreadableWalCounters {
    fn drop(&mut self) {
        UNREADABLE_WAL_COUNTERS.with(|flag| flag.set(false));
    }
}

/// Test-only: while held, `SqliteStorage::open_file` on this thread starts no checkpointer, so a
/// test can look at the WAL without a pass changing it under its feet.
#[cfg(test)]
pub(crate) struct NoCheckpointer;

#[cfg(test)]
impl NoCheckpointer {
    pub(crate) fn new() -> Self {
        NO_CHECKPOINTER.with(|flag| flag.set(true));
        Self
    }
}

#[cfg(test)]
impl Drop for NoCheckpointer {
    fn drop(&mut self) {
        NO_CHECKPOINTER.with(|flag| flag.set(false));
    }
}
