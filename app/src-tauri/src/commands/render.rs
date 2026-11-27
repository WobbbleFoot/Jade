//! `render_*` commands. Owner: templates. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, with_col};

/// Renders a card for the card frame. (core step P02.09)
#[tauri::command]
#[specta::specta]
pub async fn render_card(
    state: State<'_, AppState>,

    card_id: athena_core::ids::CardId,
    options: athena_core::template::RenderOptions,
) -> Result<athena_core::template::RenderedCard, AppError> {
    with_col(&state, move |col| col.render_card(card_id, options)).await
}

/// Renders an unsaved note. (core step P02.09)
#[tauri::command]
#[specta::specta]
pub async fn render_note_preview(
    state: State<'_, AppState>,

    note: athena_core::notes::Note,
    template_idx: u16,
    options: athena_core::template::RenderOptions,
) -> Result<athena_core::template::RenderedCard, AppError> {
    with_col(&state, move |col| {
        col.render_note_preview(&note, template_idx, options)
    })
    .await
}

/// Renders a card from an unsaved note type (note type manager preview). (CCR-20)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_render_preview(
    state: State<'_, AppState>,

    notetype: athena_core::notetype::Notetype,
    note: athena_core::notes::Note,
    template_idx: u32,
    options: athena_core::template::RenderOptions,
) -> Result<athena_core::template::RenderedCard, AppError> {
    with_col(&state, move |col| {
        col.render_notetype_preview(&notetype, &note, template_idx as usize, options)
    })
    .await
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

#[cfg(test)]
mod tests {
    //! The command bodies run these core calls through `with_col` against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use athena_core::notetype::StockNotetypeKind;
    use athena_core::template::RenderOptions;
    use athena_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    #[test]
    fn card_and_preview_render_through_core() {
        let dir = TempDir::new("wire-render");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        tauri::async_runtime::block_on(async {
            let (nt, nt_id) = with_col(&st, |col| {
                let nt = col.stock_notetype(StockNotetypeKind::Basic)?;
                let id = col.get_notetype_by_name(&nt.name)?.map(|n| n.id);
                Ok((nt, id))
            })
            .await
            .unwrap();
            let nt_id = nt_id.unwrap();
            let mut note = with_col(&st, move |col| col.new_note(nt_id)).await.unwrap();
            note.fields = vec!["Q-text".into(), "A-text".into()];
            let n = note.clone();
            let card = with_col(&st, move |col| {
                let deck = col.add_deck("R")?.output;
                let mut n = n;
                let id = col.add_note(&mut n, deck)?.output;
                Ok(col.card_ids_of_note(id)?[0])
            })
            .await
            .unwrap();
            let rendered = with_col(&st, move |col| {
                col.render_card(card, RenderOptions::default())
            })
            .await
            .unwrap();
            assert!(format!("{rendered:?}").contains("Q-text"));
            let n = note.clone();
            let preview = with_col(&st, move |col| {
                col.render_note_preview(&n, 0, RenderOptions::default())
            })
            .await
            .unwrap();
            assert!(format!("{preview:?}").contains("Q-text"));
            let live = with_col(&st, move |col| {
                col.render_notetype_preview(&nt, &note, 0, RenderOptions::default())
            })
            .await
            .unwrap();
            assert!(format!("{live:?}").contains("Q-text"));
        });
    }
}
