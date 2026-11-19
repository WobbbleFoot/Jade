//! `search_*` commands. Owner: queues-search. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Normalises a search (errors carry position). (core step P06.01)
#[tauri::command]
#[specta::specta]
pub async fn search_normalize(text: String) -> Result<String, AppError> {
    athena_core::stub!("P06.01", text)
}

/// Builds search text from structured terms. (core step P06.01)
#[tauri::command]
#[specta::specta]
pub async fn search_build(
    terms: Vec<athena_core::search::SearchTerm>,
    joiner: athena_core::search::SearchJoiner,
) -> Result<String, AppError> {
    athena_core::stub!("P06.01", terms, joiner)
}

/// Matching card ids. (core step P06.02)
#[tauri::command]
#[specta::specta]
pub async fn search_cards(
    text: String,
    order: athena_core::search::SearchOrder,
) -> Result<Vec<athena_core::ids::CardId>, AppError> {
    athena_core::stub!("P06.02", text, order)
}

/// Matching note ids. (core step P06.02)
#[tauri::command]
#[specta::specta]
pub async fn search_notes(
    text: String,
    order: athena_core::search::SearchOrder,
) -> Result<Vec<athena_core::ids::NoteId>, AppError> {
    athena_core::stub!("P06.02", text, order)
}
