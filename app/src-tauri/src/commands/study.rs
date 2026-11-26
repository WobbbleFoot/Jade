//! `study_*` commands. Owner: queues-search. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Next cards with states and counts. (core step P05.04)
#[tauri::command]
#[specta::specta]
pub async fn study_queued_cards(
    fetch_limit: u32,
    intraday_learning_only: bool,
) -> Result<athena_core::scheduler::queue::QueuedCards, AppError> {
    athena_core::stub!("P05.04", fetch_limit, intraday_learning_only)
}

/// Counts for the current deck. (core step P05.04)
#[tauri::command]
#[specta::specta]
pub async fn study_counts() -> Result<athena_core::scheduler::queue::QueueCounts, AppError> {
    athena_core::stub!("P05.04")
}

/// Deck list with counts. (core step P05.05)
#[tauri::command]
#[specta::specta]
pub async fn study_deck_tree()
-> Result<athena_core::scheduler::queue::DeckTreeNodeWithCounts, AppError> {
    athena_core::stub!("P05.05")
}

/// Congrats screen info. (core step P05.05)
#[tauri::command]
#[specta::specta]
pub async fn study_congrats_info(
    deck_id: Option<athena_core::ids::DeckId>,
) -> Result<athena_core::scheduler::queue::CongratsInfo, AppError> {
    athena_core::stub!("P05.05", deck_id)
}
