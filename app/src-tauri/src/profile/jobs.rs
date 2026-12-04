//! Background jobs (P09.03, ADR-0007): a registry of running jobs keyed by `job_id`, cooperative
//! cancellation (`jobs_cancel`) and throttled `progress` events.
//!
//! Job ids (JOBID-CROSS-WINDOW): the UI asks `jobs_new_id` for an id, unique per process so two
//! windows or a reloaded page never collide, and passes it to the job command. The registry
//! records the asking window; `jobs_cancel` from another window is a no-op. Ids below
//! [`FIRST_ISSUED`] (the legacy UI counter) and from [`SYSTEM_BASE`] up (Rust-owned jobs) start
//! without being issued and have no owner.
//!
//! Early cancel (JOB-CANCEL-EARLY): the owner's `jobs_cancel` can arrive before the job command
//! (the UI awaits its progress listener first, and Tauri does not order two invokes). A cancel of
//! an issued id that has not started yet is remembered on the reservation, and `start` then fails
//! with `Interrupted` before any work. A cancelled reservation pushed out by
//! [`RESERVATION_CAP`] is forgotten like any other: its `start` fails as "not issued".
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

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use jade_core::collection::Collection;
use jade_core::progress::{CancellationToken, JobContext, Progress};
use jade_core::{AppError, AppErrorKind, OpOutput};
use tauri_specta::Event;

use super::ops::op_changes_event;
use super::state::AppState;
use crate::events::ProgressEvent;

/// Minimum time between two progress events of one job (the final update is always sent).
pub const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);
/// First id [`JobRegistry::new_id`] hands out. Ids below it are the transitional legacy range
/// (the UI's own counter, accepted un-issued until JOBID-STRICT).
pub const FIRST_ISSUED: u32 = 1 << 20;
/// Ids from here up are Rust-owned system jobs (e.g. the deferred FSRS recompute), accepted
/// un-issued and cancellable from any window. Never handed out by `new_id`.
pub const SYSTEM_BASE: u32 = u32::MAX - 15;
/// Most ids issued but not yet started that the registry remembers; the lowest is forgotten
/// first, so a window that asks for ids and never starts them cannot grow the map.
pub const RESERVATION_CAP: usize = 256;

/// Job ids, their owners and the running jobs' cancellation tokens. Tauri-managed.
#[derive(Debug, Clone, Default)]
pub struct JobRegistry(Arc<Mutex<Inner>>);

#[derive(Debug)]
struct Inner {
    next: u32,
    /// Issued, not yet started.
    reserved: BTreeMap<u32, Reservation>,
    running: HashMap<u32, Running>,
}

impl Default for Inner {
    fn default() -> Self {
        Self {
            next: FIRST_ISSUED,
            reserved: BTreeMap::new(),
            running: HashMap::new(),
        }
    }
}

#[derive(Debug)]
struct Reservation {
    /// The window that was issued the id.
    owner: String,
    /// Cancelled before it started: `start` refuses it with `Interrupted`.
    cancelled: bool,
}

#[derive(Debug)]
struct Running {
    token: CancellationToken,
    /// The window that was issued the id; `None` for legacy and system ids.
    owner: Option<String>,
}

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
        if let Ok(mut inner) = self.registry.0.lock() {
            inner.running.remove(&self.job_id);
        }
    }
}

impl JobRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    fn inner(&self) -> Result<std::sync::MutexGuard<'_, Inner>, AppError> {
        self.0
            .lock()
            .map_err(|_| AppError::internal("job registry poisoned by an earlier panic"))
    }

    /// Issues a job id to window `owner`: unique for the life of the process and never in the
    /// legacy or system range.
    pub fn new_id(&self, owner: &str) -> Result<u32, AppError> {
        let mut inner = self.inner()?;
        let id = inner.next;
        if id >= SYSTEM_BASE {
            return Err(AppError::internal("job ids exhausted"));
        }
        inner.next = id + 1;
        if inner.reserved.len() >= RESERVATION_CAP {
            inner.reserved.pop_first();
        }
        inner.reserved.insert(
            id,
            Reservation {
                owner: owner.to_owned(),
                cancelled: false,
            },
        );
        Ok(id)
    }

    /// Registers `job_id`. A running id is rejected; an id in the issued range must come from
    /// [`Self::new_id`] and is single-use. Legacy and system ids start without being issued.
    /// An issued id cancelled before it started is consumed and fails with `Interrupted`.
    pub fn start(&self, job_id: u32) -> Result<JobGuard, AppError> {
        let mut inner = self.inner()?;
        if inner.running.contains_key(&job_id) {
            return Err(AppError::new(
                AppErrorKind::InvalidInput,
                format!("job {job_id} is already running"),
            ));
        }
        let owner = if (FIRST_ISSUED..SYSTEM_BASE).contains(&job_id) {
            let reservation = inner.reserved.remove(&job_id).ok_or_else(|| {
                AppError::new(
                    AppErrorKind::InvalidInput,
                    format!("job {job_id} was not issued"),
                )
            })?;
            if reservation.cancelled {
                return Err(AppError::interrupted());
            }
            Some(reservation.owner)
        } else {
            None
        };
        let token = CancellationToken::new();
        inner.running.insert(
            job_id,
            Running {
                token: token.clone(),
                owner,
            },
        );
        Ok(JobGuard {
            registry: self.clone(),
            job_id,
            token,
        })
    }

    /// Requests cancellation. An issued id not yet started is cancelled on arrival. Unknown or
    /// finished ids are a no-op (the job may just have ended).
    pub fn cancel(&self, job_id: u32) -> Result<bool, AppError> {
        let mut inner = self.inner()?;
        if let Some(job) = inner.running.get(&job_id) {
            job.token.cancel();
            return Ok(true);
        }
        Ok(match inner.reserved.get_mut(&job_id) {
            Some(reservation) => {
                reservation.cancelled = true;
                true
            }
            None => false,
        })
    }

    /// [`Self::cancel`] on behalf of window `label`: only the window that was issued the id may
    /// cancel it; unowned (legacy and system) jobs anyone may. Another window's job is the same
    /// silent no-op as an unknown id, so it reveals nothing about that window's jobs.
    pub fn cancel_from(&self, label: &str, job_id: u32) -> Result<bool, AppError> {
        let mut inner = self.inner()?;
        if let Some(job) = inner.running.get(&job_id) {
            if job.owner.as_deref().is_none_or(|owner| owner == label) {
                job.token.cancel();
                return Ok(true);
            }
            return Ok(false);
        }
        Ok(match inner.reserved.get_mut(&job_id) {
            Some(reservation) if reservation.owner == label => {
                reservation.cancelled = true;
                true
            }
            _ => false,
        })
    }

    /// Whether `job_id` is running.
    pub fn is_running(&self, job_id: u32) -> bool {
        self.inner()
            .map(|inner| inner.running.contains_key(&job_id))
            .unwrap_or(false)
    }

    #[cfg(test)]
    fn set_next_for_test(&self, next: u32) {
        if let Ok(mut inner) = self.inner() {
            inner.next = next;
        }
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
    use crate::commands::config::FSRS_RECOMPUTE_JOB_ID;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::time::FixedClock;
    use std::sync::mpsc;

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(jade_core::time::TimestampMillis(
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

    // ---- JOBID-CROSS-WINDOW: ids issued by the registry, cancel scoped to the owner ----

    const MAIN: &str = "main";
    const OPTIONS: &str = "deck-options";

    fn kind_and_message(err: AppError) -> (AppErrorKind, String) {
        (err.kind, err.message)
    }

    #[test]
    fn two_windows_starting_at_the_same_counter_value_both_run() {
        // Today each webview has its own counter, so main and deck-options both send their
        // first id and the second `start` is refused. Issued ids never collide.
        let jobs = JobRegistry::new();
        let a = jobs.new_id(MAIN).unwrap();
        let b = jobs.new_id(OPTIONS).unwrap();
        let ga = jobs.start(a).unwrap();
        let gb = jobs.start(b).unwrap();
        assert_ne!(a, b);
        assert!(jobs.is_running(a) && jobs.is_running(b));
        drop((ga, gb));
    }

    #[test]
    fn issued_ids_are_unique_across_threads() {
        let jobs = JobRegistry::new();
        let threads: Vec<_> = (0..8)
            .map(|t| {
                let jobs = jobs.clone();
                std::thread::spawn(move || {
                    let owner = format!("w{t}");
                    (0..1000)
                        .map(|_| jobs.new_id(&owner).unwrap())
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        let all: Vec<u32> = threads
            .into_iter()
            .flat_map(|t| t.join().unwrap())
            .collect();
        let distinct: std::collections::HashSet<_> = all.iter().copied().collect();
        assert_eq!(distinct.len(), 8000);
        assert!(
            all.iter()
                .all(|&id| (FIRST_ISSUED..SYSTEM_BASE).contains(&id))
        );
    }

    #[test]
    fn unissued_middle_range_id_is_rejected() {
        let jobs = JobRegistry::new();
        let (kind, msg) = kind_and_message(jobs.start(FIRST_ISSUED + 5).unwrap_err());
        assert_eq!(kind, AppErrorKind::InvalidInput);
        assert!(msg.contains("was not issued"), "{msg}");
        assert!(!jobs.is_running(FIRST_ISSUED + 5));
    }

    #[test]
    fn issued_id_is_single_use() {
        let jobs = JobRegistry::new();
        let id = jobs.new_id(MAIN).unwrap();
        let guard = jobs.start(id).unwrap();
        let (kind, msg) = kind_and_message(jobs.start(id).unwrap_err());
        assert_eq!(kind, AppErrorKind::InvalidInput);
        assert!(msg.contains("already running"), "{msg}");
        drop(guard);
        let (kind, msg) = kind_and_message(jobs.start(id).unwrap_err());
        assert_eq!(kind, AppErrorKind::InvalidInput);
        assert!(msg.contains("was not issued"), "{msg}");
    }

    #[test]
    fn legacy_and_system_ids_still_start_and_reject_duplicates() {
        let jobs = JobRegistry::new();
        for id in [
            0,
            1000,
            FIRST_ISSUED - 1,
            SYSTEM_BASE,
            FSRS_RECOMPUTE_JOB_ID,
            u32::MAX,
        ] {
            let guard = jobs.start(id).unwrap_or_else(|e| panic!("{id}: {e:?}"));
            assert_eq!(
                jobs.start(id).unwrap_err().kind,
                AppErrorKind::InvalidInput,
                "duplicate {id}"
            );
            drop(guard);
            jobs.start(id).unwrap(); // reusable after completion, as before
        }
    }

    #[test]
    fn a_window_cancels_only_its_own_jobs() {
        let jobs = JobRegistry::new();
        let a = jobs.new_id(MAIN).unwrap();
        let b = jobs.new_id(OPTIONS).unwrap();
        let ga = jobs.start(a).unwrap();
        let gb = jobs.start(b).unwrap();
        assert!(!jobs.cancel_from(MAIN, b).unwrap(), "foreign job: no-op");
        assert!(!gb.token().is_cancelled());
        assert!(jobs.cancel_from(MAIN, a).unwrap());
        assert!(ga.token().is_cancelled());
        assert!(jobs.cancel_from(OPTIONS, b).unwrap());
        assert!(gb.token().is_cancelled());
        assert!(
            !jobs.cancel_from(MAIN, FIRST_ISSUED + 999).unwrap(),
            "unknown"
        );
    }

    #[test]
    fn system_and_legacy_jobs_are_cancellable_by_any_window() {
        const { assert!(FSRS_RECOMPUTE_JOB_ID >= SYSTEM_BASE) };
        let jobs = JobRegistry::new();
        let system = jobs.start(FSRS_RECOMPUTE_JOB_ID).unwrap();
        let legacy = jobs.start(1000).unwrap();
        assert!(jobs.cancel_from("settings", FSRS_RECOMPUTE_JOB_ID).unwrap());
        assert!(system.token().is_cancelled());
        assert!(jobs.cancel_from(OPTIONS, 1000).unwrap());
        assert!(legacy.token().is_cancelled());
    }

    #[test]
    fn two_concurrent_jobs_keep_their_progress_and_cancel_apart() {
        let dir = TempDir::new("jobs-two");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let a = jobs.new_id(MAIN).unwrap();
        let b = jobs.new_id(OPTIONS).unwrap();

        // The collection serialises the bodies. The first body waits until the other job is
        // registered too, so both are in the registry at once; then the deck-options window
        // cancels its own job b, whichever body runs first.
        let first_done = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let body = |me: u32, other: u32, jobs: JobRegistry| {
            let first_done = Arc::clone(&first_done);
            move |_col: &mut Collection, job: &JobContext| -> Result<u32, AppError> {
                let seq = std::sync::atomic::Ordering::SeqCst;
                if !first_done.load(seq) {
                    let deadline = Instant::now() + Duration::from_secs(10);
                    while !jobs.is_running(other) && Instant::now() < deadline {
                        std::thread::sleep(Duration::from_millis(1));
                    }
                    assert!(jobs.is_running(other), "both jobs registered at once");
                }
                // The other body cannot start before this one returns (one collection).
                first_done.store(true, seq);
                assert!(!jobs.cancel_from(MAIN, b).unwrap(), "main cannot cancel b");
                jobs.cancel_from(OPTIONS, b).unwrap();
                job.report(&format!("progress.job{me}"), 0, Some(1));
                job.check_cancelled()?;
                job.report(&format!("progress.job{me}"), 1, Some(1));
                Ok(me)
            }
        };
        let sink = |tx: mpsc::Sender<String>| {
            let tx = Mutex::new(tx);
            move |p: &Progress| {
                let _ = tx.lock().unwrap().send(p.label.clone());
            }
        };
        let (txa, rxa) = mpsc::channel();
        let (txb, rxb) = mpsc::channel();
        let (sta, jobsa, bodya) = (st.clone(), jobs.clone(), body(a, b, jobs.clone()));
        let (stb, jobsb, bodyb) = (st.clone(), jobs.clone(), body(b, a, jobs.clone()));
        let (sinka, sinkb) = (sink(txa), sink(txb));
        let ta =
            tauri::async_runtime::spawn(
                async move { run_job(&sta, &jobsa, a, sinka, bodya).await },
            );
        let tb =
            tauri::async_runtime::spawn(
                async move { run_job(&stb, &jobsb, b, sinkb, bodyb).await },
            );
        let ra = block(ta).unwrap();
        let rb = block(tb).unwrap();

        assert_eq!(ra.unwrap(), a, "a runs to completion");
        assert_eq!(rb.unwrap_err().kind, AppErrorKind::Interrupted);
        let own = |rx: mpsc::Receiver<String>, id: u32| {
            let seen: Vec<String> = rx.try_iter().collect();
            assert!(!seen.is_empty());
            assert!(
                seen.iter().all(|l| *l == format!("progress.job{id}")),
                "{seen:?}"
            );
            seen.len()
        };
        assert_eq!(own(rxa, a), 2, "a: first and final update");
        assert_eq!(own(rxb, b), 1, "b: stopped after its first update");
        assert!(!jobs.is_running(a) && !jobs.is_running(b));
    }

    #[test]
    fn reservations_are_capped_and_evict_the_lowest() {
        let jobs = JobRegistry::new();
        let ids: Vec<u32> = (0..=RESERVATION_CAP)
            .map(|_| jobs.new_id(MAIN).unwrap())
            .collect();
        assert_eq!(
            jobs.start(ids[0]).unwrap_err().kind,
            AppErrorKind::InvalidInput,
            "evicted"
        );
        jobs.start(ids[1]).unwrap();
        jobs.start(ids[RESERVATION_CAP]).unwrap();
    }

    #[test]
    fn exhaustion_errors_before_the_system_range() {
        let jobs = JobRegistry::new();
        jobs.set_next_for_test(SYSTEM_BASE - 1);
        assert_eq!(jobs.new_id(MAIN).unwrap(), SYSTEM_BASE - 1);
        let (kind, msg) = kind_and_message(jobs.new_id(MAIN).unwrap_err());
        assert_eq!(kind, AppErrorKind::Internal);
        assert!(msg.contains("exhausted"), "{msg}");
        assert_eq!(
            jobs.new_id(OPTIONS).unwrap_err().kind,
            AppErrorKind::Internal
        );
    }

    #[test]
    fn a_finished_job_frees_its_entry_and_its_id_is_never_reissued() {
        let jobs = JobRegistry::new();
        let id = jobs.new_id(MAIN).unwrap();
        let guard = jobs.start(id).unwrap();
        drop(guard);
        assert!(!jobs.is_running(id));
        assert!(!jobs.cancel_from(MAIN, id).unwrap());
        let next = jobs.new_id(MAIN).unwrap();
        assert!(next > id);
    }

    // ---- JOB-CANCEL-EARLY: a cancel that lands between `jobs_new_id` and `start` ----

    #[test]
    fn a_cancel_before_start_is_remembered() {
        // The UI's Cancel can reach the registry before the job command does (the hook awaits
        // its progress listener first, and Tauri does not order two invokes). It must not be lost.
        let jobs = JobRegistry::new();
        let id = jobs.new_id(MAIN).unwrap();
        assert!(
            jobs.cancel_from(MAIN, id).unwrap(),
            "owner cancels its reserved id"
        );
        let (kind, _) = kind_and_message(jobs.start(id).unwrap_err());
        assert_eq!(kind, AppErrorKind::Interrupted);
        assert!(!jobs.is_running(id));
    }

    #[test]
    fn a_foreign_window_cannot_cancel_a_reserved_id() {
        let jobs = JobRegistry::new();
        let id = jobs.new_id(MAIN).unwrap();
        assert!(
            !jobs.cancel_from(OPTIONS, id).unwrap(),
            "foreign reserved id: no-op"
        );
        let guard = jobs.start(id).unwrap();
        assert!(!guard.token().is_cancelled());
    }

    #[test]
    fn the_unscoped_cancel_marks_any_reservation() {
        let jobs = JobRegistry::new();
        let id = jobs.new_id(OPTIONS).unwrap();
        assert!(jobs.cancel(id).unwrap());
        assert_eq!(jobs.start(id).unwrap_err().kind, AppErrorKind::Interrupted);
        assert_eq!(
            jobs.start(id).unwrap_err().kind,
            AppErrorKind::InvalidInput,
            "a refused id is consumed"
        );
    }

    #[test]
    fn run_job_with_a_pre_cancelled_id_never_runs_its_body() {
        let dir = TempDir::new("jobs-cancel-early");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let id = jobs.new_id(MAIN).unwrap();
        jobs.cancel_from(MAIN, id).unwrap();
        let ran = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let ran2 = Arc::clone(&ran);
        let res = block(run_job(
            &st,
            &jobs,
            id,
            |_| {},
            move |_col, _job| {
                ran2.store(true, std::sync::atomic::Ordering::SeqCst);
                Ok(())
            },
        ));
        assert_eq!(res.unwrap_err().kind, AppErrorKind::Interrupted);
        assert!(
            !ran.load(std::sync::atomic::Ordering::SeqCst),
            "the body never runs"
        );
        assert!(!jobs.is_running(id));
    }

    fn with_col_job_test<T: Send + 'static>(
        st: &AppState,
        f: impl FnOnce(&mut Collection) -> Result<T, AppError> + Send + 'static,
    ) -> impl std::future::Future<Output = Result<T, AppError>> {
        super::super::state::with_col(st, f)
    }
}
