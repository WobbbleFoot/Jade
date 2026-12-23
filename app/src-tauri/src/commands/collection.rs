//! `collection_*` commands. Owner: core-storage. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::{AppState, mutate, with_col};

/// Undoes the last op (`Conflict` and no change when it is `refuse_op`, or not the entry numbered `only_step`); result carries changes and the op label. (core step P01.10)
#[tauri::command]
#[specta::specta]
pub async fn collection_undo(
    window: tauri::Window,
    state: State<'_, AppState>,
    refuse_op: Option<jade_core::ops::Op>,
    only_step: Option<u32>,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    undo(&window, &state, refuse_op, only_step).await
}

/// The body of `collection_undo` for any runtime, so a test can run it in a mock window.
async fn undo<R: tauri::Runtime>(
    window: &tauri::Window<R>,
    state: &AppState,
    refuse_op: Option<jade_core::ops::Op>,
    only_step: Option<u32>,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(window, state, move |col| {
        col.undo_refusing(refuse_op.as_ref(), only_step)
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

    /// UNDO-STEP through the command bodies in a real (mock-runtime) window: flag a card, answer
    /// it, save the Add window's pins, then press the flag toast's Undo.
    #[test]
    fn a_stale_toast_undo_is_refused_and_a_pin_save_is_not_an_entry() {
        use crate::commands::{config::set_json, scheduler::answer_card_impl};
        use jade_core::cards::Flag;
        use jade_core::ids::DeckId;
        use jade_core::notes::Note;
        use jade_core::ops::Op;
        use jade_core::scheduler::{answering::CardAnswer, states::Rating};
        use jade_core::time::TimestampMillis;
        use jade_core::{AppError, AppErrorKind};
        use tauri::Listener;

        let dir = TempDir::new("cmd-undo-step");
        let st = open_state(&dir);
        let app = tauri::test::mock_builder()
            .build(crate::app_context())
            .expect("app");
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(crate::events::all())
            .mount_events(&app);
        let main = crate::shell::frame_ipc::window(&app, "main");
        let window = AsRef::<tauri::Webview<_>>::as_ref(&main).window();
        let (sent, heard) = std::sync::mpsc::channel();
        app.listen_any("op_changes", move |e| {
            let _ = sent.send(e.payload().to_owned());
        });

        let id = block(with_col(&st, |col| {
            let nt = col
                .get_notetype_by_name("Basic")?
                .ok_or_else(|| AppError::internal("no Basic"))?;
            let mut note = Note {
                notetype_id: nt.id,
                fields: vec!["f".into(), "b".into()],
                ..Note::default()
            };
            col.add_note(&mut note, DeckId(1))?;
            Ok(col.card_ids_of_note(note.id)?[0])
        }))
        .expect("note");
        let flagged = block(with_col(&st, move |col| {
            col.set_card_flag(&[id], Flag::Red)
        }))
        .expect("flag");
        let states = block(with_col(&st, move |col| col.get_scheduling_states(id))).expect("st");
        let answer = CardAnswer {
            card_id: id,
            current_state: states.current,
            new_state: states.good,
            rating: Rating::Good,
            answered_at: TimestampMillis(1_700_000_000_000),
            milliseconds_taken: 1000,
            custom_data: None,
        };
        let answered = block(answer_card_impl(&st, answer)).expect("answer");
        let card = block(with_col(&st, move |col| col.get_card(id))).expect("card");

        // The pins: other windows hear of the change, the stack does not.
        let pins = serde_json::json!({ "sticky": [true] });
        let saved = block(set_json(&window, &st, "pins".into(), pins.clone(), false));
        assert_eq!(saved.expect("pins").undo_step, None);
        let event: crate::events::OpChangesEvent =
            serde_json::from_str(&heard.try_recv().expect("op_changes")).expect("payload");
        assert!(event.changes.config && event.origin_window == "main");

        let err = block(undo(&window, &st, None, flagged.undo_step)).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict);
        assert_eq!(
            err.details,
            Some(serde_json::json!({ "reason": "notLatest" }))
        );
        let now = block(with_col(&st, move |col| col.get_card(id))).expect("card");
        assert_eq!(now, card, "the answer stays");

        // The answer is still the latest entry, whatever the pin save wrote after it.
        let undone = block(undo(&window, &st, None, answered.undo_step)).expect("undo");
        assert_eq!(undone.op, Op::AnswerCard);
        let kept = block(with_col(&st, |col| col.get_config_json("pins"))).expect("pins");
        assert_eq!(kept, Some(pins));

        // With `undoable` the same write is an entry.
        let entry = block(set_json(&window, &st, "k".into(), 1.into(), true)).expect("k");
        assert!(entry.undo_step.is_some());
    }
}
