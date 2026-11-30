//! The background WAL checkpointer (PERF-CHECKPOINT, ADR-0008).
//!
//! Audit §2.3: SQLite's default autocheckpoint ran a PASSIVE checkpoint inside the COMMIT of an
//! answer (56-67 ms every ~65 answers, 0.5-1.9 s after a big write). Now a commit never
//! checkpoints in normal use (`wal_autocheckpoint` is only a 10 000-page backstop) and this
//! thread flushes the WAL off the answer path:
//!
//! - It polls `<db>-wal` every [`Policy::poll`] and decides on the file alone (no query on the
//!   collection connection, so no contention with the collection lock).
//! - A pass runs when the WAL file is larger than a reset leaves behind (`size_bytes`, the
//!   `journal_size_limit`), or when it changed and has been quiet for [`Policy::idle`]. An
//!   unchanged WAL (same length and mtime) is never checkpointed twice. A PASSIVE pass leaves the
//!   file at its high-water length, so length alone cannot say "there is work"; mtime can.
//! - A pass opens its own short-lived connection and runs `wal_checkpoint(PASSIVE)`: it never
//!   waits for a reader or the writer, and a reader that pins the tail only leaves that part for
//!   the next pass. Busy results and errors are ignored (retried after [`Policy::retry_pause`]);
//!   nothing here can fail a user operation or panic.
//! - A backup pauses the thread (see [`Pause`]): `checkpoint_truncate` interrupts a pass in
//!   flight through its connection's interrupt handle, waits (bounded) for it to return, runs
//!   its TRUNCATE, and resumes the thread on every path. A multi-second pass after a huge write
//!   would otherwise make the backup's bounded TRUNCATE fail with `checkpointBusy`.
//! - `SqliteStorage::close` and `Drop` stop and join the thread (a `Condvar` wakes it at once)
//!   before the final `FULL` checkpoint and before the connection closes, so no handle outlives
//!   the collection (Windows cannot delete a file with an open handle).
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
    /// Minimum wait before trying again after a pass that did not finish (a pinned reader).
    pub(crate) retry_pause: Duration,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            poll: Duration::from_millis(500),
            idle: Duration::from_secs(2),
            size_bytes: u64::try_from(JOURNAL_SIZE_LIMIT_BYTES).unwrap_or(4 * 1024 * 1024),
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
}

impl Trigger {
    pub(crate) fn new(policy: Policy, _now: Instant) -> Self {
        Self {
            policy,
            seen: None,
            done: None,
            hold_until: None,
        }
    }

    /// Whether a pass should run now, given what the WAL file looks like.
    pub(crate) fn decide(&mut self, sig: Option<WalSig>, now: Instant) -> bool {
        let Some(sig) = sig.filter(|s| s.len > 0) else {
            self.seen = None;
            return false;
        };
        let since = match self.seen {
            Some((seen, since)) if seen == sig => since,
            _ => {
                self.seen = Some((sig, now));
                now
            }
        };
        if self.done == Some(sig) {
            return false;
        }
        if self.hold_until.is_some_and(|until| now < until) {
            return false;
        }
        sig.len > self.policy.size_bytes || now.saturating_duration_since(since) >= self.policy.idle
    }

    /// Records the outcome of a pass: `after` is the WAL's signature once it ended.
    pub(crate) fn record(&mut self, after: Option<WalSig>, complete: bool, now: Instant) {
        if complete {
            self.done = after;
            self.hold_until = None;
        } else {
            self.hold_until = Some(now + self.policy.retry_pause);
        }
    }
}

/// One non-blocking checkpoint on a private connection: `PRAGMA wal_checkpoint(PASSIVE)`.
///
/// Never waits for a reader or the writer (busy timeout 0; PASSIVE does not call the busy
/// handler), never creates the file, and closes the connection explicitly, so a leaked statement
/// or handle is an error here rather than a Windows "file in use" later.
#[cfg(test)]
pub(crate) fn run_once(db: &Path) -> Result<Pass> {
    run_once_with(db, None)
}

/// [`run_once`] as the thread runs it: with `shared`, the pass registers its connection's
/// interrupt handle so a backup can interrupt it (see [`Pause`]), and it does not start while a
/// pause is held (the error is then `Conflict`, and the trigger retries after its pause).
fn run_once_with(db: &Path, shared: Option<&Shared>) -> Result<Pass> {
    let conn = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(Duration::from_millis(0))?;
    let mut registration = None;
    if let Some(shared) = shared {
        registration = shared.begin_pass(conn.get_interrupt_handle());
        if registration.is_none() {
            let _ = conn.close();
            return Err(AppError::conflict("the checkpointer is paused"));
        }
        #[cfg(test)]
        shared.signal_pass_start();
    }
    let pass = conn.query_row("PRAGMA wal_checkpoint(PASSIVE)", [], |row| {
        Ok(Pass {
            busy: row.get(0)?,
            log: row.get(1)?,
            checkpointed: row.get(2)?,
        })
    });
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
    if !trigger.decide(wal_signature(db), now) {
        return None;
    }
    let outcome = run_once_with(db, shared);
    let complete = outcome.as_ref().is_ok_and(Pass::complete);
    trigger.record(wal_signature(db), complete, now);
    Some(outcome)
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
    /// Held [`Pause`]s: while above 0 no pass starts.
    pauses: u32,
    /// The running pass, if any: its connection's interrupt handle.
    pass: Option<InterruptHandle>,
    /// Tests: told when a pass registers (just before its checkpoint statement).
    #[cfg(test)]
    on_pass_start: Option<Sender<()>>,
}

impl std::fmt::Debug for State {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("State")
            .field("stop", &self.stop)
            .field("pauses", &self.pauses)
            .field("pass_running", &self.pass.is_some())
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
}

impl Shared {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_paused(&self) -> bool {
        self.lock().pauses > 0
    }

    /// Registers the pass that is about to run its checkpoint. `None` when stopping or paused.
    fn begin_pass(&self, handle: InterruptHandle) -> Option<PassGuard<'_>> {
        let mut state = self.lock();
        if state.stop || state.pauses > 0 {
            return None;
        }
        state.pass = Some(handle);
        Some(PassGuard(self))
    }

    #[cfg(test)]
    fn signal_pass_start(&self) {
        if let Some(tx) = &self.lock().on_pass_start {
            let _ = tx.send(());
        }
    }
}

/// The running pass, registered while its checkpoint statement can run.
pub(crate) struct PassGuard<'a>(&'a Shared);

impl Drop for PassGuard<'_> {
    fn drop(&mut self) {
        self.0.lock().pass = None;
        self.0.pass_done.notify_all();
    }
}

/// A held pause of the checkpointer: no pass starts, and a running one was interrupted and has
/// ended (or [`PAUSE_WAIT`] passed). Dropping resumes it; pauses nest. A backup holds one around
/// its TRUNCATE checkpoint (`SqliteStorage::checkpoint_truncate`) so it never queues behind our
/// own multi-second pass. It owns its state, so it may outlive the checkpointer; a stop wins over
/// a pause.
pub(crate) struct Pause(Arc<Shared>);

impl Pause {
    fn new(shared: &Arc<Shared>) -> Self {
        let deadline = Instant::now() + PAUSE_WAIT;
        let mut state = shared.lock();
        state.pauses += 1;
        while let Some(handle) = state.pass.as_ref() {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            handle.interrupt();
            state = shared
                .pass_done
                .wait_timeout(state, PAUSE_REINTERRUPT.min(deadline - now))
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
        drop(state);
        Self(Arc::clone(shared))
    }
}

impl Drop for Pause {
    fn drop(&mut self) {
        {
            let mut state = self.0.lock();
            state.pauses = state.pauses.saturating_sub(1);
        }
        self.0.wake.notify_all();
    }
}

/// The running checkpointer thread of one file collection. Stopped and joined by
/// [`Checkpointer::stop`] and on drop.
#[derive(Debug)]
pub(crate) struct Checkpointer {
    shared: Arc<Shared>,
    handle: Option<JoinHandle<()>>,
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
        let handle = std::thread::Builder::new()
            .name("athena-checkpointer".into())
            .spawn(move || run_thread(&thread_shared, &db, policy, observer.as_ref()))
            .ok()?;
        Some(Self {
            shared,
            handle: Some(handle),
        })
    }

    /// Stops the thread and waits for it. A pass in flight finishes first (a PASSIVE pass takes
    /// milliseconds). Safe to call twice.
    pub(crate) fn stop(&mut self) {
        self.shared.lock().stop = true;
        self.shared.wake.notify_all();
        if let Some(handle) = self.handle.take() {
            // A panic in the thread has already been reported by the runtime; nothing to add.
            let _ = handle.join();
        }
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

    /// Tests: registers a pass the way the thread does (the caller runs the statement).
    #[cfg(test)]
    pub(crate) fn register_pass(&self, handle: InterruptHandle) -> Option<PassGuard<'_>> {
        self.shared.begin_pass(handle)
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
    }
}

#[cfg(test)]
thread_local! {
    static NO_CHECKPOINTER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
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
