//! `media_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, JobRegistry, mutate, with_col, with_col_job};

/// Adds a file (paste/drop); returns the final name. (core step P07.01)
#[tauri::command]
#[specta::specta]
pub async fn media_add_file(
    state: State<'_, AppState>,
    desired_name: String,
    data: Vec<u8>,
) -> Result<String, AppError> {
    with_col(&state, move |col| col.add_media_file(&desired_name, &data)).await
}

/// Check Media. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_check(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<athena_core::media::MediaCheckOutput, AppError> {
    with_col_job(&window, &state, &jobs, job_id, |col, job| {
        col.check_media(job)
    })
    .await
}

/// Moves unused files to the trash. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_trash_unused(
    window: tauri::Window,
    state: State<'_, AppState>,

    names: Vec<String>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.trash_unused_media(&names)).await
}

/// Restores trashed files. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_restore_trash(state: State<'_, AppState>) -> Result<u32, AppError> {
    with_col(&state, |col| col.restore_media_trash()).await
}

/// Deletes trashed files. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_empty_trash(state: State<'_, AppState>) -> Result<u32, AppError> {
    with_col(&state, |col| col.empty_media_trash()).await
}

/// Tags notes with missing media. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_tag_missing(
    window: tauri::Window,
    state: State<'_, AppState>,

    output: athena_core::media::MediaCheckOutput,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.tag_missing_media(&output)).await
}

#[cfg(test)]
mod tests {
    //! The command bodies run these core calls through `with_col` against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use athena_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    #[test]
    fn add_file_returns_stored_name_and_trash_is_empty() {
        let dir = TempDir::new("wire-media");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        tauri::async_runtime::block_on(async {
            let name = with_col(&st, |col| col.add_media_file("a.png", b"png-bytes"))
                .await
                .unwrap();
            assert_eq!(name, "a.png");
            assert_eq!(
                with_col(&st, |col| col.restore_media_trash())
                    .await
                    .unwrap(),
                0
            );
            assert_eq!(
                with_col(&st, |col| col.empty_media_trash()).await.unwrap(),
                0
            );
        });
    }
}
