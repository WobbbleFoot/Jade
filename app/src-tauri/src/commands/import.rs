//! `import_*` commands. Owner: interop-parity. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5) through the P09.02/P09.03 helpers. The managed-state parameters are
//! invisible to the TS bindings. Signatures are contract (`docs/contracts/ipc.md`); changing
//! one is a CCR.

use jade_core::AppError;
use tauri::{Manager, State};
use tauri_specta::Event;

use crate::events::ProgressEvent;
use crate::profile::store::COLLECTION_FILE;
use crate::profile::{AppState, JobRegistry, mutate_job, with_col};

/// Media folder name inside a profile folder (see `profile::store` layout).
const MEDIA_FOLDER: &str = "collection.media";

/// Detects package version. (core step P08.01)
#[tauri::command]
#[specta::specta]
pub async fn import_inspect_package(
    path: String,
) -> Result<jade_core::import_export::PackageVersion, AppError> {
    // No collection needed; file I/O runs off the async runtime (ADR-0007).
    tauri::async_runtime::spawn_blocking(move || {
        jade_core::Collection::inspect_package(std::path::Path::new(&path))
    })
    .await
    .map_err(|err| AppError::internal(format!("inspect task failed: {err}")))?
}

/// Imports an .apkg. (core step P08.03)
// Core makes the automatic safety backup first; progress and cancel go through `job_id`.
#[tauri::command]
#[specta::specta]
pub async fn import_apkg(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    path: String,
    options: jade_core::import_export::ImportAnkiPackageOptions,
    job_id: u32,
) -> Result<jade_core::ops::OpOutput<jade_core::import_export::ImportLog>, AppError> {
    mutate_job(&window, &state, &jobs, job_id, move |col, job| {
        col.import_apkg(std::path::Path::new(&path), options, job)
    })
    .await
}

/// CSV header, preview and proposed mapping. (core step P08.06)
#[tauri::command]
#[specta::specta]
pub async fn import_csv_metadata(
    state: State<'_, AppState>,
    path: String,
    delimiter: Option<jade_core::import_export::CsvDelimiter>,
    notetype_id: Option<jade_core::ids::NotetypeId>,
) -> Result<jade_core::import_export::CsvMetadata, AppError> {
    with_col(&state, move |col| {
        col.get_csv_metadata(std::path::Path::new(&path), delimiter, notetype_id)
    })
    .await
}

/// Imports a CSV. (core step P08.06)
#[tauri::command]
#[specta::specta]
pub async fn import_csv(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    path: String,
    metadata: jade_core::import_export::CsvMetadata,
    job_id: u32,
) -> Result<jade_core::ops::OpOutput<jade_core::import_export::ImportLog>, AppError> {
    mutate_job(&window, &state, &jobs, job_id, move |col, job| {
        col.import_csv(std::path::Path::new(&path), metadata, job)
    })
    .await
}

/// Replaces the collection (platform closes/reopens it). (core step P08.05)
// Order: validate the package, forced safety backup of the current collection, close, restore
// (core builds the new collection beside the old one and swaps it in only when complete, so a
// failure or cancel leaves the old collection untouched), then reopen. The profile is reopened
// on failure too. Returns the media files restored.
#[tauri::command]
#[specta::specta]
pub async fn import_colpkg(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    path: String,
    job_id: u32,
) -> Result<u32, AppError> {
    let guard = jobs.start(job_id)?;
    let app = window.app_handle().clone();
    let job = crate::profile::jobs::job_context(&guard, move |p| {
        let event = ProgressEvent {
            job_id,
            progress: p.clone(),
        };
        if let Err(err) = event.emit(&window) {
            eprintln!("progress emit failed: {err}");
        }
    });
    let restored = state
        .run_blocking(move |s| {
            let _guard = guard; // unregisters when the job ends
            restore_colpkg(s, std::path::Path::new(&path), &job)
        })
        .await?;
    // The collection was replaced: every window drops its cached queries (CCR-15).
    if let Some(profile) = state.current()? {
        super::profiles::announce_switched(&app, profile);
        // The restored collection may carry a pending FSRS recompute (FSRS-RESUME-ON-OPEN).
        super::config::resume_pending_fsrs_on_open(&app);
    }
    Ok(restored)
}

fn restore_colpkg(
    state: &AppState,
    colpkg: &std::path::Path,
    job: &jade_core::progress::JobContext,
) -> Result<u32, AppError> {
    // Reject a bad package before touching anything.
    jade_core::Collection::inspect_package(colpkg)?;
    let name = state
        .current()?
        .ok_or_else(|| AppError::not_found("no profile is open"))?;
    let dir = state.current_dir()?;
    // Forced safety backup, then close (which backs up again only if due).
    // A-FIX-IMPORT-1: the restore may only replace the collection once this very backup is verified.
    let not_before = {
        use jade_core::time::Clock;
        jade_core::time::SystemClock.now_secs()
    };
    let backup = state.with_profile_blocking(|_, backups, col| {
        std::fs::create_dir_all(backups)?;
        Ok(col
            .maybe_backup(backups, true)?
            .unwrap_or_else(|| backups.join("no-backup-was-written")))
    })?;
    state.close()?;
    let restored = jade_core::import_export::import_colpkg(
        colpkg,
        &dir.join(COLLECTION_FILE),
        &dir.join(MEDIA_FOLDER),
        &backup,
        not_before,
        job,
    );
    // Reopen what is on disk: the restored collection, or the old one if the restore failed.
    let reopened = state.open(&name);
    let restored = restored?;
    reopened?;
    Ok(restored)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::backup::list_backups;
    use std::sync::Arc;

    /// BACKUP-SETTINGS r1: with every count at 0, restoring an old backup works and leaves it, and
    /// every other file, in the folder. Its two safety backups delete nothing: neither the one the
    /// Backups tab asks for first (`export_backup_now`) nor the command's own.
    #[test]
    fn restoring_an_old_backup_never_thins_it_away() {
        let dir = TempDir::new("restore-old-backup");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(jade_core::time::SystemClock),
        );
        st.open_on_launch().unwrap();
        let decks = |st: &AppState| {
            st.with_col_blocking(|c| Ok(c.get_all_decks()?.len()))
                .unwrap()
        };
        let before = decks(&st);
        let (folder, made) = st
            .with_profile_blocking(|_, backups, col| {
                std::fs::create_dir_all(backups)?;
                let made = col.maybe_backup(backups, true)?.expect("forced");
                Ok((backups.to_path_buf(), made))
            })
            .unwrap();
        // The same backup, as if made on two old days.
        let old = folder.join("backup-2020-01-02-03.04.05.colpkg");
        let older = folder.join("backup-2019-01-02-03.04.05.colpkg");
        std::fs::copy(&made, &old).unwrap();
        std::fs::copy(&made, &older).unwrap();
        st.with_col_blocking(|c| {
            c.add_deck("Later")?;
            let mut prefs = c.get_preferences()?;
            prefs.backups.daily = 0;
            prefs.backups.weekly = 0;
            prefs.backups.monthly = 0;
            c.set_preferences(prefs).map(|_| ())
        })
        .unwrap();
        assert_eq!(decks(&st), before + 1);

        st.with_profile_blocking(|_, backups, col| col.maybe_backup(backups, true).map(|_| ()))
            .unwrap();
        restore_colpkg(&st, &old, &jade_core::progress::JobContext::none()).unwrap();

        assert_eq!(decks(&st), before, "the old collection is back");
        assert!(old.exists() && older.exists() && made.exists());
        assert!(list_backups(&folder).unwrap().len() >= 5);
    }
}
