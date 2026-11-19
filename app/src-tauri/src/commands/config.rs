//! `config_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Settings window values. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_preferences() -> Result<athena_core::config::Preferences, AppError> {
    athena_core::stub!("P01.03")
}

/// Saves settings window values. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_preferences(
    prefs: athena_core::config::Preferences,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.03", prefs)
}

/// A boolean setting. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_bool(key: athena_core::config::BoolKey) -> Result<bool, AppError> {
    athena_core::stub!("P01.03", key)
}

/// Sets a boolean setting. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_bool(
    key: athena_core::config::BoolKey,
    value: bool,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.03", key, value)
}

/// A raw JSON value (UI-only keys like savedSearches). (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_json(key: String) -> Result<Option<serde_json::Value>, AppError> {
    athena_core::stub!("P01.03", key)
}

/// Sets a raw JSON value. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_json(
    key: String,
    value: serde_json::Value,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.03", key, value)
}
