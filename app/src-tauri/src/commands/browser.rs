//! `browser_*` commands. Owner: queues-search. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Column metadata. (core step P06.03)
#[tauri::command]
#[specta::specta]
pub async fn browser_columns() -> Result<Vec<athena_core::browser::BrowserColumnInfo>, AppError> {
    athena_core::stub!("P06.03")
}

/// Sorted ids. (core step P06.03)
#[tauri::command]
#[specta::specta]
pub async fn browser_search(
    text: String,
    mode: athena_core::browser::BrowserMode,
    column: athena_core::browser::BrowserColumn,
    reverse: bool,
) -> Result<Vec<i64>, AppError> {
    athena_core::stub!("P06.03", text, mode, column, reverse)
}

/// Rows for visible ids. (core step P06.03)
#[tauri::command]
#[specta::specta]
pub async fn browser_rows(
    ids: Vec<i64>,
    mode: athena_core::browser::BrowserMode,
    columns: Vec<athena_core::browser::BrowserColumn>,
) -> Result<Vec<athena_core::browser::BrowserRow>, AppError> {
    athena_core::stub!("P06.03", ids, mode, columns)
}

/// Change Deck. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_set_deck(
    card_ids: Vec<athena_core::ids::CardId>,
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P06.04", card_ids, deck_id)
}

/// Add tags. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_add_tags(
    note_ids: Vec<athena_core::ids::NoteId>,
    tags: String,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P06.04", note_ids, tags)
}

/// Remove tags. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_remove_tags(
    note_ids: Vec<athena_core::ids::NoteId>,
    tags: String,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P06.04", note_ids, tags)
}

/// Clear tags. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_clear_tags(
    note_ids: Vec<athena_core::ids::NoteId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P06.04", note_ids)
}

/// Find & replace in tags. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_find_replace_tag(
    note_ids: Vec<athena_core::ids::NoteId>,
    search: String,
    replacement: String,
    regex: bool,
    match_case: bool,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P06.04", note_ids, search, replacement, regex, match_case)
}

/// Toggle Mark. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_toggle_mark(
    note_ids: Vec<athena_core::ids::NoteId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P06.04", note_ids)
}

/// Find & replace in fields. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_find_and_replace(
    request: athena_core::browser::FindReplaceRequest,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P06.04", request)
}
