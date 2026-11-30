//! `stats_*` commands. Owner: queues-search. Thin adapters over `athena-core`
//! (ARCHITECTURE §5); the managed `State` parameter is invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.
//! The P18.02 Insights commands (`stats_trouble_spots`, `stats_deck_map`,
//! `stats_card_insights`) are defined here; the master registers them (S3m).

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, with_col};

/// Statistics screen data (home heatmap uses it too). (core step P06.05)
#[tauri::command]
#[specta::specta]
pub async fn stats_graphs(
    state: State<'_, AppState>,
    search: String,
    days: u32,
) -> Result<athena_core::stats::GraphsData, AppError> {
    with_col(&state, move |col| col.graphs(&search, days)).await
}

/// Card Info. (core step P06.05)
#[tauri::command]
#[specta::specta]
pub async fn stats_card(
    state: State<'_, AppState>,
    card_id: athena_core::ids::CardId,
) -> Result<athena_core::stats::CardStats, AppError> {
    with_col(&state, move |col| col.card_stats(card_id)).await
}

/// Insights dashboard tree (CCR-30). (core step P18.01)
#[tauri::command]
#[specta::specta]
pub async fn stats_insights_tree(
    state: State<'_, AppState>,
    period: athena_core::stats::InsightsPeriod,
) -> Result<athena_core::stats::InsightsTree, AppError> {
    with_col(&state, move |col| col.insights_tree(period)).await
}

/// Insights deck screen KPIs and series (CCR-30). (core step P18.01)
#[tauri::command]
#[specta::specta]
pub async fn stats_insights_deck(
    state: State<'_, AppState>,
    deck_id: athena_core::ids::DeckId,
    period: athena_core::stats::InsightsPeriod,
    include_streak: bool,
) -> Result<athena_core::stats::DeckInsights, AppError> {
    with_col(&state, move |col| {
        col.deck_insights(deck_id, period, include_streak)
    })
    .await
}

/// Insights trouble spots: leeches, hardest cards and tags. (core step P18.02)
#[tauri::command]
#[specta::specta]
pub async fn stats_trouble_spots(
    state: State<'_, AppState>,
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::stats::TroubleSpots, AppError> {
    with_col(&state, move |col| col.trouble_spots(deck_id)).await
}

/// Insights Card Map, columnar. (core step P18.02)
#[tauri::command]
#[specta::specta]
pub async fn stats_deck_map(
    state: State<'_, AppState>,
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::stats::DeckMap, AppError> {
    with_col(&state, move |col| col.deck_map(deck_id)).await
}

/// Insights per-card right/wrong tally. (core step P18.02)
#[tauri::command]
#[specta::specta]
pub async fn stats_card_insights(
    state: State<'_, AppState>,
    card_id: athena_core::ids::CardId,
) -> Result<athena_core::stats::CardInsights, AppError> {
    with_col(&state, move |col| col.card_insights(card_id)).await
}

/// Current study streak in days, 0 = hide the line (CCR-STUDY-SUMMARY). Read-only.
#[tauri::command]
#[specta::specta]
pub async fn stats_study_streak(
    state: State<'_, AppState>,
) -> Result<athena_core::stats::StudyStreak, AppError> {
    with_col(&state, |col| col.study_streak()).await
}

#[cfg(test)]
mod tests {
    use crate::commands::browser::test_support::{open_state, seed};
    use athena_core::AppErrorKind;
    use athena_core::search::SearchOrder;

    #[test]
    fn graphs_and_card_stats_read_the_open_collection() {
        let (_dir, st) = open_state("cmd-stats");
        st.with_col_blocking(|col| {
            seed(col);
            Ok(())
        })
        .unwrap();
        st.with_col_blocking(|col| col.graphs("deck:*", 30).map(|_| ()))
            .unwrap();
        let card = st
            .with_col_blocking(|col| col.search_cards("front:apple", SearchOrder::None))
            .unwrap()[0];
        st.with_col_blocking(|col| col.card_stats(card).map(|_| ()))
            .unwrap();
    }

    #[test]
    fn insights_read_the_open_collection() {
        use athena_core::ids::DeckId;
        use athena_core::stats::InsightsPeriod;
        let (_dir, st) = open_state("cmd-insights");
        st.with_col_blocking(|col| {
            seed(col);
            Ok(())
        })
        .unwrap();
        st.with_col_blocking(|col| col.insights_tree(InsightsPeriod::Week).map(|_| ()))
            .unwrap();
        st.with_col_blocking(|col| {
            col.deck_insights(DeckId(1), InsightsPeriod::Month, true)
                .map(|_| ())
        })
        .unwrap();
    }

    #[test]
    fn card_map_trouble_spots_and_card_insights_read_the_open_collection() {
        use athena_core::ids::{CardId, DeckId};
        let (_dir, st) = open_state("cmd-insights2");
        st.with_col_blocking(|col| {
            seed(col);
            Ok(())
        })
        .unwrap();
        let map = st.with_col_blocking(|col| col.deck_map(DeckId(1))).unwrap();
        let n = map.card_ids.len();
        assert!(n > 0);
        let lens = [
            map.right.len(),
            map.wrong.len(),
            map.last_result.len(),
            map.state.len(),
            map.due_day.len(),
        ];
        assert_eq!(lens, [n; 5]);
        st.with_col_blocking(|col| col.trouble_spots(DeckId(1)).map(|_| ()))
            .unwrap();
        let card = map.card_ids[0];
        let ci = st.with_col_blocking(|col| col.card_insights(card)).unwrap();
        assert_eq!(ci.card_id, card);
        let err = st
            .with_col_blocking(|col| col.card_insights(CardId(-1)).map(|_| ()))
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::NotFound);
    }

    #[test]
    fn bad_search_is_a_typed_error() {
        let (_dir, st) = open_state("cmd-stats-bad");
        let err = st
            .with_col_blocking(|col| col.graphs("\"open", 30).map(|_| ()))
            .unwrap_err();
        assert_ne!(err.kind, AppErrorKind::NotFound);
    }
}
