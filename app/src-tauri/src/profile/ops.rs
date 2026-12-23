//! The command pattern for every feature (P09.02, ARCHITECTURE §5, ADR-0003).
//!
//! Reads:
//! ```ignore
//! #[tauri::command]
//! #[specta::specta]
//! pub async fn decks_get_all(state: State<'_, AppState>) -> Result<Vec<Deck>, AppError> {
//!     with_col(&state, |col| col.get_all_decks()).await
//! }
//! ```
//! Mutations (also broadcast `op_changes` so other windows refresh):
//! ```ignore
//! #[tauri::command]
//! #[specta::specta]
//! pub async fn decks_add(
//!     window: tauri::Window,
//!     state: State<'_, AppState>,
//!     name: String,
//! ) -> Result<OpOutput<DeckId>, AppError> {
//!     mutate(&window, &state, move |col| col.add_deck(&name)).await
//! }
//! ```
//! `State` and `Window` parameters are invisible to the generated TS bindings, so adding them
//! does not change the TS signature.

use jade_core::{AppError, OpOutput, collection::Collection};
use tauri_specta::Event;

use super::state::{AppState, with_col};
use crate::events::OpChangesEvent;

/// The `op_changes` broadcast for a finished op, or `None` when nothing changed (a no-op
/// must not make every window refetch).
pub fn op_changes_event<T>(out: &OpOutput<T>, origin_window: &str) -> Option<OpChangesEvent> {
    (!out.changes.is_empty()).then(|| OpChangesEvent {
        changes: out.changes.clone(),
        op: out.op.clone(),
        origin_window: origin_window.to_owned(),
    })
}

/// Runs a mutating core call on a blocking thread, then emits `op_changes` to every window.
/// The calling window still gets the `OpOutput` as its result (and skips its own echo via
/// `originWindow`).
pub async fn mutate<T, F, R>(
    window: &tauri::Window<R>,
    state: &AppState,
    f: F,
) -> Result<OpOutput<T>, AppError>
where
    R: tauri::Runtime,
    T: Send + 'static,
    F: FnOnce(&mut Collection) -> Result<OpOutput<T>, AppError> + Send + 'static,
{
    let out = with_col(state, f).await?;
    if let Some(event) = op_changes_event(&out, window.label()) {
        // A failed broadcast must not turn a committed op into an error for the caller.
        if let Err(err) = event.emit(window) {
            eprintln!("op_changes emit failed: {err}");
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::{AppErrorKind, time::FixedClock};
    use std::sync::Arc;

    fn open_state(dir: &TempDir) -> AppState {
        let store = ProfileStore::new(dir.path()).unwrap();
        let st = AppState::new(
            store,
            Arc::new(FixedClock::new(jade_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        );
        st.open_on_launch().unwrap();
        st
    }

    #[test]
    fn mutation_on_temp_collection_yields_broadcast() {
        let dir = TempDir::new("ops-mutate");
        let st = open_state(&dir);
        let out =
            tauri::async_runtime::block_on(with_col(&st, |col| col.add_deck("Spanish"))).unwrap();
        let event = op_changes_event(&out, "browse").expect("a real op broadcasts");
        assert!(event.changes.decks);
        assert_eq!(event.op, out.op);
        assert_eq!(event.origin_window, "browse");
        // The change is visible to the next command.
        let undo = tauri::async_runtime::block_on(with_col(&st, |col| col.undo())).unwrap();
        assert!(undo.changes.decks);
    }

    #[test]
    fn empty_changes_do_not_broadcast() {
        let out = OpOutput {
            output: (),
            changes: jade_core::OpChanges::none(),
            op: jade_core::Op::AddDeck,
            undo_step: None,
        };
        assert!(op_changes_event(&out, "main").is_none());
    }

    #[test]
    fn commands_without_open_collection_fail_not_found() {
        let dir = TempDir::new("ops-closed");
        let st = open_state(&dir);
        st.close().unwrap();
        let err =
            tauri::async_runtime::block_on(with_col(&st, |col| col.add_deck("x"))).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::NotFound);
    }
}
