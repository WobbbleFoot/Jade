//! `render_*` commands. Owner: templates. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::{AppState, with_col};
use crate::protocols::media::{SoundBytes, page_plays_sounds, read_sound};

/// Renders a card for the card frame. (core step P02.09)
#[tauri::command]
#[specta::specta]
pub async fn render_card(
    state: State<'_, AppState>,

    card_id: jade_core::ids::CardId,
    options: jade_core::template::RenderOptions,
) -> Result<jade_core::template::RenderedCard, AppError> {
    with_col(&state, move |col| col.render_card(card_id, options)).await
}

/// A sound of the card on screen, for the app page to play itself where the engine can't play it
/// in the card (SOUND-UBUNTU, `app/src/card-frame/host-sound.ts`). Never passed on to the card. A
/// card's script can make the page ask, so every other engine reads nothing.
#[tauri::command]
#[specta::specta]
pub async fn render_card_sound(
    state: State<'_, AppState>,

    filename: String,
) -> Result<SoundBytes, AppError> {
    if !page_plays_sounds() {
        return Err(AppError::invalid_input("cards play their own sounds here"));
    }
    let read = move |state: &AppState| {
        read_sound(&filename, |name| {
            state
                .with_col_blocking(|col| col.media_file_path(name))
                .ok()
        })
    };
    state.run_blocking(read).await
}

/// Renders an unsaved note. (core step P02.09)
#[tauri::command]
#[specta::specta]
pub async fn render_note_preview(
    state: State<'_, AppState>,

    note: jade_core::notes::Note,
    template_idx: u16,
    options: jade_core::template::RenderOptions,
) -> Result<jade_core::template::RenderedCard, AppError> {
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

    notetype: jade_core::notetype::Notetype,
    note: jade_core::notes::Note,
    template_idx: u32,
    options: jade_core::template::RenderOptions,
) -> Result<jade_core::template::RenderedCard, AppError> {
    with_col(&state, move |col| {
        col.render_notetype_preview(&notetype, &note, template_idx as usize, options)
    })
    .await
}

/// Fills the type-in comparison into a rendered card's answer HTML. (STUDY-WIRE A1)
#[tauri::command]
#[specta::specta]
pub async fn render_typed_answer(
    answer_html: String,
    typed: String,
) -> Result<jade_core::template::TypedAnswer, AppError> {
    // Card text of any size: off the async runtime (ADR-0007), so other commands keep running.
    tauri::async_runtime::spawn_blocking(move || {
        jade_core::template::render_typed_answer(&answer_html, &typed)
    })
    .await
    .map_err(|err| AppError::internal(format!("typed answer task failed: {err}")))
}

#[cfg(test)]
mod tests {
    //! The command bodies run these core calls through `with_col` against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use jade_core::notetype::StockNotetypeKind;
    use jade_core::template::RenderOptions;
    use jade_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    #[test]
    fn typed_answer_command_returns_the_comparison() {
        let html = r#"<code id="typeans" data-expected="a" data-font="" data-size="20"></code>"#;
        let out = tauri::async_runtime::block_on(super::render_typed_answer(
            html.to_owned(),
            "a".to_owned(),
        ))
        .unwrap();
        assert!(out.html.contains("<span class=typeGood>a</span>"));
        assert_eq!(out.tokens.len(), 1);
    }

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
