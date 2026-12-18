//! `browser_*` commands. Owner: queues-search. Thin adapters over `jade-core`
//! (ARCHITECTURE §5); the managed `State`/`Window` parameters are invisible to the TS bindings.
//! Mutations go through `mutate`, which also broadcasts `op_changes`.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::{AppState, mutate, with_col};

/// Column metadata. (core step P06.03)
#[tauri::command]
#[specta::specta]
pub async fn browser_columns(
    state: State<'_, AppState>,
) -> Result<Vec<jade_core::browser::BrowserColumnInfo>, AppError> {
    with_col(&state, |col| Ok(col.browser_columns())).await
}

/// Sorted ids. (core step P06.03)
#[tauri::command]
#[specta::specta]
pub async fn browser_search(
    state: State<'_, AppState>,
    text: String,
    mode: jade_core::browser::BrowserMode,
    column: jade_core::browser::BrowserColumn,
    reverse: bool,
) -> Result<Vec<i64>, AppError> {
    with_col(&state, move |col| {
        col.browser_search(&text, mode, column, reverse)
    })
    .await
}

/// One page of sorted ids plus the total match count (CCR-25). (core step P15.01b)
#[tauri::command]
#[specta::specta]
pub async fn browser_search_page(
    state: State<'_, AppState>,
    search: String,
    mode: jade_core::browser::BrowserMode,
    column: jade_core::browser::BrowserColumn,
    reverse: bool,
    offset: u32,
    limit: u32,
) -> Result<jade_core::browser::BrowserPage, AppError> {
    with_col(&state, move |col| {
        col.browser_search_page(&search, mode, column, reverse, offset, limit)
    })
    .await
}

/// Positions of `ids` in the sorted search plus the match count, without sending the id list
/// (CCR-BROWSER-INDEX-OF-1). `null` = not in the results. (core step BROWSER-INDEX-OF)
#[tauri::command]
#[specta::specta]
pub async fn browser_index_of(
    state: State<'_, AppState>,
    search: String,
    mode: jade_core::browser::BrowserMode,
    column: jade_core::browser::BrowserColumn,
    reverse: bool,
    ids: Vec<i64>,
) -> Result<jade_core::browser::BrowserPositions, AppError> {
    with_col(&state, move |col| {
        col.browser_index_of(&search, mode, column, reverse, &ids)
    })
    .await
}

/// Rows for visible ids. Cells are typed `CellValue`s the UI formats through i18n
/// (A-P06.03). (core step P06.03)
#[tauri::command]
#[specta::specta]
pub async fn browser_rows(
    state: State<'_, AppState>,
    ids: Vec<i64>,
    mode: jade_core::browser::BrowserMode,
    columns: Vec<jade_core::browser::BrowserColumn>,
) -> Result<Vec<jade_core::browser::BrowserRow>, AppError> {
    with_col(&state, move |col| col.browser_rows(&ids, mode, &columns)).await
}

/// Card ids of notes, note by note in the given order (each note's cards by id), as Anki's
/// `card_ids_of_notes`: notes-mode Reposition and Forget keep the table order.
/// (core step REPOSITION-NOTES-ORDER)
#[tauri::command]
#[specta::specta]
pub async fn browser_card_ids_of_notes(
    state: State<'_, AppState>,
    note_ids: Vec<jade_core::ids::NoteId>,
) -> Result<Vec<jade_core::ids::CardId>, AppError> {
    with_col(&state, move |col| col.card_ids_of_notes(&note_ids)).await
}

/// Change Deck. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_set_deck(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<jade_core::ids::CardId>,
    deck_id: jade_core::ids::DeckId,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.set_deck(&card_ids, deck_id)).await
}

/// Add tags. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_add_tags(
    window: tauri::Window,
    state: State<'_, AppState>,
    note_ids: Vec<jade_core::ids::NoteId>,
    tags: String,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| {
        col.add_tags_to_notes(&note_ids, &tags)
    })
    .await
}

/// Remove tags. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_remove_tags(
    window: tauri::Window,
    state: State<'_, AppState>,
    note_ids: Vec<jade_core::ids::NoteId>,
    tags: String,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| {
        col.remove_tags_from_notes(&note_ids, &tags)
    })
    .await
}

/// Clear tags. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_clear_tags(
    window: tauri::Window,
    state: State<'_, AppState>,
    note_ids: Vec<jade_core::ids::NoteId>,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.clear_note_tags(&note_ids)).await
}

/// Find & replace in tags. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_find_replace_tag(
    window: tauri::Window,
    state: State<'_, AppState>,
    note_ids: Vec<jade_core::ids::NoteId>,
    search: String,
    replacement: String,
    regex: bool,
    match_case: bool,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| {
        col.find_and_replace_tag(&note_ids, &search, &replacement, regex, match_case)
    })
    .await
}

/// Toggle Mark. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_toggle_mark(
    window: tauri::Window,
    state: State<'_, AppState>,
    note_ids: Vec<jade_core::ids::NoteId>,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.toggle_mark_notes(&note_ids)).await
}

/// Find & replace in fields. (core step P06.04)
#[tauri::command]
#[specta::specta]
pub async fn browser_find_and_replace(
    window: tauri::Window,
    state: State<'_, AppState>,
    request: jade_core::browser::FindReplaceRequest,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.find_and_replace(request)).await
}

#[cfg(test)]
pub(crate) mod test_support {
    use crate::profile::store::tests::TempDir;
    use crate::profile::{AppState, ProfileStore};
    use jade_core::Collection;
    use jade_core::ids::{DeckId, NoteId, NotetypeId};
    use jade_core::notes::Note;
    use jade_core::notetype::{CardTemplate, NoteField, Notetype};
    use jade_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    /// A temp profile with an open (empty) collection. Keep the `TempDir` alive.
    pub(crate) fn open_state(tag: &str) -> (TempDir, AppState) {
        let dir = TempDir::new(tag);
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_710_084_600_000))),
        );
        st.open_on_launch().unwrap();
        (dir, st)
    }

    fn add(col: &mut Collection, nt: NotetypeId, front: &str, tags: &[&str]) -> NoteId {
        let mut note = Note {
            notetype_id: nt,
            fields: vec![front.into(), "back".into()],
            tags: tags.iter().map(|t| (*t).to_owned()).collect(),
            ..Note::default()
        };
        col.add_note(&mut note, DeckId(1)).unwrap();
        note.id
    }

    /// Three Basic notes: apple and pear tagged `fruit`, stone untagged. Returns (apple, pear).
    pub(crate) fn seed(col: &mut Collection) -> (NoteId, NoteId) {
        let mut template = CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        };
        template.config.q_format = "{{Front}}".into();
        template.config.a_format = "{{FrontSide}}<hr id=answer>{{Back}}".into();
        let nt = Notetype {
            name: "Basic".into(),
            fields: ["Front", "Back"]
                .map(|name| NoteField {
                    name: name.into(),
                    ..NoteField::default()
                })
                .to_vec(),
            templates: vec![template],
            ..Notetype::default()
        };
        let nt = col.add_notetype(nt).unwrap().output;
        let apple = add(col, nt, "apple", &["fruit"]);
        let pear = add(col, nt, "pear", &["fruit"]);
        add(col, nt, "stone", &[]);
        (apple, pear)
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{open_state, seed};
    use jade_core::AppErrorKind;
    use jade_core::browser::{BrowserColumn, BrowserMode};
    use jade_core::search::SearchOrder;

    #[test]
    fn no_open_collection_is_not_found() {
        let (_dir, st) = open_state("cmd-browser-none");
        st.close().unwrap();
        let err = st
            .with_col_blocking(|col| Ok(col.browser_columns()))
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::NotFound);
    }

    #[test]
    fn table_read_path_returns_ids_and_typed_rows() {
        let (_dir, st) = open_state("cmd-browser-read");
        st.with_col_blocking(|col| {
            seed(col);
            Ok(())
        })
        .unwrap();
        let cols = st
            .with_col_blocking(|col| Ok(col.browser_columns()))
            .unwrap();
        assert!(!cols.is_empty());
        let ids = st
            .with_col_blocking(|col| {
                col.browser_search(
                    "tag:fruit",
                    BrowserMode::Cards,
                    BrowserColumn::SortField,
                    false,
                )
            })
            .unwrap();
        assert_eq!(ids.len(), 2);
        let rows = st
            .with_col_blocking(|col| {
                col.browser_rows(&ids, BrowserMode::Cards, &[BrowserColumn::SortField])
            })
            .unwrap();
        assert_eq!(rows.len(), 2);
    }

    #[test]
    fn card_ids_of_notes_keep_the_given_note_order() {
        // REPOSITION-NOTES-ORDER: notes-mode Reposition/Forget get the cards in table order.
        let (_dir, st) = open_state("cmd-browser-cids-of-nids");
        let (apple, pear) = st.with_col_blocking(|col| Ok(seed(col))).unwrap();
        let of = |nid| {
            st.with_col_blocking(move |col| col.card_ids_of_note(nid))
                .unwrap()
        };
        let (apple_cards, pear_cards) = (of(apple), of(pear));
        let ids = st
            .with_col_blocking(move |col| col.card_ids_of_notes(&[pear, apple]))
            .unwrap();
        assert_eq!(ids, [pear_cards, apple_cards].concat());
    }

    #[test]
    fn bulk_ops_change_the_collection_and_report_counts() {
        let (_dir, st) = open_state("cmd-browser-bulk");
        let (apple, pear) = st.with_col_blocking(|col| Ok(seed(col))).unwrap();
        let out = st
            .with_col_blocking(|col| col.add_tags_to_notes(&[apple, pear], "red"))
            .unwrap();
        assert_eq!(out.output, 2);
        assert!(!out.changes.is_empty());
        let red = st
            .with_col_blocking(|col| col.search_notes("tag:red", SearchOrder::None))
            .unwrap();
        assert_eq!(red.len(), 2);
        let out = st
            .with_col_blocking(|col| col.remove_tags_from_notes(&[apple], "red"))
            .unwrap();
        assert_eq!(out.output, 1);
        let out = st
            .with_col_blocking(|col| col.clear_note_tags(&[pear]))
            .unwrap();
        assert_eq!(out.output, 1);
    }
}
