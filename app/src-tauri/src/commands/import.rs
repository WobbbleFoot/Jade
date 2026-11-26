//! `import_*` commands. Owner: interop-parity. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Detects package version. (core step P08.01)
#[tauri::command]
#[specta::specta]
pub async fn import_inspect_package(
    path: String,
) -> Result<athena_core::import_export::PackageVersion, AppError> {
    // No collection needed; file I/O runs off the async runtime (ADR-0007).
    tauri::async_runtime::spawn_blocking(move || {
        athena_core::Collection::inspect_package(std::path::Path::new(&path))
    })
    .await
    .map_err(|err| AppError::internal(format!("inspect task failed: {err}")))?
}

/// Imports an .apkg. (core step P08.03)
#[tauri::command]
#[specta::specta]
pub async fn import_apkg(
    path: String,
    options: athena_core::import_export::ImportAnkiPackageOptions,
    job_id: u32,
) -> Result<athena_core::ops::OpOutput<athena_core::import_export::ImportLog>, AppError> {
    athena_core::stub!("P08.03", path, options, job_id)
}

/// CSV header, preview and proposed mapping. (core step P08.06)
#[tauri::command]
#[specta::specta]
pub async fn import_csv_metadata(
    path: String,
    delimiter: Option<athena_core::import_export::CsvDelimiter>,
    notetype_id: Option<athena_core::ids::NotetypeId>,
) -> Result<athena_core::import_export::CsvMetadata, AppError> {
    athena_core::stub!("P08.06", path, delimiter, notetype_id)
}

/// Imports a CSV. (core step P08.06)
#[tauri::command]
#[specta::specta]
pub async fn import_csv(
    path: String,
    metadata: athena_core::import_export::CsvMetadata,
    job_id: u32,
) -> Result<athena_core::ops::OpOutput<athena_core::import_export::ImportLog>, AppError> {
    athena_core::stub!("P08.06", path, metadata, job_id)
}

/// Replaces the collection (platform closes/reopens it). (core step P08.05)
#[tauri::command]
#[specta::specta]
pub async fn import_colpkg(path: String, job_id: u32) -> Result<u32, AppError> {
    athena_core::stub!("P08.05", path, job_id)
}
