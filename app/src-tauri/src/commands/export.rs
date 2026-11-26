//! `export_*` commands. Owner: interop-parity. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Exports an .apkg. (core step P08.04)
#[tauri::command]
#[specta::specta]
pub async fn export_apkg(
    out_path: String,
    options: athena_core::import_export::ExportAnkiPackageOptions,
    job_id: u32,
) -> Result<u32, AppError> {
    athena_core::stub!("P08.04", out_path, options, job_id)
}

/// Exports a .colpkg. (core step P08.05)
#[tauri::command]
#[specta::specta]
pub async fn export_colpkg(
    out_path: String,
    include_media: bool,
    legacy: bool,
    job_id: u32,
) -> Result<(), AppError> {
    athena_core::stub!("P08.05", out_path, include_media, legacy, job_id)
}

/// Exports notes as TSV; `job_id` gives progress and cancel (CCR-17). (core step P08.06)
#[tauri::command]
#[specta::specta]
pub async fn export_note_csv(
    out_path: String,
    options: athena_core::import_export::ExportNoteCsvOptions,
    job_id: Option<u32>,
) -> Result<u32, AppError> {
    athena_core::stub!("P08.06", out_path, options, job_id)
}

/// Forces a backup; returns its path. (core step P08.05)
#[tauri::command]
#[specta::specta]
pub async fn export_backup_now() -> Result<Option<String>, AppError> {
    athena_core::stub!("P08.05")
}

/// Backups of the open profile. (core step P08.05)
#[tauri::command]
#[specta::specta]
pub async fn export_list_backups() -> Result<Vec<athena_core::backup::BackupInfo>, AppError> {
    athena_core::stub!("P08.05")
}
