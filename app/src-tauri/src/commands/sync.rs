//! `sync_*` commands. Owner: sync. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Logs in; tokens go to the OS keychain. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_login(
    endpoint: String,
    username: String,
    password: String,
) -> Result<(), AppError> {
    athena_core::stub!("P13.06", endpoint, username, password)
}

/// Forgets tokens. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_logout() -> Result<(), AppError> {
    athena_core::stub!("P13.06")
}

/// Toolbar status. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_status() -> Result<athena_core::sync_client::SyncStatus, AppError> {
    athena_core::stub!("P13.06")
}

/// Incremental sync. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_collection(
    job_id: u32,
) -> Result<athena_core::sync_client::SyncOutcome, AppError> {
    athena_core::stub!("P13.06", job_id)
}

/// One-way full sync after user choice. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_full(
    direction: athena_core::sync_client::FullSyncDirection,
    job_id: u32,
) -> Result<(), AppError> {
    athena_core::stub!("P13.06", direction, job_id)
}

/// Media sync. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_media(job_id: u32) -> Result<(), AppError> {
    athena_core::stub!("P13.06", job_id)
}

/// Creates an account on the user-entered server and signs in (CCR-27, SYNC-API).
#[tauri::command]
#[specta::specta]
pub async fn sync_register(
    server_url: String,
    username: String,
    password: String,
) -> Result<(), AppError> {
    athena_core::stub!("SYNC-API", server_url, username, password)
}

/// Who is signed in (server and username only, never a secret); `None` when signed out.
#[tauri::command]
#[specta::specta]
pub async fn sync_whoami() -> Result<Option<athena_core::sync_client::SyncIdentity>, AppError> {
    athena_core::stub!("SYNC-API")
}

/// Local versus server counts for the full-sync dialog.
#[tauri::command]
#[specta::specta]
pub async fn sync_full_sync_summary() -> Result<athena_core::sync_client::FullSyncSummary, AppError>
{
    athena_core::stub!("SYNC-API")
}
