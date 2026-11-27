//! `tags_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, mutate, with_col};

/// All tags. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_all(state: State<'_, AppState>) -> Result<Vec<athena_core::tags::Tag>, AppError> {
    with_col(&state, move |col| col.all_tags()).await
}

/// Tag hierarchy for the sidebar. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_tree(
    state: State<'_, AppState>,
) -> Result<Vec<athena_core::tags::TagTreeNode>, AppError> {
    with_col(&state, move |col| col.tag_tree()).await
}

/// Renames a tag and its children. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_rename(
    window: tauri::Window,
    state: State<'_, AppState>,
    old_name: String,
    new_name: String,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| {
        col.rename_tag(&old_name, &new_name)
    })
    .await
}

/// Moves tags under a parent. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_reparent(
    window: tauri::Window,
    state: State<'_, AppState>,
    tags: Vec<String>,
    new_parent: Option<String>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| {
        col.reparent_tags(&tags, new_parent)
    })
    .await
}

/// Removes tags everywhere. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_remove(
    window: tauri::Window,
    state: State<'_, AppState>,
    tags: Vec<String>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.remove_tags(&tags)).await
}

/// Drops unused tags. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_clear_unused(
    window: tauri::Window,
    state: State<'_, AppState>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.clear_unused_tags()).await
}

/// Collapses a tag in the sidebar. (core step P01.08)
#[tauri::command]
#[specta::specta]
pub async fn tags_set_collapsed(
    window: tauri::Window,
    state: State<'_, AppState>,
    tag: String,
    collapsed: bool,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| {
        col.set_tag_collapsed(&tag, collapsed)
    })
    .await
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
    fn tag_ops_and_undo() {
        let dir = TempDir::new("cmd-tags");
        let st = open_state(&dir);
        block(with_col(&st, |col| {
            col.register_tags(&["lang::es".to_owned(), "lang::fr".to_owned()])
        }))
        .expect("register");
        let all = block(with_col(&st, |col| col.all_tags())).expect("all");
        assert!(all.iter().any(|t| t.name == "lang::es"));
        let tree = block(with_col(&st, |col| col.tag_tree())).expect("tree");
        assert_eq!(tree.len(), 1);
        block(with_col(&st, |col| col.set_tag_collapsed("lang", true))).expect("collapse");
        block(with_col(&st, |col| col.rename_tag("lang::es", "lang::spa"))).expect("rename");
        block(with_col(&st, |col| col.clear_unused_tags())).expect("clear");
        let left = block(with_col(&st, |col| col.all_tags())).expect("all");
        assert!(left.is_empty(), "unused tags dropped");
        block(with_col(&st, |col| col.undo())).expect("undo clear");
        let back = block(with_col(&st, |col| col.all_tags())).expect("all");
        assert!(back.iter().any(|t| t.name == "lang::spa"));
    }
}
