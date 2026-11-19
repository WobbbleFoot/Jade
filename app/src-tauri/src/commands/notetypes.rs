//! `notetypes_*` commands. Owner: templates. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// A note type. (core step P01.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_get(
    id: athena_core::ids::NotetypeId,
) -> Result<Option<athena_core::notetype::Notetype>, AppError> {
    athena_core::stub!("P01.06", id)
}

/// Note types with use counts. (core step P01.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_names() -> Result<Vec<athena_core::notetype::NotetypeNameIdUse>, AppError> {
    athena_core::stub!("P01.06")
}

/// A fresh stock note type (for Add Note Type). (core step P02.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_stock(
    kind: athena_core::notetype::StockNotetypeKind,
) -> Result<athena_core::notetype::Notetype, AppError> {
    athena_core::stub!("P02.06", kind)
}

/// Adds a note type. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_add(
    notetype: athena_core::notetype::Notetype,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::NotetypeId>, AppError> {
    athena_core::stub!("P02.08", notetype)
}

/// Saves fields/templates/CSS. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_update(
    notetype: athena_core::notetype::Notetype,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P02.08", notetype)
}

/// Cards a save would delete. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_card_removals(
    notetype: athena_core::notetype::Notetype,
) -> Result<u32, AppError> {
    athena_core::stub!("P02.08", notetype)
}

/// Clones a note type. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_clone(
    id: athena_core::ids::NotetypeId,
    new_name: String,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::NotetypeId>, AppError> {
    athena_core::stub!("P02.08", id, new_name)
}

/// Deletes a note type and its notes. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_remove(
    id: athena_core::ids::NotetypeId,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P02.08", id)
}

/// Change Note Type with mapping. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_change(
    request: athena_core::notetype::ChangeNotetypeRequest,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P02.08", request)
}
