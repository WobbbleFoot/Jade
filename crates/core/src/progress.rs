//! Progress reporting and cooperative cancellation for long jobs (ADR-0007, P09.03).
//!
//! Long core functions (import, export, optimise, check DB/media, recompute memory states, sync)
//! take a [`JobContext`]: they call [`JobContext::report`] periodically and
//! [`JobContext::check_cancelled`] between units of work, returning `Interrupted` when cancelled.
//!
//! Owner: master (shared contract file).

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, Result};

/// One progress update. `label` is an i18n key (e.g. `progress.importingNotes`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// i18n key describing the current phase.
    pub label: String,
    /// Units done.
    pub current: u32,
    /// Total units, if known.
    pub total: Option<u32>,
}

/// A shareable cancellation flag.
#[derive(Debug, Clone, Default)]
pub struct CancellationToken(Arc<AtomicBool>);

impl CancellationToken {
    /// A fresh, uncancelled token.
    pub fn new() -> Self {
        Self::default()
    }

    /// Requests cancellation.
    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    /// True once cancellation was requested.
    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

type ProgressFn = dyn Fn(&Progress) + Send + Sync;

/// Passed to long-running functions: progress sink + cancellation token.
#[derive(Clone, Default)]
pub struct JobContext {
    cancel: CancellationToken,
    on_progress: Option<Arc<ProgressFn>>,
}

impl std::fmt::Debug for JobContext {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("JobContext")
            .field("cancelled", &self.cancel.is_cancelled())
            .finish()
    }
}

impl JobContext {
    /// A context that ignores progress and is never cancelled (tests, CLI).
    pub fn none() -> Self {
        Self::default()
    }

    /// A context reporting to `on_progress` and observing `cancel`.
    pub fn new(
        cancel: CancellationToken,
        on_progress: impl Fn(&Progress) + Send + Sync + 'static,
    ) -> Self {
        Self {
            cancel,
            on_progress: Some(Arc::new(on_progress)),
        }
    }

    /// Reports progress (cheap; callers may call it often).
    pub fn report(&self, label: &str, current: u32, total: Option<u32>) {
        if let Some(f) = &self.on_progress {
            f(&Progress {
                label: label.to_owned(),
                current,
                total,
            });
        }
    }

    /// `Err(Interrupted)` if the job was cancelled.
    pub fn check_cancelled(&self) -> Result<()> {
        if self.cancel.is_cancelled() {
            Err(AppError::interrupted())
        } else {
            Ok(())
        }
    }

    /// The token, to hand to sub-tasks.
    pub fn token(&self) -> &CancellationToken {
        &self.cancel
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use crate::error::AppErrorKind;

    #[test]
    fn reports_progress_and_observes_cancellation() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&seen);
        let token = CancellationToken::new();
        let job = JobContext::new(token.clone(), move |p| sink.lock().unwrap().push(p.clone()));
        job.report("progress.test", 1, Some(2));
        assert!(job.check_cancelled().is_ok());
        token.cancel();
        assert_eq!(
            job.check_cancelled().unwrap_err().kind,
            AppErrorKind::Interrupted
        );
        assert_eq!(seen.lock().unwrap()[0].current, 1);
    }
}
