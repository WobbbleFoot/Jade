//! `decks_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// A deck. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_get(
    id: athena_core::ids::DeckId,
) -> Result<Option<athena_core::decks::Deck>, AppError> {
    athena_core::stub!("P01.04", id)
}

/// All decks. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_get_all() -> Result<Vec<athena_core::decks::Deck>, AppError> {
    athena_core::stub!("P01.04")
}

/// Hierarchy without counts (pickers). (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_tree() -> Result<athena_core::decks::DeckTreeNode, AppError> {
    athena_core::stub!("P01.04")
}

/// Adds a deck (parents created). (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_add(
    name: String,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::DeckId>, AppError> {
    athena_core::stub!("P01.04", name)
}

/// Saves deck settings. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_update(
    deck: athena_core::decks::Deck,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.04", deck)
}

/// Renames a deck (children move). (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_rename(
    id: athena_core::ids::DeckId,
    new_name: String,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.04", id, new_name)
}

/// Drag & drop in the deck list. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_reparent(
    ids: Vec<athena_core::ids::DeckId>,
    new_parent: Option<athena_core::ids::DeckId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P01.04", ids, new_parent)
}

/// Removes decks. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_remove(
    ids: Vec<athena_core::ids::DeckId>,
    cards: athena_core::decks::RemoveDeckCards,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P01.04", ids, cards)
}

/// Selects the deck to study. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_set_current(
    id: athena_core::ids::DeckId,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.04", id)
}

/// Collapses a deck in the list or browser sidebar. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_set_collapsed(
    id: athena_core::ids::DeckId,
    collapsed: bool,
    browser: bool,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.04", id, collapsed, browser)
}

/// All presets with use counts. (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_all() -> Result<Vec<athena_core::deckconfig::DeckConfigWithUse>, AppError>
{
    athena_core::stub!("P01.05")
}

/// The preset governing a deck. (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_for_deck(
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::deckconfig::DeckConfig, AppError> {
    athena_core::stub!("P01.05", deck_id)
}

/// Adds a preset with defaults. (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_add(
    name: String,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::DeckConfigId>, AppError> {
    athena_core::stub!("P01.05", name)
}

/// Saves a preset. (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_update(
    config: athena_core::deckconfig::DeckConfig,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.05", config)
}

/// Removes a preset (decks fall back to Default). (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_remove(
    id: athena_core::ids::DeckConfigId,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P01.05", id)
}
