//! `config_*` commands. Owner: core-storage. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::progress::Progress;
use jade_core::{AppError, AppErrorKind};
use tauri::State;

use crate::profile::jobs::{emit_progress, run_job};
use crate::profile::{AppState, JobRegistry, mutate, with_col};

/// Job id of the deferred FSRS memory-state recompute (A-HOOK-FSRS). Fixed so the UI can
/// listen to its `progress` events and cancel it with `jobs_cancel` without an id handshake.
pub const FSRS_RECOMPUTE_JOB_ID: u32 = u32::MAX - 1;

/// Runs the pending FSRS recompute (if any) as a cancellable job. A cancelled run commits
/// nothing and leaves the marker for the next run/open; an already running job is left alone.
/// The triggering op is already committed, so cancel and "already running" are not errors.
pub(crate) async fn run_pending_fsrs_job<R: tauri::Runtime>(
    window: &tauri::Window<R>,
    state: &AppState,
    jobs: &JobRegistry,
) -> Result<(), AppError> {
    run_pending_fsrs(state, jobs, emit_progress(window, FSRS_RECOMPUTE_JOB_ID)).await
}

/// Collection open (launch or profile switch): finishes a recompute left pending by a crash,
/// a quit or a cancel. Runs in the background so the open itself never waits for it.
pub(crate) fn resume_pending_fsrs_on_open<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let (state, jobs) = (app.state::<AppState>(), app.state::<JobRegistry>());
        let send = emit_progress(&app, FSRS_RECOMPUTE_JOB_ID);
        if let Err(err) = run_pending_fsrs(&state, &jobs, send).await {
            eprintln!("could not resume the FSRS recompute: {}", err.message);
        }
    });
}

/// Runtime-free core of both entry points (unit-tested).
pub(crate) async fn run_pending_fsrs(
    state: &AppState,
    jobs: &JobRegistry,
    send: impl Fn(&Progress) + Send + Sync + 'static,
) -> Result<(), AppError> {
    let state = &state.pinned();
    if !with_col(state, |col| col.has_pending_fsrs_recompute()).await? {
        return Ok(());
    }
    match run_job(state, jobs, FSRS_RECOMPUTE_JOB_ID, send, |col, job| {
        col.run_pending_fsrs_recompute(job)
    })
    .await
    {
        Ok(_) => Ok(()),
        Err(e)
            if matches!(
                e.kind,
                AppErrorKind::Interrupted | AppErrorKind::InvalidInput
            ) =>
        {
            Ok(())
        }
        Err(e) => Err(e),
    }
}

/// Settings window values. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_preferences(
    state: State<'_, AppState>,
) -> Result<jade_core::config::Preferences, AppError> {
    with_col(&state, move |col| col.get_preferences()).await
}

/// Saves the settings window values that differ from `base`, what the window showed. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_preferences(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    prefs: jade_core::config::Preferences,
    base: jade_core::config::Preferences,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    save_preferences(&window, &state, &jobs, prefs, base).await
}

/// The body of `config_set_preferences` for any runtime, so a test can run it in a mock window.
pub(super) async fn save_preferences<R: tauri::Runtime>(
    window: &tauri::Window<R>,
    state: &AppState,
    jobs: &JobRegistry,
    prefs: jade_core::config::Preferences,
    base: jade_core::config::Preferences,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    let state = &state.pinned();
    let out = mutate(window, state, move |col| {
        col.save_preferences_edits(prefs, &base)
    })
    .await?;
    run_pending_fsrs_job(window, state, jobs).await?;
    Ok(out)
}

/// A boolean setting. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_bool(
    state: State<'_, AppState>,
    key: jade_core::config::BoolKey,
) -> Result<bool, AppError> {
    with_col(&state, move |col| col.get_bool(key)).await
}

/// Sets a boolean setting. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_bool(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    key: jade_core::config::BoolKey,
    value: bool,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    let state = state.pinned();
    let out = mutate(&window, &state, move |col| col.set_bool(key, value)).await?;
    run_pending_fsrs_job(&window, &state, &jobs).await?;
    Ok(out)
}

/// A raw JSON value (UI-only keys like savedSearches). (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_json(
    state: State<'_, AppState>,
    key: String,
) -> Result<Option<serde_json::Value>, AppError> {
    with_col(&state, move |col| col.get_config_json(&key)).await
}

/// Sets a raw JSON value; with `undoable` false there is no undo entry and Undo/Redo stay as they are. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_json(
    window: tauri::Window,
    state: State<'_, AppState>,
    key: String,
    value: serde_json::Value,
    undoable: bool,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    set_json(&window, &state, key, value, undoable).await
}

/// The body of `config_set_json` for any runtime, so a test can run it in a mock window.
pub(super) async fn set_json<R: tauri::Runtime>(
    window: &tauri::Window<R>,
    state: &AppState,
    key: String,
    value: serde_json::Value,
    undoable: bool,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(window, state, move |col| {
        if undoable {
            col.set_config_json(&key, value)
        } else {
            col.set_config_json_no_undo(&key, value)
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::time::FixedClock;
    use std::sync::Arc;

    fn block<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).expect("store"),
            Arc::new(FixedClock::new(jade_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        );
        st.open_on_launch().expect("open");
        st
    }

    #[test]
    fn config_round_trips_and_undoes() {
        use jade_core::config::BoolKey;
        let dir = TempDir::new("cmd-config");
        let st = open_state(&dir);
        let before =
            block(with_col(&st, |col| col.get_bool(BoolKey::AddToCurrentDeck))).expect("get");
        block(with_col(&st, move |col| {
            col.set_bool(BoolKey::AddToCurrentDeck, !before)
        }))
        .expect("set");
        let now = block(with_col(&st, |col| col.get_bool(BoolKey::AddToCurrentDeck))).expect("get");
        assert_eq!(now, !before);
        block(with_col(&st, |col| col.undo())).expect("undo");
        let back =
            block(with_col(&st, |col| col.get_bool(BoolKey::AddToCurrentDeck))).expect("get");
        assert_eq!(back, before);

        let v = serde_json::json!({"a": [1, 2]});
        let v2 = v.clone();
        block(with_col(&st, move |col| {
            col.set_config_json("savedSearches", v2)
        }))
        .expect("set");
        let got = block(with_col(&st, |col| col.get_config_json("savedSearches"))).expect("get");
        assert_eq!(got, Some(v));

        let prefs = block(with_col(&st, |col| col.get_preferences())).expect("prefs");
        block(with_col(&st, move |col| col.set_preferences(prefs))).expect("set prefs");
    }
}

#[cfg(test)]
mod fsrs_job_tests {
    use super::*;
    use crate::profile::{ProfileStore, jobs::run_job, store::tests::TempDir};
    use jade_core::config::BoolKey;
    use jade_core::notes::Note;
    use jade_core::time::FixedClock;
    use std::sync::{Arc, Mutex};

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).expect("store"),
            Arc::new(FixedClock::new(jade_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        );
        st.open_on_launch().expect("open");
        st
    }

    fn block<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn recompute_runs_as_a_job_with_progress_and_cancel_keeps_marker() {
        let dir = TempDir::new("fsrs-job");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        block(with_col(&st, |col| {
            let nt = col
                .get_notetype_by_name("Basic")?
                .ok_or_else(|| AppError::internal("no Basic"))?;
            for i in 0..300 {
                let mut note = Note {
                    notetype_id: nt.id,
                    fields: vec![format!("f{i}"), "b".into()],
                    ..Note::default()
                };
                col.add_note(&mut note, jade_core::ids::DeckId(1))?;
            }
            col.set_bool(BoolKey::Fsrs, false)?;
            col.set_bool(BoolKey::Fsrs, true).map(|_| ())
        }))
        .expect("setup");
        // The config op returned with the recompute still pending.
        assert!(block(with_col(&st, |c| c.has_pending_fsrs_recompute())).expect("pending"));

        // Cancel arrives while the job runs: nothing commits, the marker stays.
        let jobs2 = jobs.clone();
        let err = block(run_job(
            &st,
            &jobs,
            FSRS_RECOMPUTE_JOB_ID,
            |_| {},
            move |col, job| {
                assert!(jobs2.cancel(FSRS_RECOMPUTE_JOB_ID).expect("cancel"));
                col.run_pending_fsrs_recompute(job)
            },
        ))
        .expect_err("cancelled");
        assert_eq!(err.kind, AppErrorKind::Interrupted);
        assert!(block(with_col(&st, |c| c.has_pending_fsrs_recompute())).expect("pending"));

        // Re-run reports progress up to the total and clears the marker.
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&seen);
        block(run_job(
            &st,
            &jobs,
            FSRS_RECOMPUTE_JOB_ID,
            move |p| {
                if let Ok(mut s) = sink.lock() {
                    s.push((p.current, p.total));
                }
            },
            |col, job| col.run_pending_fsrs_recompute(job),
        ))
        .expect("job");
        assert_eq!(
            seen.lock().expect("seen").last().copied(),
            Some((300, Some(300)))
        );
        assert!(!block(with_col(&st, |c| c.has_pending_fsrs_recompute())).expect("pending"));
        assert!(!jobs.is_running(FSRS_RECOMPUTE_JOB_ID));
    }

    fn seed_pending(st: &AppState) {
        block(with_col(st, |col| {
            let nt = col
                .get_notetype_by_name("Basic")?
                .ok_or_else(|| AppError::internal("no Basic"))?;
            let mut note = Note {
                notetype_id: nt.id,
                fields: vec!["f".into(), "b".into()],
                ..Note::default()
            };
            col.add_note(&mut note, jade_core::ids::DeckId(1))?;
            col.set_bool(BoolKey::Fsrs, false)?;
            col.set_bool(BoolKey::Fsrs, true).map(|_| ())
        }))
        .expect("setup");
    }

    fn pending(st: &AppState) -> bool {
        block(with_col(st, |c| c.has_pending_fsrs_recompute())).expect("pending")
    }

    fn counter() -> (Arc<Mutex<u32>>, impl Fn(&Progress) + Send + Sync + 'static) {
        let n = Arc::new(Mutex::new(0));
        let sink = Arc::clone(&n);
        (n, move |_: &Progress| {
            if let Ok(mut n) = sink.lock() {
                *n += 1;
            }
        })
    }

    /// #68: the Settings switch goes through whole preferences; it must run the recompute too.
    #[test]
    fn saving_the_fsrs_switch_in_preferences_runs_the_recompute() {
        let dir = TempDir::new("fsrs-prefs");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        seed_pending(&st);
        block(run_pending_fsrs(&st, &jobs, |_| {})).expect("settle");
        let app = tauri::test::mock_builder()
            .build(crate::app_context())
            .expect("app");
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(crate::events::all())
            .mount_events(&app);
        let main = crate::shell::frame_ipc::window(&app, "main");
        let window = AsRef::<tauri::Webview<_>>::as_ref(&main).window();
        let base = block(with_col(&st, |c| c.get_preferences())).expect("prefs");
        let mut prefs = base.clone();
        prefs.fsrs = !base.fsrs;
        let turned = prefs.fsrs;
        block(save_preferences(&window, &st, &jobs, prefs, base)).expect("save");
        assert!(!pending(&st), "the job ran");
        // Its own undo step, on top of the switch's: undoing it leaves the switch and the marker.
        let undone = block(with_col(&st, |c| c.undo())).expect("undo");
        assert!(pending(&st), "{:?} was not the recompute", undone.op);
        let now = block(with_col(&st, |c| c.get_bool(BoolKey::Fsrs))).expect("fsrs");
        assert_eq!(now, turned);
    }

    #[test]
    fn open_finishes_a_pending_recompute_once() {
        let dir = TempDir::new("fsrs-resume");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        seed_pending(&st);
        assert!(pending(&st));
        let (n, send) = counter();
        block(run_pending_fsrs(&st, &jobs, send)).expect("resume");
        assert!(!pending(&st));
        assert!(*n.lock().expect("n") > 0, "job reported progress");
        // A second open finds nothing to do and runs no job.
        let (n2, send2) = counter();
        block(run_pending_fsrs(&st, &jobs, send2)).expect("again");
        assert_eq!(*n2.lock().expect("n"), 0);
    }

    #[test]
    fn open_after_an_interrupted_run_finishes_it() {
        let dir = TempDir::new("fsrs-resume-crash");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        seed_pending(&st);
        // The first run dies mid-job: rolled back, marker stays.
        let jobs2 = jobs.clone();
        let err = block(run_job(
            &st,
            &jobs,
            FSRS_RECOMPUTE_JOB_ID,
            |_| {},
            move |col, job| {
                jobs2.cancel(FSRS_RECOMPUTE_JOB_ID).expect("cancel");
                col.run_pending_fsrs_recompute(job)
            },
        ))
        .expect_err("interrupted");
        assert_eq!(err.kind, AppErrorKind::Interrupted);
        assert!(pending(&st));
        block(run_pending_fsrs(&st, &jobs, |_| {})).expect("resume");
        assert!(!pending(&st));
    }

    #[test]
    fn open_leaves_a_running_job_alone() {
        let dir = TempDir::new("fsrs-resume-running");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        seed_pending(&st);
        let _running = jobs.start(FSRS_RECOMPUTE_JOB_ID).expect("start");
        let (n, send) = counter();
        block(run_pending_fsrs(&st, &jobs, send)).expect("no error");
        assert!(pending(&st), "the other job owns the work");
        assert_eq!(*n.lock().expect("n"), 0);
    }

    #[test]
    fn open_without_a_marker_runs_nothing() {
        let dir = TempDir::new("fsrs-resume-none");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let (n, send) = counter();
        block(run_pending_fsrs(&st, &jobs, send)).expect("noop");
        assert_eq!(*n.lock().expect("n"), 0);
        assert!(!jobs.is_running(FSRS_RECOMPUTE_JOB_ID));
    }
}
