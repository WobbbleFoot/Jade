//! `windows_*` commands (owner: platform, P09.05, CCR-1). The window manager itself lives in
//! `crate::shell::windows`; this is the thin IPC adapter.

use jade_core::AppError;
use jade_core::ids::DeckId;
use serde::{Deserialize, Serialize};
use specta::Type;

/// Every app window (DESIGN_SYSTEM §4). Each kind is a singleton with open-or-focus semantics and
/// restores its own size and position (window-state plugin, keyed by the window label).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum WindowKind {
    Main,
    Add,
    Browse,
    NoteTypes,
    Settings,
    CardInfo,
    DeckOptions,
    Stats,
    /// The About window: version, licence, source offer, credits, notices (P16.01).
    About,
}

impl WindowKind {
    /// Every kind, in menu order.
    pub const ALL: [WindowKind; 9] = [
        WindowKind::Main,
        WindowKind::Add,
        WindowKind::Browse,
        WindowKind::NoteTypes,
        WindowKind::Settings,
        WindowKind::CardInfo,
        WindowKind::DeckOptions,
        WindowKind::Stats,
        WindowKind::About,
    ];
}

/// Opens the window, or focuses it (unminimising and showing it) if it is already open. `deck` is
/// the deck it is opened for (Add, Deck Options), if one was named: its page reads it with
/// `windows_target`, again at each `window_target_changed` event.
#[tauri::command]
#[specta::specta]
pub async fn windows_open(
    app: tauri::AppHandle,
    window: WindowKind,
    deck: Option<DeckId>,
) -> Result<(), AppError> {
    crate::shell::windows::open_for(&app, window, deck)
        .map(|_| ())
        .map_err(|err| AppError::internal(format!("could not open the {window:?} window: {err}")))
}

/// Sync on close (SYNC-CLOSE-BG-b): the main page asks to run its incremental close sync behind a
/// hidden window (`background`), or to be shown again (a full sync started, or destroying failed).
/// Returns true only when main is now hidden for it; false for any other window, when this OS
/// keeps the overlay, or when hiding failed (the page then shows its overlay as before). Main is
/// destroyed 45 s after hiding if its page has not ended the close by then.
#[tauri::command]
#[specta::specta]
pub async fn windows_close_sync_background(
    window: tauri::Window,
    background: bool,
) -> Result<bool, AppError> {
    use tauri::Manager;
    crate::shell::close::close_sync_background(window.app_handle(), window.label(), background)
        .map_err(|err| AppError::internal(format!("could not show the main window: {err}")))
}

/// "Keep Editing": this window asked about unsaved work and the user stays. A quit that was
/// waiting for its close is dropped, so closing the main window later doesn't end the app.
#[tauri::command]
#[specta::specta]
pub async fn windows_cancel_quit(window: tauri::Window) -> Result<(), AppError> {
    use tauri::Manager;
    crate::shell::close::cancel_quit(window.app_handle(), window.label());
    Ok(())
}

/// The deck this window was last opened for (`windows_open`), or null when none was named. Listen
/// for `window_target_changed` before the first call, so no change is missed.
#[tauri::command]
#[specta::specta]
pub async fn windows_target(window: tauri::Window) -> Result<Option<DeckId>, AppError> {
    use tauri::Manager;
    Ok(crate::shell::windows::target(
        window.app_handle(),
        window.label(),
    ))
}
