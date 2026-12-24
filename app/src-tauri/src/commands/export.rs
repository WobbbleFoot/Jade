//! `export_*` commands. Owner: interop-parity. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5) through the P09.02/P09.03 helpers. The managed-state parameters are
//! invisible to the TS bindings. Signatures are contract (`docs/contracts/ipc.md`); changing
//! one is a CCR.

use jade_core::AppError;
use jade_core::progress::JobContext;
use tauri::State;

use crate::profile::{AppState, JobRegistry, with_col, with_col_job};

/// Exports an .apkg. (core step P08.04)
#[tauri::command]
#[specta::specta]
pub async fn export_apkg(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    out_path: String,
    options: jade_core::import_export::ExportAnkiPackageOptions,
    job_id: u32,
) -> Result<u32, AppError> {
    with_col_job(&window, &state, &jobs, job_id, move |col, job| {
        col.export_apkg(std::path::Path::new(&out_path), options, job)
    })
    .await
}

/// Exports a .colpkg; returns the media files left out for their names. (core step P08.05)
#[tauri::command]
#[specta::specta]
pub async fn export_colpkg(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    out_path: String,
    include_media: bool,
    legacy: bool,
    job_id: u32,
) -> Result<Vec<String>, AppError> {
    with_col_job(&window, &state, &jobs, job_id, move |col, job| {
        col.export_colpkg(std::path::Path::new(&out_path), include_media, legacy, job)
    })
    .await
}

/// Exports notes as TSV; `job_id` gives progress and cancel (CCR-17). (core step P08.06)
#[tauri::command]
#[specta::specta]
pub async fn export_note_csv(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    out_path: String,
    options: jade_core::import_export::ExportNoteCsvOptions,
    job_id: Option<u32>,
) -> Result<u32, AppError> {
    match job_id {
        Some(id) => {
            with_col_job(&window, &state, &jobs, id, move |col, job| {
                col.export_note_csv(std::path::Path::new(&out_path), options, job)
            })
            .await
        }
        None => {
            with_col(&state, move |col| {
                col.export_note_csv(
                    std::path::Path::new(&out_path),
                    options,
                    &JobContext::none(),
                )
            })
            .await
        }
    }
}

/// Forces a backup; returns its path. (core step P08.05)
#[tauri::command]
#[specta::specta]
pub async fn export_backup_now(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<String>, AppError> {
    let (made, works_again) = state
        .run_blocking(|s| {
            let (profile, made) = s.with_profile_blocking(|name, backups, col| {
                std::fs::create_dir_all(backups)?;
                Ok((name.to_owned(), col.maybe_backup(backups, true)?))
            })?;
            Ok((made, s.note_backup(&profile, None)?))
        })
        .await?;
    if works_again {
        super::profiles::announce_health(&app, &state).await;
    }
    Ok(made.map(|path| path.to_string_lossy().into_owned()))
}

/// Backups of the open profile, or of the one that could not be opened. (core step P08.05)
#[tauri::command]
#[specta::specta]
pub async fn export_list_backups(
    state: State<'_, AppState>,
) -> Result<Vec<jade_core::backup::BackupInfo>, AppError> {
    state.run_blocking(|s| s.list_backups()).await
}
