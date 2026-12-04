//! `stats_*` commands. Owner: queues-search. Thin adapters over `jade-core`
//! (ARCHITECTURE §5); the managed `State` parameter is invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.
//! The P18.02 Insights commands (`stats_trouble_spots`, `stats_deck_map`,
//! `stats_card_insights`) are defined here; the master registers them (S3m).

use jade_core::AppError;
use tauri::State;

use crate::profile::{AppState, with_col};

/// Statistics screen data (home heatmap uses it too). (core step P06.05)
#[tauri::command]
#[specta::specta]
pub async fn stats_graphs(
    state: State<'_, AppState>,
    search: String,
    days: u32,
) -> Result<jade_core::stats::GraphsData, AppError> {
    with_col(&state, move |col| col.graphs(&search, days)).await
}

/// Card Info. (core step P06.05)
#[tauri::command]
#[specta::specta]
pub async fn stats_card(
    state: State<'_, AppState>,
    card_id: jade_core::ids::CardId,
) -> Result<jade_core::stats::CardStats, AppError> {
    with_col(&state, move |col| col.card_stats(card_id)).await
}

/// Insights dashboard tree (CCR-30). (core step P18.01)
#[tauri::command]
#[specta::specta]
pub async fn stats_insights_tree(
    state: State<'_, AppState>,
    period: jade_core::stats::InsightsPeriod,
) -> Result<jade_core::stats::InsightsTree, AppError> {
    with_col(&state, move |col| col.insights_tree(period)).await
}

/// Insights deck screen KPIs and series (CCR-30). (core step P18.01)
#[tauri::command]
#[specta::specta]
pub async fn stats_insights_deck(
    state: State<'_, AppState>,
    deck_id: jade_core::ids::DeckId,
    period: jade_core::stats::InsightsPeriod,
    include_streak: bool,
) -> Result<jade_core::stats::DeckInsights, AppError> {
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
    deck_id: jade_core::ids::DeckId,
) -> Result<jade_core::stats::TroubleSpots, AppError> {
    with_col(&state, move |col| col.trouble_spots(deck_id)).await
}

/// Insights Card Map, columnar. (core step P18.02)
#[tauri::command]
#[specta::specta]
pub async fn stats_deck_map(
    state: State<'_, AppState>,
    deck_id: jade_core::ids::DeckId,
) -> Result<jade_core::stats::DeckMap, AppError> {
    with_col(&state, move |col| col.deck_map(deck_id)).await
}

/// Insights per-card right/wrong tally. (core step P18.02)
#[tauri::command]
#[specta::specta]
pub async fn stats_card_insights(
    state: State<'_, AppState>,
    card_id: jade_core::ids::CardId,
) -> Result<jade_core::stats::CardInsights, AppError> {
    with_col(&state, move |col| col.card_insights(card_id)).await
}

/// Current study streak in days, 0 = hide the line (CCR-STUDY-SUMMARY). Read-only.
#[tauri::command]
#[specta::specta]
pub async fn stats_study_streak(
    state: State<'_, AppState>,
) -> Result<jade_core::stats::StudyStreak, AppError> {
    with_col(&state, |col| col.study_streak()).await
}

#[cfg(test)]
mod tests {
    use crate::commands::browser::test_support::{open_state, seed};
    use jade_core::AppErrorKind;
    use jade_core::search::SearchOrder;
    use jade_core::stats::CardCounts;

    #[test]
    fn graphs_and_card_stats_read_the_open_collection() {
        let (_dir, st) = open_state("cmd-stats");
        let (apple, _) = st.with_col_blocking(|col| Ok(seed(col))).unwrap();
        let graphs = st
            .with_col_blocking(|col| col.graphs("deck:*", 30))
            .unwrap();
        // Three fresh notes: three new cards and nothing else.
        assert_eq!(
            graphs.card_counts,
            CardCounts {
                new: 3,
                ..CardCounts::default()
            }
        );
        let card = st
            .with_col_blocking(|col| col.search_cards("front:apple", SearchOrder::None))
            .unwrap()[0];
        let stats = st.with_col_blocking(|col| col.card_stats(card)).unwrap();
        assert_eq!(stats.card_id, card);
        assert_eq!(stats.note_id, apple);
        assert_eq!(stats.deck, "Default");
        // The seed's "Basic" meets the stock "Basic" of a fresh collection, so core makes the
        // name unique with a "+", like Anki's `ensure_notetype_name_unique`.
        assert_eq!(stats.notetype, "Basic+");
        assert_eq!(stats.template, "Card 1");
    }

    #[test]
    fn insights_read_the_open_collection() {
        use jade_core::ids::DeckId;
        use jade_core::stats::InsightsPeriod;
        let (_dir, st) = open_state("cmd-insights");
        st.with_col_blocking(|col| {
            seed(col);
            Ok(())
        })
        .unwrap();
        let tree = st
            .with_col_blocking(|col| col.insights_tree(InsightsPeriod::Week))
            .unwrap();
        let default = tree.nodes.iter().find(|n| n.deck_id == DeckId(1));
        assert_eq!(default.map(|n| n.card_count), Some(3));
        let deck = st
            .with_col_blocking(|col| col.deck_insights(DeckId(1), InsightsPeriod::Month, true))
            .unwrap();
        assert_eq!(deck.node.deck_id, DeckId(1));
        assert_eq!(deck.node.card_count, 3);
        assert_eq!(deck.forecast_next_7.len(), 7);
    }

    #[test]
    fn card_map_trouble_spots_and_card_insights_read_the_open_collection() {
        use jade_core::ids::{CardId, DeckId};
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
        // Nothing has been reviewed, so there are no leeches and no hardest cards.
        let spots = st
            .with_col_blocking(|col| col.trouble_spots(DeckId(1)))
            .unwrap();
        assert!(spots.leeches.is_empty());
        assert!(spots.hardest_cards.is_empty());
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
        assert_eq!(err.kind, AppErrorKind::SearchError);
    }
}
