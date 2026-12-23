//! `maintenance_*` commands. Owner: core-storage. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::dbcheck::CheckDatabaseOutput;
use jade_core::progress::Progress;
use jade_core::{AppError, OpOutput};
use tauri::State;

use super::import::{after_backup, announce};
use crate::profile::jobs::emit_progress;
use crate::profile::{AppState, JobRegistry, mutate, with_col};

/// Check Database. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_check_database(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<jade_core::ops::OpOutput<jade_core::dbcheck::CheckDatabaseOutput>, AppError> {
    let send = emit_progress::<tauri::Wry, _>(&window, job_id);
    let out = check_after_backup(&state, &jobs, job_id, send).await?;
    announce(&window, &out);
    Ok(out)
}

/// The check may delete and rewrite rows, and rebuilds the file (`VACUUM`), which undo can't take
/// back: no backup, no check.
async fn check_after_backup(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
) -> Result<OpOutput<CheckDatabaseOutput>, AppError> {
    after_backup(
        state,
        jobs,
        job_id,
        send,
        || Ok(()),
        |col, job, _| col.check_database(job),
    )
    .await
}

/// Cards whose question is now empty. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_empty_cards_report(
    state: State<'_, AppState>,
) -> Result<Vec<jade_core::dbcheck::EmptyCardsNote>, AppError> {
    with_col(&state, move |col| col.empty_cards_report()).await
}

/// Deletes empty cards. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_remove_empty_cards(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<jade_core::ids::CardId>,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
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

    fn backups(st: &AppState) -> usize {
        st.with_profile_blocking(|_, folder, _| jade_core::backup::list_backups(folder))
            .expect("backups")
            .len()
    }

    /// Something for the check to repair: a tag no note uses.
    fn unused_tag(st: &AppState) {
        st.with_col_blocking(|col| {
            let mut note = jade_core::notes::Note {
                notetype_id: col.get_notetype_names()?[0].id,
                fields: vec!["q".into(), "a".into()],
                tags: vec!["gone".into()],
                ..Default::default()
            };
            col.add_note(&mut note, jade_core::ids::DeckId(1))?;
            col.remove_notes(&[note.id])
        })
        .expect("tag");
    }

    fn tags(st: &AppState) -> usize {
        st.with_col_blocking(|col| Ok(col.tag_tree()?.len()))
            .expect("tags")
    }

    #[test]
    fn check_database_is_backed_up_first() {
        let dir = TempDir::new("cmd-maint-backup");
        let st = open_state(&dir);
        unused_tag(&st);
        assert_eq!((backups(&st), tags(&st)), (0, 1));
        let out = block(check_after_backup(&st, &JobRegistry::new(), 7, |_| {})).expect("check");
        assert_eq!(out.output.problems, [("dbcheck.tagsRemoved".to_owned(), 1)]);
        assert_eq!((backups(&st), tags(&st)), (1, 0));
    }

    #[test]
    fn a_failed_backup_stops_the_check_before_any_repair() {
        let dir = TempDir::new("cmd-maint-backup-fails");
        let st = open_state(&dir);
        unused_tag(&st);
        let folder = st
            .with_profile_blocking(|_, folder, _| Ok(folder.to_path_buf()))
            .expect("folder");
        // A file where the backup folder belongs.
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::write(&folder, "x").expect("block the folder");
        let err = block(check_after_backup(&st, &JobRegistry::new(), 7, |_| {})).unwrap_err();
        assert_eq!(err.kind, jade_core::AppErrorKind::Io, "{}", err.message);
        assert_eq!(tags(&st), 1, "nothing repaired");
    }

    #[test]
    fn check_database_can_be_cancelled() {
        use crate::profile::jobs::run_job;
        use jade_core::AppErrorKind;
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
