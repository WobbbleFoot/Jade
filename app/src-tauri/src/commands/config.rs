//! `config_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, mutate, with_col};

/// Settings window values. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_preferences(
    state: State<'_, AppState>,
) -> Result<athena_core::config::Preferences, AppError> {
    with_col(&state, move |col| col.get_preferences()).await
}

/// Saves settings window values. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_preferences(
    window: tauri::Window,
    state: State<'_, AppState>,
    prefs: athena_core::config::Preferences,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.set_preferences(prefs)).await
}

/// A boolean setting. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_bool(
    state: State<'_, AppState>,
    key: athena_core::config::BoolKey,
) -> Result<bool, AppError> {
    with_col(&state, move |col| col.get_bool(key)).await
}

/// Sets a boolean setting. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_bool(
    window: tauri::Window,
    state: State<'_, AppState>,
    key: athena_core::config::BoolKey,
    value: bool,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.set_bool(key, value)).await
}

/// A raw JSON value (UI-only keys like savedSearches). (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_get_json(
    state: State<'_, AppState>,
    key: String,
) -> Result<Option<serde_json::Value>, AppError> {
    with_col(&state, move |col| col.get_config_json(&key)).await
}

/// Sets a raw JSON value. (core step P01.03)
#[tauri::command]
#[specta::specta]
pub async fn config_set_json(
    window: tauri::Window,
    state: State<'_, AppState>,
    key: String,
    value: serde_json::Value,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.set_config_json(&key, value)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use athena_core::time::FixedClock;
    use std::sync::Arc;

    fn block<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).expect("store"),
            Arc::new(FixedClock::new(athena_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        );
        st.open_on_launch().expect("open");
        st
    }

    #[test]
    fn config_round_trips_and_undoes() {
        use athena_core::config::BoolKey;
        let dir = TempDir::new("cmd-config");
        let st = open_state(&dir);
        let before =
            block(with_col(&st, |col| col.get_bool(BoolKey::AddToCurrentDeck))).expect("get");
        block(with_col(&st, move |col| {
            col.set_bool(BoolKey::AddToCurrentDeck, !before)
        }))
        .expect("set");
        let now = block(with_col(&st, |col| col.get_bool(BoolKey::AddToCurrentDeck))).expect("get");
        assert_eq!(now, !before);
        block(with_col(&st, |col| col.undo())).expect("undo");
        let back =
            block(with_col(&st, |col| col.get_bool(BoolKey::AddToCurrentDeck))).expect("get");
        assert_eq!(back, before);

        let v = serde_json::json!({"a": [1, 2]});
        let v2 = v.clone();
        block(with_col(&st, move |col| {
            col.set_config_json("savedSearches", v2)
        }))
        .expect("set");
        let got = block(with_col(&st, |col| col.get_config_json("savedSearches"))).expect("get");
        assert_eq!(got, Some(v));

        let prefs = block(with_col(&st, |col| col.get_preferences())).expect("prefs");
        block(with_col(&st, move |col| col.set_preferences(prefs))).expect("set prefs");
    }
}
