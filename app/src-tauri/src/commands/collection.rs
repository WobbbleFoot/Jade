//! `collection_*` commands. Owner: core-storage. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::{AppState, mutate, with_col};

/// Undoes the last op (`Conflict` and no change when it is `refuse_op`); result carries changes and the op label. (core step P01.10)
#[tauri::command]
#[specta::specta]
pub async fn collection_undo(
    window: tauri::Window,
    state: State<'_, AppState>,
    refuse_op: Option<jade_core::ops::Op>,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| {
        col.undo_refusing(refuse_op.as_ref())
    })
    .await
}

/// Redoes the last undone op (`Conflict` and no change when it is `refuse_op`). (core step P01.10)
#[tauri::command]
#[specta::specta]
pub async fn collection_redo(
    window: tauri::Window,
    state: State<'_, AppState>,
    refuse_op: Option<jade_core::ops::Op>,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| {
        col.redo_refusing(refuse_op.as_ref())
    })
    .await
}

/// Labels for the Undo/Redo menu items. (core step P01.10)
#[tauri::command]
#[specta::specta]
pub async fn collection_undo_status(
    state: State<'_, AppState>,
) -> Result<jade_core::ops::UndoStatus, AppError> {
    with_col(&state, move |col| Ok(col.undo_status())).await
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
    fn undo_redo_status_follow_the_stack() {
        use jade_core::AppErrorKind;
        let dir = TempDir::new("cmd-collection");
        let st = open_state(&dir);
        let s = block(with_col(&st, |col| Ok(col.undo_status()))).expect("status");
        assert!(s.undo.is_none() && s.redo.is_none());
        let err = block(with_col(&st, |col| col.undo())).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
        block(with_col(&st, |col| col.add_deck("A"))).expect("add");
        let s = block(with_col(&st, |col| Ok(col.undo_status()))).expect("status");
        assert!(s.undo.is_some());
        block(with_col(&st, |col| col.undo())).expect("undo");
        let s = block(with_col(&st, |col| Ok(col.undo_status()))).expect("status");
        assert!(s.undo.is_none() && s.redo.is_some());
        block(with_col(&st, |col| col.redo())).expect("redo");
        let decks = block(with_col(&st, |col| col.get_all_decks())).expect("decks");
        assert!(decks.iter().any(|d| d.name == "A"));
    }
}
