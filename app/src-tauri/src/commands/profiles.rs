//! `profiles_*` commands. Owner: platform. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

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
pub async fn profiles_list() -> Result<Vec<ProfileInfo>, AppError> {
    athena_core::stub!("P09.01")
}

/// Name of the open profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_current() -> Result<Option<String>, AppError> {
    athena_core::stub!("P09.01")
}

/// Closes the current collection (with backup) and opens this profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_open(name: String) -> Result<(), AppError> {
    athena_core::stub!("P09.01", name)
}

/// Creates an empty profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_create(name: String) -> Result<(), AppError> {
    athena_core::stub!("P09.01", name)
}

/// Renames a profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_rename(old_name: String, new_name: String) -> Result<(), AppError> {
    athena_core::stub!("P09.01", old_name, new_name)
}

/// Deletes a profile and its data (UI confirms first). (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_remove(name: String) -> Result<(), AppError> {
    athena_core::stub!("P09.01", name)
}
