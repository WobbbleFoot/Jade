//! `windows_*` commands (owner: platform, P09.05, CCR-1). The window manager itself lives in
//! `crate::shell::windows`; this is the thin IPC adapter.

use athena_core::AppError;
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

/// Opens the window, or focuses it (unminimising and showing it) if it is already open.
#[tauri::command]
#[specta::specta]
pub async fn windows_open(app: tauri::AppHandle, window: WindowKind) -> Result<(), AppError> {
    crate::shell::windows::open_or_focus(&app, window)
        .map(|_| ())
        .map_err(|err| AppError::internal(format!("could not open the {window:?} window: {err}")))
}
