//! `search_*` commands. Owner: queues-search. Thin adapters over `athena-core`
//! (ARCHITECTURE §5); the managed `State` parameter is invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, with_col};

/// Normalises a search (errors carry position). (core step P06.01)
#[tauri::command]
#[specta::specta]
pub async fn search_normalize(text: String) -> Result<String, AppError> {
    // Pure: needs no open collection.
    athena_core::search::normalize_search(&text)
}

/// Builds search text from structured terms. (core step P06.01)
#[tauri::command]
#[specta::specta]
pub async fn search_build(
    terms: Vec<athena_core::search::SearchTerm>,
    joiner: athena_core::search::SearchJoiner,
) -> Result<String, AppError> {
    athena_core::search::build_search(&terms, joiner)
}

/// Matching card ids. (core step P06.02)
#[tauri::command]
#[specta::specta]
pub async fn search_cards(
    state: State<'_, AppState>,
    text: String,
    order: athena_core::search::SearchOrder,
) -> Result<Vec<athena_core::ids::CardId>, AppError> {
    with_col(&state, move |col| col.search_cards(&text, order)).await
}

/// Matching note ids. (core step P06.02)
#[tauri::command]
#[specta::specta]
pub async fn search_notes(
    state: State<'_, AppState>,
    text: String,
    order: athena_core::search::SearchOrder,
) -> Result<Vec<athena_core::ids::NoteId>, AppError> {
    with_col(&state, move |col| col.search_notes(&text, order)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::browser::test_support::{open_state, seed};
    use athena_core::search::SearchOrder;

    #[test]
    fn pure_commands_need_no_collection() {
        let text = tauri::async_runtime::block_on(search_normalize("  deck:a   b ".into()));
        assert!(text.is_ok());
        let err = tauri::async_runtime::block_on(search_normalize("\"unterminated".into()));
        assert!(err.is_err(), "parse errors surface as AppError");
    }

    #[test]
    fn searches_run_on_the_open_collection_and_bind_values() {
        let (_dir, st) = open_state("cmd-search");
        let (a, _) = st.with_col_blocking(|col| Ok(seed(col))).unwrap();
        let none = st
            .with_col_blocking(|col| col.search_cards("front:x' OR 1=1 --", SearchOrder::None))
            .unwrap();
        assert!(none.is_empty(), "injection text is only a bound value");
        let notes = st
            .with_col_blocking(|col| col.search_notes("front:apple", SearchOrder::None))
            .unwrap();
        assert_eq!(notes, vec![a]);
        let cards = st
            .with_col_blocking(|col| col.search_cards("tag:fruit", SearchOrder::None))
            .unwrap();
        assert_eq!(cards.len(), 2);
    }
}
