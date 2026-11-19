//! `media_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Adds a file (paste/drop); returns the final name. (core step P07.01)
#[tauri::command]
#[specta::specta]
pub async fn media_add_file(desired_name: String, data: Vec<u8>) -> Result<String, AppError> {
    athena_core::stub!("P07.01", desired_name, data)
}

/// Check Media. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_check(job_id: u32) -> Result<athena_core::media::MediaCheckOutput, AppError> {
    athena_core::stub!("P07.02", job_id)
}

/// Moves unused files to the trash. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_trash_unused(
    names: Vec<String>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P07.02", names)
}

/// Restores trashed files. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_restore_trash() -> Result<u32, AppError> {
    athena_core::stub!("P07.02")
}

/// Deletes trashed files. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_empty_trash() -> Result<u32, AppError> {
    athena_core::stub!("P07.02")
}

/// Tags notes with missing media. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_tag_missing(
    output: athena_core::media::MediaCheckOutput,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P07.02", output)
}
