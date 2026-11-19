//! `maintenance_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Check Database. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_check_database(
    job_id: u32,
) -> Result<athena_core::ops::OpOutput<athena_core::dbcheck::CheckDatabaseOutput>, AppError> {
    athena_core::stub!("P12.07a", job_id)
}

/// Cards whose question is now empty. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_empty_cards_report()
-> Result<Vec<athena_core::dbcheck::EmptyCardsNote>, AppError> {
    athena_core::stub!("P12.07a")
}

/// Deletes empty cards. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_remove_empty_cards(
    card_ids: Vec<athena_core::ids::CardId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P12.07a", card_ids)
}
