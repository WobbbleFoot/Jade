//! Native menu commands (owner: platform).

use jade_core::AppError;

/// Names the change Edit › Undo and Redo would undo or redo (UNDO-MENU-LABEL): the main page
/// sends the already translated texts ("Undo Answer Card", or "" for the plain title) whenever the
/// collection's undo status changes. Main window only; a no-op without a native menu bar.
#[tauri::command]
#[specta::specta]
pub fn menu_set_undo_labels(
    window: tauri::Window,
    undo: String,
    redo: String,
) -> Result<(), AppError> {
    use tauri::Manager;
    if window.label() != crate::shell::windows::label(super::windows::WindowKind::Main) {
        return Err(AppError::invalid_input(
            "only the main window sets the Undo menu labels",
        ));
    }
    crate::shell::menu::set_undo_labels(window.app_handle(), &undo, &redo).map(|_| ())
}
