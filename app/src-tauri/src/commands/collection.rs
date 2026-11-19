//! `collection_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Undoes the last op; result carries changes and the op label. (core step P01.10)
#[tauri::command]
#[specta::specta]
pub async fn collection_undo() -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.10")
}

/// Redoes the last undone op. (core step P01.10)
#[tauri::command]
#[specta::specta]
pub async fn collection_redo() -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.10")
}

/// Labels for the Undo/Redo menu items. (core step P01.10)
#[tauri::command]
#[specta::specta]
pub async fn collection_undo_status() -> Result<athena_core::ops::UndoStatus, AppError> {
    athena_core::stub!("P01.10")
}
