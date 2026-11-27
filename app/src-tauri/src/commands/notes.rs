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
    fn find_duplicates_groups_notes_sharing_a_field() {
        let dir = TempDir::new("test-notes-dups");
        let st = open(&dir);
        tauri::async_runtime::block_on(async {
            let (nt, deck) = with_col(&st, |col| {
                let name = col.stock_notetype(StockNotetypeKind::Basic)?.name;
                let nt = col.get_notetype_by_name(&name)?.map(|n| n.id).unwrap();
                Ok((nt, col.add_deck("Dups")?.output))
            })
            .await
            .unwrap();
            let mut ids = vec![];
            for front in ["dog", "<b>dog</b>", "cat"] {
                let id = with_col(&st, move |col| {
                    let mut n = col.new_note(nt)?;
                    n.fields = vec![front.into(), "x".into()];
                    col.add_note(&mut n, deck)
                })
                .await
                .unwrap()
                .output;
                ids.push(id);
            }
            let groups = with_col(&st, move |col| col.find_duplicates(nt, "Front", ""))
                .await
                .unwrap();
            assert_eq!(groups.len(), 1);
            assert_eq!(groups[0].text, "dog");
            let mut got = groups[0].note_ids.clone();
            got.sort_by_key(|n| n.0);
            assert_eq!(got, vec![ids[0], ids[1]]);
        });
    }

    #[test]
    fn image_occlusion_add_get_update_round_trip() {
        use athena_core::image_occlusion::{ImageOcclusionNote, Occlusion, OcclusionShape};
        let dir = TempDir::new("test-notes-io");
        let st = open(&dir);
        let rect = |left: f32| OcclusionShape::Rect {
            left,
            top: 0.2,
            width: 0.3,
            height: 0.1,
            angle: None,
            fill: None,
        };
        let note = ImageOcclusionNote {
            image: "map.png".into(),
            occlusions: vec![
                Occlusion {
                    ordinal: 1,
                    shapes: vec![rect(0.1)],
                },
                Occlusion {
                    ordinal: 2,
                    shapes: vec![rect(0.5)],
                },
            ],
            header: "Europe".into(),
            back_extra: "extra".into(),
            tags: vec!["geo".into()],
            occlude_inactive: false,
        };
        tauri::async_runtime::block_on(async {
            let deck = with_col(&st, |col| Ok(col.add_deck("IO")?.output))
                .await
                .unwrap();
            let n = note.clone();
            let id = with_col(&st, move |col| col.add_image_occlusion_note(n, deck))
                .await
                .unwrap()
                .output;
            let got = with_col(&st, move |col| col.get_image_occlusion_note(id))
                .await
                .unwrap();
            assert_eq!(got.image, "map.png");
            assert_eq!(got.occlusions.len(), 2);
            assert_eq!(got.header, "Europe");
            assert_eq!(got.tags, vec!["geo".to_string()]);
            let cards = with_col(&st, move |col| col.card_ids_of_note(id))
                .await
                .unwrap();
            assert_eq!(cards.len(), 2, "one card per occlusion ordinal");

            let mut edited = note;
            edited.occlusions.push(Occlusion {
                ordinal: 3,
                shapes: vec![rect(0.8)],
            });
            edited.header = "Asia".into();
            with_col(&st, move |col| col.update_image_occlusion_note(id, edited))
                .await
                .unwrap();
            let got = with_col(&st, move |col| col.get_image_occlusion_note(id))
                .await
                .unwrap();
            assert_eq!(got.header, "Asia");
            assert_eq!(got.occlusions.len(), 3);
            let cards = with_col(&st, move |col| col.card_ids_of_note(id))
                .await
                .unwrap();
            assert_eq!(cards.len(), 3, "update adds the new ordinal's card");
        });
    }

    #[test]
    fn latex_generation_is_disabled_by_default() {
        use crate::profile::{JobRegistry, jobs::run_job};
        let dir = TempDir::new("test-notes-latex");
        let st = open(&dir);
        let out = tauri::async_runtime::block_on(run_job(
            &st,
            &JobRegistry::new(),
            1,
            |_| {},
            |col, job| col.generate_latex_images(&[], job),
        ))
        .unwrap();
        assert_eq!(out.generated, 0);
        assert!(out.errors.is_empty());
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
