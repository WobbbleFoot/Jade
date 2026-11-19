//! `tags_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// All tags. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_all() -> Result<Vec<athena_core::tags::Tag>, AppError> {
    athena_core::stub!("P01.08")
}

/// Tag hierarchy for the sidebar. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_tree() -> Result<Vec<athena_core::tags::TagTreeNode>, AppError> {
    athena_core::stub!("P01.08")
}

/// Renames a tag and its children. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_rename(
    old_name: String,
    new_name: String,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P01.08", old_name, new_name)
}

/// Moves tags under a parent. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_reparent(
    tags: Vec<String>,
    new_parent: Option<String>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P01.08", tags, new_parent)
}

/// Removes tags everywhere. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_remove(tags: Vec<String>) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P01.08", tags)
}

/// Drops unused tags. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_clear_unused() -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P01.08")
}

/// Collapses a tag in the sidebar. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_set_collapsed(
    tag: String,
    collapsed: bool,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.08", tag, collapsed)
}
