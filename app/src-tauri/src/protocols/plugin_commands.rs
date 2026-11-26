//! `plugins_*` command adapters (P14.01b). Thin: all logic is in [`super::plugin_store`].
//!
//! NOT YET REGISTERED: `commands/mod.rs` and `bindings.ts` are master-owned, so these are
//! exported for the master to add to `commands::all()` (see the P14.01b report, CCR-1). They
//! live here, not under `commands/`, so this step stays inside the platform-owned paths.
//! The package path comes from the user's own file dialog; it is never read from a plugin.

use std::path::{Path, PathBuf};

use athena_core::AppError;
use tauri::{AppHandle, Manager, State};

use super::plugin_manifest::Permission;
use super::plugin_store::{self, InstallPlan, MAX_PACKAGE_BYTES, PluginInfo, STATE_FILE};
use crate::profile::AppState;

fn plugins_root(app: &AppHandle) -> Result<PathBuf, AppError> {
    app.path()
        .app_data_dir()
        .map(|d| d.join("plugins"))
        .map_err(|e| AppError::io(format!("no app data folder: {e}")))
}

fn state_path(state: &AppState) -> Result<PathBuf, AppError> {
    Ok(state.current_dir()?.join(STATE_FILE))
}

fn read_package_file(path: &str) -> Result<Vec<u8>, AppError> {
    let p = Path::new(path);
    let ext_ok = p
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("athenaplugin"));
    if !ext_ok {
        return Err(AppError::invalid_input(
            "choose a .athenaplugin file to install",
        ));
    }
    let meta = std::fs::metadata(p)?;
    if !meta.is_file() || meta.len() > MAX_PACKAGE_BYTES {
        return Err(AppError::invalid_input("not a usable plugin package"));
    }
    Ok(std::fs::read(p)?)
}

/// Installed plugins and their state in the open profile.
#[tauri::command]
#[specta::specta]
pub async fn plugins_list(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<PluginInfo>, AppError> {
    let root = plugins_root(&app)?;
    state
        .run_blocking(move |s| Ok(plugin_store::list(&root, &state_path(s)?)))
        .await
}

/// Validates a package and returns what the permission prompt must show. Writes nothing.
#[tauri::command]
#[specta::specta]
pub async fn plugins_inspect(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<InstallPlan, AppError> {
    let root = plugins_root(&app)?;
    state
        .run_blocking(move |s| {
            plugin_store::plan(&root, &state_path(s)?, &read_package_file(&path)?)
        })
        .await
}

/// Installs or updates a package; `approved` must cover everything it requests.
#[tauri::command]
#[specta::specta]
pub async fn plugins_install(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    approved: Vec<Permission>,
) -> Result<PluginInfo, AppError> {
    let root = plugins_root(&app)?;
    state
        .run_blocking(move |s| {
            plugin_store::install(
                &root,
                &state_path(s)?,
                &read_package_file(&path)?,
                &approved,
            )
        })
        .await
}

/// Approves an installed plugin's permissions in this profile (after the prompt).
#[tauri::command]
#[specta::specta]
pub async fn plugins_approve(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    approved: Vec<Permission>,
) -> Result<PluginInfo, AppError> {
    let root = plugins_root(&app)?;
    state
        .run_blocking(move |s| plugin_store::approve(&root, &state_path(s)?, &id, &approved))
        .await
}

/// Enables or disables a plugin in this profile.
#[tauri::command]
#[specta::specta]
pub async fn plugins_set_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<PluginInfo, AppError> {
    let root = plugins_root(&app)?;
    state
        .run_blocking(move |s| plugin_store::set_enabled(&root, &state_path(s)?, &id, enabled))
        .await
}

/// Deletes a plugin (UI confirms first).
#[tauri::command]
#[specta::specta]
pub async fn plugins_uninstall(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    let root = plugins_root(&app)?;
    state
        .run_blocking(move |s| plugin_store::uninstall(&root, &state_path(s)?, &id))
        .await
}
