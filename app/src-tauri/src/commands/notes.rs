//! `notes_*` commands. Owner: templates. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::jobs::{emit_progress, job_context};
use crate::profile::{AppState, JobRegistry, mutate, with_col};

/// A blank note (sticky fields kept). (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_new(
    state: State<'_, AppState>,

    notetype_id: jade_core::ids::NotetypeId,
) -> Result<jade_core::notes::Note, AppError> {
    with_col(&state, move |col| col.new_note(notetype_id)).await
}

/// The Add screen's default deck and note type. (core step ADD-DEFAULTS-CORE)
#[tauri::command]
#[specta::specta]
pub async fn notes_defaults_for_adding(
    state: State<'_, AppState>,

    home_deck_id: Option<jade_core::ids::DeckId>,
) -> Result<jade_core::notes::DeckAndNotetype, AppError> {
    with_col(&state, move |col| col.defaults_for_adding(home_deck_id)).await
}

/// Add's unsaved draft, as `notes_draft_load` finds it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KeptDraft {
    /// Which opening of the profile it is from; `notes_draft_save` and `_clear` name it.
    pub opening: u32,
    pub draft: Option<jade_core::notes::AddDraft>,
}

/// Add's unsaved draft in this profile, marked as being restored until it is saved again. It is a
/// file beside the collection: these three commands never wait for the collection. (QUIT-KEEPS)
#[tauri::command]
#[specta::specta]
pub async fn notes_draft_load(state: State<'_, AppState>) -> Result<KeptDraft, AppError> {
    state
        .run_blocking(|state| {
            state.with_draft_blocking(None, |opening, file| {
                let draft = file.begin_restore();
                Ok(KeptDraft { opening, draft })
            })
        })
        .await
}

/// Keeps what is typed in Add. Refused when `opening` is over. (QUIT-KEEPS)
#[tauri::command]
#[specta::specta]
pub async fn notes_draft_save(
    state: State<'_, AppState>,
    opening: u32,
    draft: jade_core::notes::AddDraft,
) -> Result<(), AppError> {
    state
        .run_blocking(move |state| {
            state.with_draft_blocking(Some(opening), |_, file| file.save(draft))
        })
        .await
}

/// Removes Add's draft: the note was added or discarded. (QUIT-KEEPS)
#[tauri::command]
#[specta::specta]
pub async fn notes_draft_clear(state: State<'_, AppState>, opening: u32) -> Result<(), AppError> {
    state
        .run_blocking(move |state| state.with_draft_blocking(Some(opening), |_, file| file.clear()))
        .await
}

/// The note type's last normal deck, if any. (core step ADD-DEFAULTS-CORE)
#[tauri::command]
#[specta::specta]
pub async fn notes_default_deck_for_notetype(
    state: State<'_, AppState>,

    notetype_id: jade_core::ids::NotetypeId,
) -> Result<Option<jade_core::ids::DeckId>, AppError> {
    with_col(&state, move |col| {
        col.default_deck_for_notetype(notetype_id)
    })
    .await
}

/// A note. (core step P01.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_get(
    state: State<'_, AppState>,

    id: jade_core::ids::NoteId,
) -> Result<Option<jade_core::notes::Note>, AppError> {
    with_col(&state, move |col| col.get_note(id)).await
}

/// A note's cards. (core step P01.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_card_ids(
    state: State<'_, AppState>,

    id: jade_core::ids::NoteId,
) -> Result<Vec<jade_core::ids::CardId>, AppError> {
    with_col(&state, move |col| col.card_ids_of_note(id)).await
}

/// Adds a note and its cards. `field_names` are the note type's field names the note was typed
/// against; a stale layout is refused with `Conflict` (core step P02.07, NOTE-ADD-LAYOUT-GUARD).
#[tauri::command]
#[specta::specta]
pub async fn notes_add(
    window: tauri::Window,
    state: State<'_, AppState>,

    note: jade_core::notes::Note,
    deck_id: jade_core::ids::DeckId,
    field_names: Vec<String>,
) -> Result<jade_core::ops::OpOutput<jade_core::ids::NoteId>, AppError> {
    add_note(&window, &state, note, deck_id, field_names).await
}

/// The body of `notes_add` for any runtime, so a test can run it in a mock window.
///
/// From the Add window, the note's draft goes in the same step, while the collection is still held
/// (QUIT-KEEPS): when the user switches profiles right then, the page can no longer remove it, and
/// the added note would come back as a draft in the old profile.
pub(super) async fn add_note<R: tauri::Runtime>(
    window: &tauri::Window<R>,
    state: &AppState,
    note: jade_core::notes::Note,
    deck_id: jade_core::ids::DeckId,
    field_names: Vec<String>,
) -> Result<jade_core::ops::OpOutput<jade_core::ids::NoteId>, AppError> {
    use crate::commands::windows::WindowKind;
    let state = state.pinned();
    let drafts =
        (window.label() == crate::shell::windows::label(WindowKind::Add)).then(|| state.clone());
    mutate(window, &state, move |col| {
        let mut note = note;
        let out = col.add_note_checked(&mut note, deck_id, &field_names)?;
        if let Some(state) = drafts
            && let Err(err) = state.with_draft_blocking(None, |_, file| file.clear())
        {
            // The note is in: the page tries again.
            eprintln!(
                "could not remove the draft of an added note: {}",
                err.message
            );
        }
        Ok(out)
    })
    .await
}

/// Saves a note. `field_names` are the note type's field names the editor rendered; a stale
/// layout is refused with `Conflict` (core step P02.07, NOTE-UPDATE-LAYOUT-GUARD). With `base`, what
/// the editor last read or saved, only what was edited since is saved, on top of the note as it is
/// now (NOTE-BASE).
#[tauri::command]
#[specta::specta]
pub async fn notes_update(
    window: tauri::Window,
    state: State<'_, AppState>,

    note: jade_core::notes::Note,
    field_names: Vec<String>,
    base: Option<jade_core::notes::NoteContent>,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| {
        let mut note = note;
        col.update_note_checked(&mut note, &field_names, base.as_ref())
    })
    .await
}

/// Deletes notes. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_remove(
    window: tauri::Window,
    state: State<'_, AppState>,

    ids: Vec<jade_core::ids::NoteId>,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.remove_notes(&ids)).await
}

/// Empty/duplicate/cloze warnings. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_fields_check(
    state: State<'_, AppState>,

    note: jade_core::notes::Note,
) -> Result<jade_core::notes::NoteFieldsState, AppError> {
    with_col(&state, move |col| col.note_fields_check(&note)).await
}

/// Find Duplicates. (core step P02.07)
#[tauri::command]
#[specta::specta]
pub async fn notes_find_duplicates(
    state: State<'_, AppState>,

    notetype_id: jade_core::ids::NotetypeId,
    field_name: String,
    search: String,
) -> Result<Vec<jade_core::notes::DuplicateGroup>, AppError> {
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

    note: jade_core::image_occlusion::ImageOcclusionNote,
    deck_id: jade_core::ids::DeckId,
) -> Result<jade_core::ops::OpOutput<jade_core::ids::NoteId>, AppError> {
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

    id: jade_core::ids::NoteId,
) -> Result<jade_core::image_occlusion::ImageOcclusionNote, AppError> {
    with_col(&state, move |col| col.get_image_occlusion_note(id)).await
}

/// Saves an IO note: what was edited since `base`, the note as it was read. (core step P12.03a)
#[tauri::command]
#[specta::specta]
pub async fn notes_update_image_occlusion(
    window: tauri::Window,
    state: State<'_, AppState>,

    id: jade_core::ids::NoteId,
    note: jade_core::image_occlusion::ImageOcclusionNote,
    base: Option<jade_core::image_occlusion::ImageOcclusionNote>,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| {
        col.update_image_occlusion_note(id, note, base)
    })
    .await
}

// LATEX-GEN-a. Three phases so the collection is free while TeX runs (up to 30 s per
// expression): plan the missing images under the collection, render with no collection access,
// store the results under the collection again. The job is registered (progress, cancel) like
// `with_col_job`. Nothing to generate (switch off, no LaTeX, all images present) spawns
// nothing and does not look for the programs. (A plain comment: the doc comment is part of
// bindings.ts, and the contract text stays as it was.)
/// Generates LaTeX images. (core step P12.04)
#[tauri::command]
#[specta::specta]
pub async fn notes_generate_latex(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,

    note_ids: Vec<jade_core::ids::NoteId>,
    job_id: u32,
) -> Result<jade_core::latex::LatexOutput, AppError> {
    let guard = jobs.start(job_id)?;
    let job = job_context(&guard, emit_progress(&window, job_id));
    state
        .run_blocking(move |s| {
            let _guard = guard; // unregisters when the job ends, even on error
            generate_latex_in_three_phases(s, &note_ids, &job)
        })
        .await
}

/// The body of [`notes_generate_latex`]; the collection lock is taken twice, never across the
/// render.
fn generate_latex_in_three_phases(
    state: &AppState,
    note_ids: &[jade_core::ids::NoteId],
    job: &jade_core::progress::JobContext,
) -> Result<jade_core::latex::LatexOutput, AppError> {
    let plan = state.with_col_blocking(|col| col.plan_latex_images(note_ids, job))?;
    let rendered = jade_core::latex::render_latex_plan(&plan, job)?;
    let cancelled = rendered.cancelled();
    let out = state.with_col_blocking(|col| col.store_latex_images(rendered))?;
    if cancelled {
        return Err(AppError::interrupted());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    //! The command bodies run these exact core calls through `with_col` (a `Window` for
    //! `mutate` cannot be built without tauri's test feature), against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use jade_core::notetype::StockNotetypeKind;
    use jade_core::time::{FixedClock, TimestampMillis};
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
    fn update_with_a_stale_field_layout_is_a_conflict() {
        let dir = TempDir::new("wire-notes-layout");
        let st = open(&dir);
        tauri::async_runtime::block_on(async {
            let id = with_col(&st, |col| {
                let name = col.stock_notetype(StockNotetypeKind::Basic)?.name;
                let nt = col
                    .get_notetype_by_name(&name)?
                    .ok_or_else(|| jade_core::AppError::not_found("basic"))?;
                let mut note = col.new_note(nt.id)?;
                note.fields = vec!["front".into(), "back".into()];
                col.add_note(&mut note, jade_core::ids::DeckId::DEFAULT)?;
                let mut reordered = nt;
                reordered.fields.swap(0, 1);
                col.update_notetype(reordered)?;
                Ok(note.id)
            })
            .await
            .unwrap();
            let opened = with_col(&st, move |col| col.get_note(id))
                .await
                .unwrap()
                .unwrap();
            let stale = vec!["Front".to_owned(), "Back".to_owned()];
            let n = opened.clone();
            let err = with_col(&st, move |col| {
                let mut n = n;
                col.update_note_checked(&mut n, &stale, None)
            })
            .await
            .unwrap_err();
            assert_eq!(err.kind, jade_core::error::AppErrorKind::Conflict);
            let current = vec!["Back".to_owned(), "Front".to_owned()];
            with_col(&st, move |col| {
                let mut n = opened;
                n.fields[0] = "saved".into();
                col.update_note_checked(&mut n, &current, None)
            })
            .await
            .unwrap();
            let got = with_col(&st, move |col| col.get_note(id)).await.unwrap();
            assert_eq!(got.unwrap().fields[0], "saved");
        });
    }

    #[test]
    fn add_with_a_stale_field_layout_is_a_conflict() {
        let dir = TempDir::new("wire-notes-add-layout");
        let st = open(&dir);
        tauri::async_runtime::block_on(async {
            let typed = with_col(&st, |col| {
                let name = col.stock_notetype(StockNotetypeKind::Basic)?.name;
                let mut nt = col
                    .get_notetype_by_name(&name)?
                    .ok_or_else(|| jade_core::AppError::not_found("basic"))?;
                let mut note = col.new_note(nt.id)?;
                note.fields = vec!["front".into(), "back".into()];
                nt.fields.swap(0, 1);
                col.update_notetype(nt)?;
                Ok(note)
            })
            .await
            .unwrap();
            let add = |names: [&str; 2]| {
                let mut n = typed.clone();
                let names = names.map(str::to_owned);
                with_col(&st, move |col| {
                    col.add_note_checked(&mut n, jade_core::ids::DeckId::DEFAULT, &names)
                })
            };
            let err = add(["Front", "Back"]).await.unwrap_err();
            assert_eq!(err.kind, jade_core::error::AppErrorKind::Conflict);
            let id = add(["Back", "Front"]).await.unwrap().output;
            let got = with_col(&st, move |col| col.get_note(id)).await.unwrap();
            assert!(got.is_some());
        });
    }

    /// QUIT-KEEPS: the draft goes with the note's own add, which a profile switch can't get between.
    #[test]
    fn adding_from_the_add_window_removes_its_draft_and_nothing_else_does() {
        let dir = TempDir::new("notes-add-draft");
        let st = open(&dir);
        let app = tauri::test::mock_builder()
            .build(crate::app_context())
            .unwrap();
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(crate::events::all())
            .mount_events(&app);
        let window = |label: &str| {
            let view = crate::shell::frame_ipc::window(&app, label);
            AsRef::<tauri::Webview<_>>::as_ref(&view).window()
        };
        let (add, main) = (window("add"), window("main"));
        tauri::async_runtime::block_on(async {
            let (nt, name) = with_col(&st, |col| {
                let name = col.stock_notetype(StockNotetypeKind::Basic)?.name;
                Ok((col.get_notetype_by_name(&name)?.unwrap().id, name))
            })
            .await
            .unwrap();
            let kept = || {
                st.with_draft_blocking(None, |_, file| {
                    let draft = file.begin_restore();
                    Ok(draft.map(|d| file.save(d)).is_some())
                })
                .unwrap()
            };
            let draft = jade_core::notes::AddDraft {
                notetype_id: nt,
                notetype_name: name,
                field_names: vec!["Front".into(), "Back".into()],
                fields: vec!["front".into(), "back".into()],
                tags: Vec::new(),
                deck_id: None,
                restoring: false,
            };
            st.with_draft_blocking(None, |_, file| file.save(draft))
                .unwrap();
            let run = |window: tauri::Window<tauri::test::MockRuntime>, first: &str| {
                let names = vec![first.to_owned(), "Back".to_owned()];
                let st = st.clone();
                async move {
                    let mut note = with_col(&st, move |col| col.new_note(nt)).await.unwrap();
                    note.fields = vec!["front".into(), "back".into()];
                    let deck = jade_core::ids::DeckId::DEFAULT;
                    super::add_note(&window, &st, note, deck, names).await
                }
            };
            // Refused, as the fields changed: nothing was added.
            run(add.clone(), "Word").await.unwrap_err();
            assert!(kept());
            // The sample notes of the first start.
            run(main, "Front").await.unwrap();
            assert!(kept());
            run(add, "Front").await.unwrap();
            assert!(!kept());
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
        use jade_core::image_occlusion::{ImageOcclusionNote, Occlusion, OcclusionShape};
        let dir = TempDir::new("test-notes-io");
        let st = open(&dir);
        let rect = |left: f32| OcclusionShape::Rect {
            left,
            top: 0.2,
            width: 0.3,
            height: 0.1,
            angle: None,
            fill: None,
            raw: Default::default(),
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
            with_col(&st, move |col| {
                col.update_image_occlusion_note(id, edited, None)
            })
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
    fn three_phase_generation_with_nothing_to_do_looks_for_no_program() {
        use jade_core::progress::JobContext;
        let dir = TempDir::new("test-notes-latex-3p");
        let st = open(&dir);
        // Switch off: an empty plan.
        let out = super::generate_latex_in_three_phases(&st, &[], &JobContext::none()).unwrap();
        assert_eq!(out.generated, 0);
        assert!(out.toolchain_available, "nothing was looked for");
        // Switch on, no note has LaTeX: still nothing to do.
        tauri::async_runtime::block_on(with_col(&st, |col| {
            col.set_config_json("latexGenerationEnabled", serde_json::Value::Bool(true))
                .map(|_| ())
        }))
        .unwrap();
        let out = super::generate_latex_in_three_phases(&st, &[], &JobContext::none()).unwrap();
        assert_eq!(out.generated, 0);
        assert!(out.toolchain_available);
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
            col.get_note(jade_core::ids::NoteId(1))
        }))
        .unwrap_err();
        assert_eq!(err.kind, jade_core::AppErrorKind::NotFound);
    }
}
