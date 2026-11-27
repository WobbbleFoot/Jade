//! `config_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::{AppError, AppErrorKind};
use tauri::State;

use crate::profile::{AppState, JobRegistry, mutate, mutate_job, with_col};

/// Job id of the deferred FSRS memory-state recompute (A-HOOK-FSRS). Fixed so the UI can
/// listen to its `progress` events and cancel it with `jobs_cancel` without an id handshake.
pub const FSRS_RECOMPUTE_JOB_ID: u32 = u32::MAX - 1;

/// Runs the pending FSRS recompute (if any) as a cancellable job. A cancelled run commits
/// nothing and leaves the marker for the next run/open; an already running job is left alone.
/// The triggering op is already committed, so cancel and "already running" are not errors.
pub(crate) async fn run_pending_fsrs_job(
    window: &tauri::Window,
    state: &AppState,
    jobs: &JobRegistry,
) -> Result<(), AppError> {
    if !with_col(state, |col| col.has_pending_fsrs_recompute()).await? {
        return Ok(());
    }
    match mutate_job(window, state, jobs, FSRS_RECOMPUTE_JOB_ID, |col, job| {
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
) -> Result<athena_core::config::Preferences, AppError> {
    with_col(&state, move |col| col.get_preferences()).await
}

/// Saves settings window values. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_preferences(
    window: tauri::Window,
    state: State<'_, AppState>,
    prefs: athena_core::config::Preferences,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.set_preferences(prefs)).await
}

/// A boolean setting. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_bool(
    state: State<'_, AppState>,
    key: athena_core::config::BoolKey,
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
    key: athena_core::config::BoolKey,
    value: bool,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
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

/// Sets a raw JSON value. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_json(
    window: tauri::Window,
    state: State<'_, AppState>,
    key: String,
    value: serde_json::Value,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.set_config_json(&key, value)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use athena_core::time::FixedClock;
    use std::sync::Arc;

    fn block<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).expect("store"),
            Arc::new(FixedClock::new(athena_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        );
        st.open_on_launch().expect("open");
        st
    }

    #[test]
    fn config_round_trips_and_undoes() {
        use athena_core::config::BoolKey;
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
    use athena_core::config::BoolKey;
    use athena_core::notes::Note;
    use athena_core::time::FixedClock;
    use std::sync::{Arc, Mutex};

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).expect("store"),
            Arc::new(FixedClock::new(athena_core::time::TimestampMillis(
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
                col.add_note(&mut note, athena_core::ids::DeckId(1))?;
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
}
