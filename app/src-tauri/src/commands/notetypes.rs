//! `notetypes_*` commands. Owner: templates. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, mutate, with_col};

/// A note type. (core step P01.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_get(
    state: State<'_, AppState>,

    id: athena_core::ids::NotetypeId,
) -> Result<Option<athena_core::notetype::Notetype>, AppError> {
    with_col(&state, move |col| col.get_notetype(id)).await
}

/// Note types with use counts. (core step P01.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_names(
    state: State<'_, AppState>,
) -> Result<Vec<athena_core::notetype::NotetypeNameIdUse>, AppError> {
    with_col(&state, |col| col.get_notetype_names()).await
}

/// A fresh stock note type (for Add Note Type). (core step P02.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_stock(
    state: State<'_, AppState>,

    kind: athena_core::notetype::StockNotetypeKind,
) -> Result<athena_core::notetype::Notetype, AppError> {
    with_col(&state, move |col| col.stock_notetype(kind)).await
}

/// Adds a note type. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_add(
    window: tauri::Window,
    state: State<'_, AppState>,

    notetype: athena_core::notetype::Notetype,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::NotetypeId>, AppError> {
    mutate(&window, &state, move |col| col.add_notetype(notetype)).await
}

/// Saves fields/templates/CSS. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_update(
    window: tauri::Window,
    state: State<'_, AppState>,

    notetype: athena_core::notetype::Notetype,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.update_notetype(notetype)).await
}

/// Cards a save would delete. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_card_removals(
    state: State<'_, AppState>,

    notetype: athena_core::notetype::Notetype,
) -> Result<u32, AppError> {
    with_col(&state, move |col| {
        col.notetype_update_card_removals(&notetype)
    })
    .await
}

/// Clones a note type. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_clone(
    window: tauri::Window,
    state: State<'_, AppState>,

    id: athena_core::ids::NotetypeId,
    new_name: String,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::NotetypeId>, AppError> {
    mutate(&window, &state, move |col| {
        col.clone_notetype(id, &new_name)
    })
    .await
}

/// Deletes a note type and its notes. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_remove(
    window: tauri::Window,
    state: State<'_, AppState>,

    id: athena_core::ids::NotetypeId,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.remove_notetype(id)).await
}

/// Change Note Type with mapping. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_change(
    window: tauri::Window,
    state: State<'_, AppState>,

    request: athena_core::notetype::ChangeNotetypeRequest,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.change_notetype(request)).await
}

#[cfg(test)]
mod tests {
    //! The command bodies run these core calls through `with_col` against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use athena_core::notetype::StockNotetypeKind;
    use athena_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    #[test]
    fn stock_add_clone_remove_with_undo() {
        let dir = TempDir::new("wire-nt");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        tauri::async_runtime::block_on(async {
            let before = with_col(&st, |col| col.get_notetype_names())
                .await
                .unwrap()
                .len();
            let mut nt = with_col(&st, |col| {
                col.stock_notetype(StockNotetypeKind::BasicTyping)
            })
            .await
            .unwrap();
            nt.id = athena_core::ids::NotetypeId(0);
            nt.name = "Wired".into();
            let n = nt.clone();
            let id = with_col(&st, move |col| col.add_notetype(n))
                .await
                .unwrap()
                .output;
            let got = with_col(&st, move |col| col.get_notetype(id))
                .await
                .unwrap();
            let stored = got.unwrap();
            assert_eq!(stored.name, "Wired");
            let removals = with_col(&st, move |col| col.notetype_update_card_removals(&stored))
                .await
                .unwrap();
            assert_eq!(removals, 0);
            let cloned = with_col(&st, move |col| col.clone_notetype(id, "Wired copy"))
                .await
                .unwrap()
                .output;
            with_col(&st, move |col| col.remove_notetype(cloned))
                .await
                .unwrap();
            with_col(&st, |col| col.undo()).await.unwrap();
            let after = with_col(&st, |col| col.get_notetype_names())
                .await
                .unwrap()
                .len();
            assert_eq!(after, before + 2);
        });
    }
}
