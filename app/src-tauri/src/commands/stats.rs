//! `stats_*` commands. Owner: queues-search. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Statistics screen data (home heatmap uses it too). (core step P06.05)
#[tauri::command]
#[specta::specta]
pub async fn stats_graphs(
    search: String,
    days: u32,
) -> Result<athena_core::stats::GraphsData, AppError> {
    athena_core::stub!("P06.05", search, days)
}

/// Card Info. (core step P06.05)
#[tauri::command]
#[specta::specta]
pub async fn stats_card(
    card_id: athena_core::ids::CardId,
) -> Result<athena_core::stats::CardStats, AppError> {
    athena_core::stub!("P06.05", card_id)
}
