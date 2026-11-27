//! `maintenance_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, JobRegistry, mutate, mutate_job, with_col};

/// Check Database. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_check_database(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<athena_core::ops::OpOutput<athena_core::dbcheck::CheckDatabaseOutput>, AppError> {
    mutate_job(&window, &state, &jobs, job_id, move |col, job| {
        col.check_database(job)
    })
    .await
}

/// Cards whose question is now empty. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_empty_cards_report(
    state: State<'_, AppState>,
) -> Result<Vec<athena_core::dbcheck::EmptyCardsNote>, AppError> {
    with_col(&state, move |col| col.empty_cards_report()).await
}

/// Deletes empty cards. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_remove_empty_cards(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<athena_core::ids::CardId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| {
        col.remove_empty_cards(&card_ids)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::with_col;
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
    fn check_database_reports_and_unregisters() {
        use crate::profile::jobs::run_job;
        let dir = TempDir::new("cmd-maint");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let out = block(run_job(
            &st,
            &jobs,
            5,
            |_| {},
            |col, job| col.check_database(job),
        ))
        .expect("check");
        assert!(out.output.integrity_ok);
        assert!(!jobs.is_running(5));
    }

    #[test]
    fn check_database_can_be_cancelled() {
        use crate::profile::jobs::run_job;
        use athena_core::AppErrorKind;
        let dir = TempDir::new("cmd-maint-cancel");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let j2 = jobs.clone();
        let err = block(run_job(
            &st,
            &jobs,
            6,
            |_| {},
            move |col, job| {
                assert!(j2.cancel(6).expect("cancel"));
                col.check_database(job)
            },
        ))
        .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Interrupted);
    }

    #[test]
    fn empty_cards_report_and_remove_noop() {
        let dir = TempDir::new("cmd-maint-empty");
        let st = open_state(&dir);
        let report = block(with_col(&st, |col| col.empty_cards_report())).expect("report");
        assert!(report.is_empty());
        let out = block(with_col(&st, |col| col.remove_empty_cards(&[]))).expect("remove");
        assert_eq!(out.output, 0);
    }
}
