//! STUB (red phase of PERF-CHECKPOINT): replaced by the real implementation in the next commit.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use crate::error::{AppError, Result};

pub(crate) const WAL_AUTOCHECKPOINT_PAGES: i64 = 1000;
pub(crate) const JOURNAL_SIZE_LIMIT_BYTES: i64 = -1;

#[derive(Debug, Clone, Copy)]
pub(crate) struct Policy {
    pub(crate) poll: Duration,
    pub(crate) idle: Duration,
    pub(crate) size_bytes: u64,
    pub(crate) retry_pause: Duration,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            poll: Duration::from_millis(500),
            idle: Duration::from_secs(2),
            size_bytes: 4 * 1024 * 1024,
            retry_pause: Duration::from_secs(2),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WalSig {
    pub(crate) len: u64,
    pub(crate) modified: Option<SystemTime>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Pass {
    pub(crate) busy: i64,
    pub(crate) log: i64,
    pub(crate) checkpointed: i64,
}

impl Pass {
    pub(crate) fn complete(&self) -> bool {
        false
    }
}

#[derive(Debug)]
pub(crate) struct Trigger;

impl Trigger {
    pub(crate) fn new(_policy: Policy, _now: Instant) -> Self {
        Self
    }

    pub(crate) fn decide(&mut self, _sig: Option<WalSig>, _now: Instant) -> bool {
        false
    }

    pub(crate) fn record(&mut self, _after: Option<WalSig>, _complete: bool, _now: Instant) {}
}

pub(crate) fn wal_signature(_db: &Path) -> Option<WalSig> {
    None
}

pub(crate) fn run_once(_db: &Path) -> Result<Pass> {
    Err(AppError::internal("stub"))
}

pub(crate) fn poll_once(
    _db: &Path,
    _trigger: &mut Trigger,
    _now: Instant,
) -> Option<Result<Pass>> {
    None
}

#[derive(Debug)]
pub(crate) struct Checkpointer {
    shared: Arc<()>,
}

impl Checkpointer {
    pub(crate) fn spawn(_db: PathBuf, _policy: Policy) -> Option<Self> {
        None
    }

    pub(crate) fn spawn_observed(
        _db: PathBuf,
        _policy: Policy,
        _observer: std::sync::mpsc::Sender<Pass>,
    ) -> Option<Self> {
        None
    }

    pub(crate) fn stop(&mut self) {}

    pub(crate) fn weak(&self) -> std::sync::Weak<()> {
        Arc::downgrade(&self.shared)
    }

    pub(crate) fn is_running(&self) -> bool {
        false
    }
}

/// Test-only: keeps `SqliteStorage::open_file` from starting a checkpointer on this thread.
pub(crate) struct NoCheckpointer;

impl NoCheckpointer {
    pub(crate) fn new() -> Self {
        Self
    }
}
