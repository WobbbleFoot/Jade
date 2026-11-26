//! `render_*` commands. Owner: templates. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Renders a card for the card frame. (core step P02.09)
#[tauri::command]
#[specta::specta]
pub async fn render_card(
    card_id: athena_core::ids::CardId,
    options: athena_core::template::RenderOptions,
) -> Result<athena_core::template::RenderedCard, AppError> {
    athena_core::stub!("P02.09", card_id, options)
}

/// Renders an unsaved note. (core step P02.09)
#[tauri::command]
#[specta::specta]
pub async fn render_note_preview(
    note: athena_core::notes::Note,
    template_idx: u16,
    options: athena_core::template::RenderOptions,
) -> Result<athena_core::template::RenderedCard, AppError> {
    athena_core::stub!("P02.09", note, template_idx, options)
}

/// Renders a card from an unsaved note type (note type manager preview). (CCR-20)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_render_preview(
    notetype: athena_core::notetype::Notetype,
    note: athena_core::notes::Note,
    template_idx: u32,
    options: athena_core::template::RenderOptions,
) -> Result<athena_core::template::RenderedCard, AppError> {
    athena_core::stub!("CCR-20", notetype, note, template_idx, options)
}

/// Type-in answer diff. (core step P02.09)
#[tauri::command]
#[specta::specta]
pub async fn render_compare_answer(
    expected: String,
    provided: String,
    options: athena_core::template::TypeAnswerOptions,
) -> Result<Vec<athena_core::template::DiffToken>, AppError> {
    Ok(athena_core::template::compare_typed_answer(
        &expected, &provided, options,
    ))
}
