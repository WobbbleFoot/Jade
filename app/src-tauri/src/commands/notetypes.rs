//! `notetypes_*` commands. Owner: templates. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::{AppState, mutate, with_col};

/// A note type. (core step P01.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_get(
    state: State<'_, AppState>,

    id: jade_core::ids::NotetypeId,
) -> Result<Option<jade_core::notetype::Notetype>, AppError> {
    with_col(&state, move |col| col.get_notetype(id)).await
}

/// Note types with use counts. (core step P01.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_names(
    state: State<'_, AppState>,
) -> Result<Vec<jade_core::notetype::NotetypeNameIdUse>, AppError> {
    with_col(&state, |col| col.get_notetype_names()).await
}

/// A fresh stock note type (for Add Note Type). (core step P02.06)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_stock(
    state: State<'_, AppState>,

    kind: jade_core::notetype::StockNotetypeKind,
) -> Result<jade_core::notetype::Notetype, AppError> {
    with_col(&state, move |col| col.stock_notetype(kind)).await
}

/// Adds a note type. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_add(
    window: tauri::Window,
    state: State<'_, AppState>,

    notetype: jade_core::notetype::Notetype,
) -> Result<jade_core::ops::OpOutput<jade_core::ids::NotetypeId>, AppError> {
    mutate(&window, &state, move |col| col.add_notetype(notetype)).await
}

/// Saves fields/templates/CSS. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_update(
    window: tauri::Window,
    state: State<'_, AppState>,

    notetype: jade_core::notetype::Notetype,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.update_notetype(notetype)).await
}

/// Cards a save would delete. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_card_removals(
    state: State<'_, AppState>,

    notetype: jade_core::notetype::Notetype,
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

    id: jade_core::ids::NotetypeId,
    new_name: String,
) -> Result<jade_core::ops::OpOutput<jade_core::ids::NotetypeId>, AppError> {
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

    id: jade_core::ids::NotetypeId,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.remove_notetype(id)).await
}

/// Change Note Type with mapping. (core step P02.08)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_change(
    window: tauri::Window,
    state: State<'_, AppState>,

    request: jade_core::notetype::ChangeNotetypeRequest,
) -> Result<jade_core::ops::OpOutput<()>, AppError> {
    mutate(&window, &state, move |col| col.change_notetype(request)).await
}

/// The mapping Change Note Type starts from. (NOTETYPE-SAFE)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_change_defaults(
    state: State<'_, AppState>,

    old_notetype_id: jade_core::ids::NotetypeId,
    new_notetype_id: jade_core::ids::NotetypeId,
) -> Result<jade_core::notetype::NotetypeChangeDefaults, AppError> {
    with_col(&state, move |col| {
        col.notetype_change_defaults(old_notetype_id, new_notetype_id)
    })
    .await
}

/// Schema change and per-item name problems for an unsaved draft (pure, no collection lock).
/// (SCHEMA-CHECK-CORE, CCR-SCHEMA-1)
#[tauri::command]
#[specta::specta]
pub async fn notetypes_check_draft(
    original: jade_core::notetype::Notetype,
    draft: jade_core::notetype::Notetype,
) -> Result<jade_core::notetype::NotetypeDraftCheck, AppError> {
    // Pure and fast (no collection), so it never waits behind an import or other job.
    jade_core::notetype::check_notetype_draft(&original, &draft)
}

#[cfg(test)]
mod tests {
    //! The command bodies run these core calls through `with_col` against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use jade_core::notetype::StockNotetypeKind;
    use jade_core::time::{FixedClock, TimestampMillis};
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
            nt.id = jade_core::ids::NotetypeId(0);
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

    #[test]
    fn check_draft_flags_a_reorder_and_a_reserved_name() {
        let dir = TempDir::new("wire-nt-check");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        tauri::async_runtime::block_on(async {
            let id = with_col(&st, |col| Ok(col.get_notetype_names()?[0].id))
                .await
                .unwrap();
            let original = with_col(&st, move |col| col.get_notetype(id))
                .await
                .unwrap()
                .unwrap();
            let mut draft = original.clone();
            draft.fields.swap(0, 1);
            draft.fields[0].name = "Tags".into();
            let check = super::notetypes_check_draft(original, draft).await.unwrap();
            assert!(check.schema_change);
            assert_eq!(
                check.fields[0],
                Some(jade_core::notetype::NameProblem::Reserved)
            );
            assert!(check.templates.iter().all(Option::is_none));
        });
    }
}
