//! `notes_*` commands. Owner: templates. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, JobRegistry, mutate, with_col, with_col_job};

/// A blank note (sticky fields kept). (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_new(
    state: State<'_, AppState>,

    notetype_id: athena_core::ids::NotetypeId,
) -> Result<athena_core::notes::Note, AppError> {
    with_col(&state, move |col| col.new_note(notetype_id)).await
}

/// A note. (core step P01.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_get(
    state: State<'_, AppState>,

    id: athena_core::ids::NoteId,
) -> Result<Option<athena_core::notes::Note>, AppError> {
    with_col(&state, move |col| col.get_note(id)).await
}

/// A note's cards. (core step P01.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_card_ids(
    state: State<'_, AppState>,

    id: athena_core::ids::NoteId,
) -> Result<Vec<athena_core::ids::CardId>, AppError> {
    with_col(&state, move |col| col.card_ids_of_note(id)).await
}

/// Adds a note and its cards. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_add(
    window: tauri::Window,
    state: State<'_, AppState>,

    note: athena_core::notes::Note,
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::NoteId>, AppError> {
    mutate(&window, &state, move |col| {
        let mut note = note;
        col.add_note(&mut note, deck_id)
    })
    .await
}

/// Saves a note. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_update(
    window: tauri::Window,
    state: State<'_, AppState>,

    note: athena_core::notes::Note,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| {
        let mut note = note;
        col.update_note(&mut note)
    })
    .await
}

/// Deletes notes. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_remove(
    window: tauri::Window,
    state: State<'_, AppState>,

    ids: Vec<athena_core::ids::NoteId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.remove_notes(&ids)).await
}

/// Empty/duplicate/cloze warnings. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_fields_check(
    state: State<'_, AppState>,

    note: athena_core::notes::Note,
) -> Result<athena_core::notes::NoteFieldsState, AppError> {
    with_col(&state, move |col| col.note_fields_check(&note)).await
}

/// Find Duplicates. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_find_duplicates(
    state: State<'_, AppState>,

    notetype_id: athena_core::ids::NotetypeId,
    field_name: String,
    search: String,
) -> Result<Vec<athena_core::notes::DuplicateGroup>, AppError> {
    with_col(&state, move |col| {
        col.find_duplicates(notetype_id, &field_name, &search)
    })
    .await
}

/// Creates an IO note. (core step P12.03a)
#[tauri::command]
#[specta::specta]
pub async fn notes_add_image_occlusion(
    window: tauri::Window,
    state: State<'_, AppState>,

    note: athena_core::image_occlusion::ImageOcclusionNote,
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::NoteId>, AppError> {
    mutate(&window, &state, move |col| {
        col.add_image_occlusion_note(note, deck_id)
    })
    .await
}

/// Loads an IO note for editing. (core step P12.03a)
#[tauri::command]
#[specta::specta]
pub async fn notes_get_image_occlusion(
    state: State<'_, AppState>,

    id: athena_core::ids::NoteId,
) -> Result<athena_core::image_occlusion::ImageOcclusionNote, AppError> {
    with_col(&state, move |col| col.get_image_occlusion_note(id)).await
}

/// Saves an IO note. (core step P12.03a)
#[tauri::command]
#[specta::specta]
pub async fn notes_update_image_occlusion(
    window: tauri::Window,
    state: State<'_, AppState>,

    id: athena_core::ids::NoteId,
    note: athena_core::image_occlusion::ImageOcclusionNote,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| {
        col.update_image_occlusion_note(id, note)
    })
    .await
}

/// Generates LaTeX images. (core step P12.04)
#[tauri::command]
#[specta::specta]
pub async fn notes_generate_latex(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,

    note_ids: Vec<athena_core::ids::NoteId>,
    job_id: u32,
) -> Result<athena_core::latex::LatexOutput, AppError> {
    with_col_job(&window, &state, &jobs, job_id, move |col, job| {
        col.generate_latex_images(&note_ids, job)
    })
    .await
}

#[cfg(test)]
mod tests {
    //! The command bodies run these exact core calls through `with_col` (a `Window` for
    //! `mutate` cannot be built without tauri's test feature), against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use athena_core::notetype::StockNotetypeKind;
    use athena_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    fn open(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        st
    }

    #[test]
    fn add_get_update_check_remove_and_undo_round_trip() {
        let dir = TempDir::new("wire-notes");
        let st = open(&dir);
        tauri::async_runtime::block_on(async {
            let (nt, deck) = with_col(&st, |col| {
                let name = col.stock_notetype(StockNotetypeKind::Basic)?.name;
                let nt = col.get_notetype_by_name(&name)?.map(|n| n.id);
                Ok((nt, col.add_deck("Wire")?.output))
            })
            .await
            .unwrap();
            let nt = nt.unwrap();
            let mut note = with_col(&st, move |col| col.new_note(nt)).await.unwrap();
            note.fields = vec!["front".into(), "back".into()];
            let id = with_col(&st, move |col| {
                let mut n = note;
                col.add_note(&mut n, deck)
            })
            .await
            .unwrap()
            .output;
            let got = with_col(&st, move |col| col.get_note(id)).await.unwrap();
            assert_eq!(got.unwrap().fields[0], "front");
            let cards = with_col(&st, move |col| col.card_ids_of_note(id))
                .await
                .unwrap();
            assert_eq!(cards.len(), 1);
            let mut edited = with_col(&st, move |col| col.get_note(id))
                .await
                .unwrap()
                .unwrap();
            edited.fields[0] = "changed".into();
            let e = edited.clone();
            with_col(&st, move |col| {
                let mut e = e;
                col.update_note(&mut e)
            })
            .await
            .unwrap();
            with_col(&st, move |col| col.note_fields_check(&edited))
                .await
                .unwrap();
            let removed = with_col(&st, move |col| col.remove_notes(&[id]))
                .await
                .unwrap();
            assert_eq!(removed.output, 1);
            with_col(&st, |col| col.undo()).await.unwrap();
            let back = with_col(&st, move |col| col.get_note(id)).await.unwrap();
            assert!(back.is_some(), "remove is one undoable op");
        });
    }

    #[test]
    fn no_open_collection_is_a_not_found_error() {
        let dir = TempDir::new("wire-notes-closed");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1))),
        );
        let err = tauri::async_runtime::block_on(with_col(&st, |col| {
            col.get_note(athena_core::ids::NoteId(1))
        }))
        .unwrap_err();
        assert_eq!(err.kind, athena_core::AppErrorKind::NotFound);
    }
}
