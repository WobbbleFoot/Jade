//! Background jobs (P09.03, ADR-0007): a registry of running jobs keyed by the caller-chosen
//! `job_id`, cooperative cancellation (`jobs_cancel`) and throttled `progress` events.
//!
//! Pattern for a job command (owners wire their bodies with it):
//! ```ignore
//! #[tauri::command]
//! #[specta::specta]
//! pub async fn maintenance_check_database(
//!     window: tauri::Window,
//!     state: State<'_, AppState>,
//!     jobs: State<'_, JobRegistry>,
//!     job_id: u32,
//! ) -> Result<OpOutput<CheckDatabaseOutput>, AppError> {
//!     mutate_job(&window, &state, &jobs, job_id, |col, job| col.check_database(job)).await
//! }
//! ```
//! The command's own result is the completion/failure signal; a cancelled job fails with
//! `AppErrorKind::Interrupted` and core's transaction leaves the collection unchanged.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use athena_core::collection::Collection;
use athena_core::progress::{CancellationToken, JobContext, Progress};
use athena_core::{AppError, AppErrorKind, OpOutput};
use tauri_specta::Event;

use super::ops::op_changes_event;
use super::state::AppState;
use crate::events::ProgressEvent;

/// Minimum time between two progress events of one job (the final update is always sent).
pub const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

/// Running jobs and their cancellation tokens. Tauri-managed.
#[derive(Debug, Clone, Default)]
pub struct JobRegistry(Arc<Mutex<HashMap<u32, CancellationToken>>>);

/// Removes its job from the registry when dropped (completion, failure or panic).
#[derive(Debug)]
pub struct JobGuard {
    registry: JobRegistry,
    job_id: u32,
    token: CancellationToken,
}

impl JobGuard {
    pub fn token(&self) -> &CancellationToken {
        &self.token
    }
}

impl Drop for JobGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.registry.0.lock() {
            map.remove(&self.job_id);
        }
    }
}

impl JobRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    fn map(&self) -> Result<std::sync::MutexGuard<'_, HashMap<u32, CancellationToken>>, AppError> {
        self.0
            .lock()
            .map_err(|_| AppError::internal("job registry poisoned by an earlier panic"))
    }

    /// Registers `job_id`. Ids are chosen by the UI; a duplicate running id is rejected.
    pub fn start(&self, job_id: u32) -> Result<JobGuard, AppError> {
        let mut map = self.map()?;
        if map.contains_key(&job_id) {
            return Err(AppError::new(
                AppErrorKind::InvalidInput,
                format!("job {job_id} is already running"),
            ));
        }
        let token = CancellationToken::new();
        map.insert(job_id, token.clone());
        Ok(JobGuard {
            registry: self.clone(),
            job_id,
            token,
        })
    }

    /// Requests cancellation. Unknown or finished ids are a no-op (the job may just have ended).
    pub fn cancel(&self, job_id: u32) -> Result<bool, AppError> {
        Ok(match self.map()?.get(&job_id) {
            Some(token) => {
                token.cancel();
                true
            }
            None => false,
        })
    }

    /// Whether `job_id` is running.
    pub fn is_running(&self, job_id: u32) -> bool {
        self.map().map(|m| m.contains_key(&job_id)).unwrap_or(false)
    }
}

/// Drops progress updates that arrive within [`PROGRESS_INTERVAL`] of the last one sent,
/// except the final one (`current == total`).
pub fn throttled(
    interval: Duration,
    send: impl Fn(&Progress) + Send + Sync + 'static,
) -> impl Fn(&Progress) + Send + Sync + 'static {
    let last: Mutex<Option<Instant>> = Mutex::new(None);
    move |p: &Progress| {
        let now = Instant::now();
        let finished = p.total.is_some_and(|t| p.current >= t);
        let due = match last.lock() {
            Ok(mut last) => {
                let due = finished || last.is_none_or(|t| now.duration_since(t) >= interval);
                if due {
                    *last = Some(now);
                }
                due
            }
            Err(_) => true,
        };
        if due {
            send(p);
        }
    }
}

/// A [`JobContext`] for `guard` whose progress goes to `send`, throttled.
pub fn job_context(
    guard: &JobGuard,
    send: impl Fn(&Progress) + Send + Sync + 'static,
) -> JobContext {
    JobContext::new(guard.token().clone(), throttled(PROGRESS_INTERVAL, send))
}

pub(crate) fn emit_progress<R, E>(
    window: &E,
    job_id: u32,
) -> impl Fn(&Progress) + Send + Sync + 'static
where
    R: tauri::Runtime,
    E: tauri::Emitter<R> + tauri::Manager<R> + Clone + Send + Sync + 'static,
{
    let window = window.clone();
    move |p: &Progress| {
        let event = ProgressEvent {
            job_id,
            progress: p.clone(),
        };
        if let Err(err) = event.emit(&window) {
            eprintln!("progress emit failed: {err}");
        }
    }
}

/// Runs `f` as job `job_id` on a blocking thread with the open collection. Progress goes to
/// all windows as `progress` events.
pub async fn with_col_job<T, F, R>(
    window: &tauri::Window<R>,
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    f: F,
) -> Result<T, AppError>
where
    R: tauri::Runtime,
    T: Send + 'static,
    F: FnOnce(&mut Collection, &JobContext) -> Result<T, AppError> + Send + 'static,
{
    run_job(
        state,
        jobs,
        job_id,
        emit_progress::<R, _>(window, job_id),
        f,
    )
    .await
}

/// [`with_col_job`] for mutations: also broadcasts `op_changes` (see [`super::ops::mutate`]).
pub async fn mutate_job<T, F, R>(
    window: &tauri::Window<R>,
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    f: F,
) -> Result<OpOutput<T>, AppError>
where
    R: tauri::Runtime,
    T: Send + 'static,
    F: FnOnce(&mut Collection, &JobContext) -> Result<OpOutput<T>, AppError> + Send + 'static,
{
    let out = with_col_job(window, state, jobs, job_id, f).await?;
    if let Some(event) = op_changes_event(&out, window.label())
        && let Err(err) = event.emit(window)
    {
        eprintln!("op_changes emit failed: {err}");
    }
    Ok(out)
}

/// Runtime-free core of the job helpers (unit-tested).
pub async fn run_job<T, F>(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
    f: F,
) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce(&mut Collection, &JobContext) -> Result<T, AppError> + Send + 'static,
{
    let guard = jobs.start(job_id)?;
    let job = job_context(&guard, send);
    state
        .run_blocking(move |s| {
            let _guard = guard; // unregisters when the job ends, even on error
            s.with_col_blocking(|col| f(col, &job))
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use athena_core::time::FixedClock;
    use std::sync::mpsc;

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(athena_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        );
        st.open_on_launch().unwrap();
        st
    }

    fn block<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn registry_tracks_and_cancels_jobs() {
        let jobs = JobRegistry::new();
        let guard = jobs.start(7).unwrap();
        assert!(jobs.is_running(7));
        assert_eq!(
            jobs.start(7).unwrap_err().kind,
            AppErrorKind::InvalidInput,
            "duplicate running id"
        );
        assert!(jobs.cancel(7).unwrap());
        assert!(guard.token().is_cancelled());
        drop(guard);
        assert!(!jobs.is_running(7));
        assert!(!jobs.cancel(7).unwrap(), "finished job: no-op");
        jobs.start(7).unwrap(); // id reusable after completion
    }

    #[test]
    fn progress_reaches_the_sink_and_job_unregisters() {
        let dir = TempDir::new("jobs-progress");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let jobs2 = jobs.clone();
        let out = block(run_job(
            &st,
            &jobs,
            1,
            move |p| {
                let _ = tx.lock().unwrap().send(p.clone());
            },
            move |_col, job| {
                assert!(jobs2.is_running(1));
                job.report("progress.test", 0, Some(3));
                job.report("progress.test", 1, Some(3)); // throttled away
                job.report("progress.test", 3, Some(3)); // final: always sent
                Ok(42)
            },
        ))
        .unwrap();
        assert_eq!(out, 42);
        let seen: Vec<u32> = rx.try_iter().map(|p| p.current).collect();
        // First and final updates always arrive (the middle one depends on timing).
        assert_eq!(seen.first(), Some(&0));
        assert_eq!(seen.last(), Some(&3));
        assert!(!jobs.is_running(1));
    }

    #[test]
    fn cancelled_check_database_leaves_collection_unchanged() {
        let dir = TempDir::new("jobs-cancel");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        block(with_col_job_test(&st, |col| {
            col.add_deck("Keep").map(|_| ())
        }))
        .unwrap();
        let before = block(with_col_job_test(&st, |col| Ok(col.undo_status()))).unwrap();
        let decks_before = block(with_col_job_test(&st, |col| col.get_all_decks())).unwrap();

        let jobs2 = jobs.clone();
        let err = block(run_job(
            &st,
            &jobs,
            9,
            |_| {},
            move |col, job| {
                // The UI's Cancel arrives while the job runs.
                assert!(jobs2.cancel(9).unwrap());
                col.check_database(job)
            },
        ))
        .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Interrupted);
        assert!(!jobs.is_running(9));

        let after = block(with_col_job_test(&st, |col| Ok(col.undo_status()))).unwrap();
        let decks_after = block(with_col_job_test(&st, |col| col.get_all_decks())).unwrap();
        assert_eq!(before, after, "no undo entry: nothing committed");
        assert_eq!(decks_before, decks_after);
    }

    #[test]
    fn throttle_drops_bursts_but_keeps_the_final_update() {
        let sent = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&sent);
        let f = throttled(Duration::from_secs(3600), move |p: &Progress| {
            sink.lock().unwrap().push(p.current)
        });
        for current in 0..=10 {
            f(&Progress {
                label: "progress.test".into(),
                current,
                total: Some(10),
            });
        }
        assert_eq!(*sent.lock().unwrap(), vec![0, 10]);
    }

    #[test]
    fn failed_job_unregisters() {
        let dir = TempDir::new("jobs-fail");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let err = block(run_job(
            &st,
            &jobs,
            2,
            |_| {},
            |_col, _job| -> Result<(), _> { Err(AppError::invalid_input("boom")) },
        ))
        .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
        assert!(!jobs.is_running(2));
    }

    fn with_col_job_test<T: Send + 'static>(
        st: &AppState,
        f: impl FnOnce(&mut Collection) -> Result<T, AppError> + Send + 'static,
    ) -> impl std::future::Future<Output = Result<T, AppError>> {
        super::super::state::with_col(st, f)
    }
}
