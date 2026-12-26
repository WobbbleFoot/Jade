//! `decks_*` commands. Owner: core-storage. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::{AppState, JobRegistry, mutate, with_col};

/// A deck. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_get(
    state: State<'_, AppState>,
    id: jade_core::ids::DeckId,
) -> Result<Option<jade_core::decks::Deck>, AppError> {
    with_col(&state, move |col| {
        Ok(col.get_deck(id)?.map(jade_core::decks::Deck::shown))
    })
    .await
}

/// All decks. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_get_all(
    state: State<'_, AppState>,
) -> Result<Vec<jade_core::decks::Deck>, AppError> {
    with_col(&state, move |col| {
        let decks = col.get_all_decks()?;
        Ok(decks.into_iter().map(|deck| deck.listed()).collect())
    })
    .await
}

/// Hierarchy without counts (pickers). (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_tree(
    state: State<'_, AppState>,
) -> Result<jade_core::decks::DeckTreeNode, AppError> {
    with_col(&state, move |col| col.deck_tree()).await
}

/// Adds a deck (parents created). (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_add(
    window: tauri::Window,
    state: State<'_, AppState>,
    name: String,
) -> Result<jade_core::ops::OpOutput<jade_core::ids::DeckId>, AppError> {
    mutate(&window, &state, move |col| col.add_deck(&name)).await
}

/// Saves the deck settings that differ from `base`, the deck as the screen read it. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_update(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    deck: jade_core::decks::Deck,
    base: jade_core::decks::Deck,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    let out = mutate(&window, &state, move |col| col.save_deck_edits(deck, &base)).await?;
    super::config::run_pending_fsrs_job(&window, &state, &jobs).await?;
    Ok(out)
}

/// Renames a deck (children move). (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_rename(
    window: tauri::Window,
    state: State<'_, AppState>,
    id: jade_core::ids::DeckId,
    new_name: String,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.rename_deck(id, &new_name)).await
}

/// Drag & drop in the deck list. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_reparent(
    window: tauri::Window,
    state: State<'_, AppState>,
    ids: Vec<jade_core::ids::DeckId>,
    new_parent: Option<jade_core::ids::DeckId>,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| {
        col.reparent_decks(&ids, new_parent)
    })
    .await
}

/// Removes decks. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_remove(
    window: tauri::Window,
    state: State<'_, AppState>,
    ids: Vec<jade_core::ids::DeckId>,
    cards: jade_core::decks::RemoveDeckCards,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.remove_decks(&ids, cards)).await
}

/// Selects the deck to study. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_set_current(
    window: tauri::Window,
    state: State<'_, AppState>,
    id: jade_core::ids::DeckId,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.set_current_deck(id)).await
}

/// Collapses a deck in the list or browser sidebar. (core step P01.04)
#[tauri::command]
#[specta::specta]
pub async fn decks_set_collapsed(
    window: tauri::Window,
    state: State<'_, AppState>,
    id: jade_core::ids::DeckId,
    collapsed: bool,
    browser: bool,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| {
        col.set_deck_collapsed(id, collapsed, browser)
    })
    .await
}

/// All presets with use counts. (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_all(
    state: State<'_, AppState>,
) -> Result<Vec<jade_core::deckconfig::DeckConfigWithUse>, AppError> {
    with_col(&state, move |col| {
        let mut presets = col.get_deck_configs()?;
        for preset in &mut presets {
            preset.config = preset.config.clone().shown();
        }
        Ok(presets)
    })
    .await
}

/// The preset governing a deck. (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_for_deck(
    state: State<'_, AppState>,
    deck_id: jade_core::ids::DeckId,
) -> Result<jade_core::deckconfig::DeckConfig, AppError> {
    with_col(&state, move |col| Ok(col.config_for_deck(deck_id)?.shown())).await
}

/// Adds a preset with defaults. (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_add(
    window: tauri::Window,
    state: State<'_, AppState>,
    name: String,
) -> Result<jade_core::ops::OpOutput<jade_core::ids::DeckConfigId>, AppError> {
    mutate(&window, &state, move |col| col.add_deck_config(&name, None)).await
}

/// Saves the preset options that differ from `base`, the preset as the screen read it. (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_update(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    config: jade_core::deckconfig::DeckConfig,
    base: jade_core::deckconfig::DeckConfig,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    let out = mutate(&window, &state, move |col| {
        col.save_deck_config_edits(config, &base)
    })
    .await?;
    super::config::run_pending_fsrs_job(&window, &state, &jobs).await?;
    Ok(out)
}

/// Saves the Deck Options screen as one operation: presets, deck and subdecks. (core step OPTIONS-ONE-SAVE)
#[tauri::command]
#[specta::specta]
pub async fn decks_save_options(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    save: jade_core::deckconfig::DeckOptionsSave,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    let out = mutate(&window, &state, move |col| col.save_deck_options(save)).await?;
    super::config::run_pending_fsrs_job(&window, &state, &jobs).await?;
    Ok(out)
}

/// Removes a preset (decks fall back to Default). (core step P01.05)
#[tauri::command]
#[specta::specta]
pub async fn decks_config_remove(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    id: jade_core::ids::DeckConfigId,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    let out = mutate(&window, &state, move |col| col.remove_deck_config(id)).await?;
    super::config::run_pending_fsrs_job(&window, &state, &jobs).await?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::time::FixedClock;
    use std::sync::Arc;

    fn block<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).expect("store"),
            Arc::new(FixedClock::new(jade_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        );
        st.open_on_launch().expect("open");
        st
    }

    #[test]
    fn deck_ops_run_through_with_col_and_undo_round_trips() {
        use jade_core::decks::RemoveDeckCards;
        let dir = TempDir::new("cmd-decks");
        let st = open_state(&dir);
        let before = block(with_col(&st, |col| col.get_all_decks())).expect("all");
        let added = block(with_col(&st, |col| col.add_deck("Spanish::Verbs"))).expect("add");
        assert!(!added.changes.is_empty());
        let id = added.output;
        let got = block(with_col(&st, move |col| col.get_deck(id))).expect("get");
        assert_eq!(got.map(|d| d.name), Some("Spanish::Verbs".to_owned()));
        let tree = block(with_col(&st, |col| col.deck_tree())).expect("tree");
        assert!(tree.children.iter().any(|c| c.name == "Spanish"));
        let renamed = block(with_col(&st, move |col| {
            col.rename_deck(id, "Spanish::Nouns")
        }))
        .expect("rename");
        assert!(!renamed.changes.is_empty());
        block(with_col(&st, move |col| {
            col.remove_decks(&[id], RemoveDeckCards::Delete)
        }))
        .expect("remove");
        for _ in 0..3 {
            block(with_col(&st, |col| col.undo())).expect("undo");
        }
        let after = block(with_col(&st, |col| col.get_all_decks())).expect("all");
        assert_eq!(before, after, "undo restored the collection");
    }

    /// NAME-CAP: the commands that list decks and presets hand out a name past the limit shortened,
    /// and saving what they handed out keeps the real one.
    #[test]
    fn the_deck_and_preset_lists_shorten_a_name_past_the_limit() {
        use tauri::Manager;
        let dir = TempDir::new("cmd-long-names");
        let app = tauri::test::mock_app();
        app.manage(open_state(&dir));
        let state = || app.state::<AppState>();
        let real = "n".repeat(5_000);
        let long = real.clone();
        // As a sync or an older import could have stored it.
        let id = block(with_col(&state(), move |col| {
            col.transact(jade_core::ops::Op::AddDeck, |col| {
                col.get_or_create_normal_deck(&long)
            })
        }))
        .expect("add")
        .output;

        let shown = block(decks_get(state(), id)).expect("get").expect("deck");
        assert!(shown.name.starts_with("nnn") && shown.name.chars().count() <= 1_000);
        let all = block(decks_get_all(state())).expect("all");
        assert_eq!(all.len(), 2);
        assert!(all.contains(&shown));
        let edited = shown.clone();
        block(with_col(&state(), move |col| {
            col.save_deck_edits(edited, &shown)
        }))
        .expect("save");
        let stored = block(with_col(&state(), move |col| col.get_deck(id))).expect("stored");
        assert_eq!(stored.map(|d| d.name), Some(real));

        // Names within the limit are handed out as they are.
        let presets = block(decks_config_all(state())).expect("presets");
        let stored = block(with_col(&state(), |col| col.get_deck_configs())).expect("stored");
        assert_eq!(presets, stored);
        let of_deck = block(decks_config_for_deck(state(), id)).expect("preset");
        assert_eq!(of_deck, stored[0].config);
    }

    #[test]
    fn presets_add_update_remove() {
        let dir = TempDir::new("cmd-presets");
        let st = open_state(&dir);
        let n0 = block(with_col(&st, |col| col.get_deck_configs()))
            .expect("all")
            .len();
        let id = block(with_col(&st, |col| col.add_deck_config("Hard", None)))
            .expect("add")
            .output;
        let cfg = block(with_col(&st, move |col| col.get_deck_config(id)))
            .expect("get")
            .expect("exists");
        block(with_col(&st, move |col| col.update_deck_config(cfg))).expect("update");
        let n1 = block(with_col(&st, |col| col.get_deck_configs()))
            .expect("all")
            .len();
        assert_eq!(n1, n0 + 1);
        block(with_col(&st, move |col| col.remove_deck_config(id))).expect("remove");
        let deck = block(with_col(&st, |col| col.add_deck("X")))
            .expect("deck")
            .output;
        let governing = block(with_col(&st, move |col| col.config_for_deck(deck))).expect("for");
        assert_ne!(governing.id, id);
    }
}
