//! `notes_*` commands. Owner: templates. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// A blank note (sticky fields kept). (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_new(
    notetype_id: athena_core::ids::NotetypeId,
) -> Result<athena_core::notes::Note, AppError> {
    athena_core::stub!("P02.07", notetype_id)
}

/// A note. (core step P01.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_get(
    id: athena_core::ids::NoteId,
) -> Result<Option<athena_core::notes::Note>, AppError> {
    athena_core::stub!("P01.07", id)
}

/// A note's cards. (core step P01.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_card_ids(
    id: athena_core::ids::NoteId,
) -> Result<Vec<athena_core::ids::CardId>, AppError> {
    athena_core::stub!("P01.07", id)
}

/// Adds a note and its cards. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_add(
    note: athena_core::notes::Note,
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::NoteId>, AppError> {
    athena_core::stub!("P02.07", note, deck_id)
}

/// Saves a note. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_update(
    note: athena_core::notes::Note,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P02.07", note)
}

/// Deletes notes. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_remove(
    ids: Vec<athena_core::ids::NoteId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P02.07", ids)
}

/// Empty/duplicate/cloze warnings. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_fields_check(
    note: athena_core::notes::Note,
) -> Result<athena_core::notes::NoteFieldsState, AppError> {
    athena_core::stub!("P02.07", note)
}

/// Find Duplicates. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_find_duplicates(
    notetype_id: athena_core::ids::NotetypeId,
    field_name: String,
    search: String,
) -> Result<Vec<athena_core::notes::DuplicateGroup>, AppError> {
    athena_core::stub!("P02.07", notetype_id, field_name, search)
}

/// Creates an IO note. (core step P12.03a)
#[tauri::command]
#[specta::specta]
pub async fn notes_add_image_occlusion(
    note: athena_core::image_occlusion::ImageOcclusionNote,
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::NoteId>, AppError> {
    athena_core::stub!("P12.03a", note, deck_id)
}

/// Loads an IO note for editing. (core step P12.03a)
#[tauri::command]
#[specta::specta]
pub async fn notes_get_image_occlusion(
    id: athena_core::ids::NoteId,
) -> Result<athena_core::image_occlusion::ImageOcclusionNote, AppError> {
    athena_core::stub!("P12.03a", id)
}

/// Saves an IO note. (core step P12.03a)
#[tauri::command]
#[specta::specta]
pub async fn notes_update_image_occlusion(
    id: athena_core::ids::NoteId,
    note: athena_core::image_occlusion::ImageOcclusionNote,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P12.03a", id, note)
}

/// Generates LaTeX images. (core step P12.04)
#[tauri::command]
#[specta::specta]
pub async fn notes_generate_latex(
    note_ids: Vec<athena_core::ids::NoteId>,
    job_id: u32,
) -> Result<athena_core::latex::LatexOutput, AppError> {
    athena_core::stub!("P12.04", note_ids, job_id)
}
