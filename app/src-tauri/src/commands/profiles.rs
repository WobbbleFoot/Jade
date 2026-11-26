//! `profiles_*` commands. Owner: platform. Thin adapters over [`crate::profile::AppState`]
//! (P09.01); the managed state parameter is invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::AppState;

/// A profile on disk.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    /// Profile name (folder name).
    pub name: String,
    /// Last opened, seconds since the epoch.
    pub last_opened: Option<i64>,
}

/// All profiles, last used first. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_list(state: State<'_, AppState>) -> Result<Vec<ProfileInfo>, AppError> {
    state.run_blocking(|s| s.list()).await
}

/// Name of the open profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_current(state: State<'_, AppState>) -> Result<Option<String>, AppError> {
    state.current()
}

/// Closes the current collection (with backup) and opens this profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_open(state: State<'_, AppState>, name: String) -> Result<(), AppError> {
    state.run_blocking(move |s| s.open(&name)).await
}

/// Creates an empty profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_create(state: State<'_, AppState>, name: String) -> Result<(), AppError> {
    state.run_blocking(move |s| s.create(&name)).await
}

/// Renames a profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_rename(
    state: State<'_, AppState>,
    old_name: String,
    new_name: String,
) -> Result<(), AppError> {
    state
        .run_blocking(move |s| s.rename(&old_name, &new_name))
        .await
}

/// Deletes a profile and its data (UI confirms first). (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_remove(state: State<'_, AppState>, name: String) -> Result<(), AppError> {
    state.run_blocking(move |s| s.remove(&name)).await
}
