//! `study_*` commands. Owner: queues-search. Thin adapters over `athena-core`
//! (ARCHITECTURE §5); the managed `State` parameter is invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, with_col};

/// Next cards with states and counts; `scope` is the current deck or the whole collection
/// ("Study All", A-P11.01, CCR-29). (core step P05.04)
#[tauri::command]
#[specta::specta]
pub async fn study_queued_cards(
    state: State<'_, AppState>,
    scope: athena_core::scheduler::queue::StudyScope,
    fetch_limit: u32,
    intraday_learning_only: bool,
) -> Result<athena_core::scheduler::queue::QueuedCards, AppError> {
    with_col(&state, move |col| {
        col.get_queued_cards_in(scope, fetch_limit, intraday_learning_only)
    })
    .await
}

/// Counts for the scope (CCR-29). (core step P05.04)
#[tauri::command]
#[specta::specta]
pub async fn study_counts(
    state: State<'_, AppState>,
    scope: athena_core::scheduler::queue::StudyScope,
) -> Result<athena_core::scheduler::queue::QueueCounts, AppError> {
    with_col(&state, move |col| col.queue_counts_in(scope)).await
}

/// Deck list with counts. (core step P05.05)
#[tauri::command]
#[specta::specta]
pub async fn study_deck_tree(
    state: State<'_, AppState>,
) -> Result<athena_core::scheduler::queue::DeckTreeNodeWithCounts, AppError> {
    with_col(&state, |col| col.deck_tree_with_counts()).await
}

/// Congrats screen info. (core step P05.05)
#[tauri::command]
#[specta::specta]
pub async fn study_congrats_info(
    state: State<'_, AppState>,
    deck_id: Option<athena_core::ids::DeckId>,
) -> Result<athena_core::scheduler::queue::CongratsInfo, AppError> {
    with_col(&state, move |col| col.congrats_info(deck_id)).await
}

/// Start of a study session: now from the collection's clock (CCR-STUDY-SUMMARY). Read-only.
#[tauri::command]
#[specta::specta]
pub async fn study_session_mark(
    state: State<'_, AppState>,
) -> Result<athena_core::stats::SessionMark, AppError> {
    with_col(&state, |col| col.session_mark()).await
}

/// What the session since `since_ms` achieved (CCR-STUDY-SUMMARY). Read-only; `since_ms` outside
/// ±(2^53-1) is rejected naming the "session mark".
#[tauri::command]
#[specta::specta]
pub async fn study_session_summary(
    state: State<'_, AppState>,
    since_ms: i64,
) -> Result<athena_core::stats::SessionSummary, AppError> {
    with_col(&state, move |col| col.session_summary(since_ms)).await
}

#[cfg(test)]
mod tests {
    use crate::commands::browser::test_support::{open_state, seed};
    use athena_core::scheduler::queue::StudyScope;

    #[test]
    fn counts_queue_and_tree_reflect_new_cards() {
        let (_dir, st) = open_state("cmd-study");
        st.with_col_blocking(|col| {
            seed(col);
            Ok(())
        })
        .unwrap();
        let counts = st
            .with_col_blocking(|col| col.queue_counts_in(StudyScope::CurrentDeck))
            .unwrap();
        assert_eq!(counts.new, 3);
        let queued = st
            .with_col_blocking(|col| col.get_queued_cards_in(StudyScope::CurrentDeck, 2, false))
            .unwrap();
        assert_eq!(queued.cards.len(), 2);
        let tree = st
            .with_col_blocking(|col| col.deck_tree_with_counts())
            .unwrap();
        assert_eq!(tree.total_cards, 3);
        let info = st.with_col_blocking(|col| col.congrats_info(None)).unwrap();
        assert!(info.new_remaining);
    }

    #[test]
    fn collection_scope_is_available_in_core() {
        let (_dir, st) = open_state("cmd-study-all");
        st.with_col_blocking(|col| {
            seed(col);
            Ok(())
        })
        .unwrap();
        let all = st
            .with_col_blocking(|col| col.queue_counts_in(StudyScope::Collection))
            .unwrap();
        assert_eq!(all.new, 3);
    }
}
