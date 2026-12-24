//! Typed Rust → UI events (ARCHITECTURE §5). Owner: platform (emission); payload types are
//! contract (`docs/contracts/ipc.md`) and master-owned.

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri_specta::Event;

/// Progress of a long job; `job_id` is the id the caller passed to the command.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "progress")]
pub struct ProgressEvent {
    pub job_id: u32,
    pub progress: jade_core::progress::Progress,
}

/// Emitted after every mutation (in addition to the command's own result) so other windows
/// can invalidate their queries.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "op_changes")]
pub struct OpChangesEvent {
    pub changes: jade_core::OpChanges,
    pub op: jade_core::Op,
    /// Label of the window that caused it: it applies its own changes too, but skips what the caller already refreshed.
    pub origin_window: String,
}

/// The study day rolled over (P09.07): queues and counts are stale.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "day_rolled_over")]
pub struct DayRolledOverEvent {
    pub days_elapsed: u32,
}

/// Sync toolbar state changed (P13.07).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "sync_state")]
pub struct SyncStateEvent {
    pub status: jade_core::sync_client::SyncStatus,
}

/// A deep link or file-open request arrived (P09.06).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "deep_link")]
pub struct DeepLinkEvent {
    pub url: String,
}

/// Media files changed on disk (P07.03).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "media_changed")]
pub struct MediaChangedEvent {
    pub changed: u32,
}

/// An app action chosen from the native menu bar (P09.05, CCR-1). Sent only to the window that
/// should act on it (usually the focused one); the frontend command bus (`app/src/platform/`)
/// dispatches it like a keyboard shortcut or palette choice.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "menu_action")]
pub struct MenuActionEvent {
    pub action: MenuAction,
}

/// Every app action reachable from a menu, the shortcut table or the command palette (P09.05).
/// The serialised name is also the native menu item id and the i18n key suffix (`action.<name>`).
/// Titles, shortcuts and menu placement live in `shell::actions` / `shell::menu`.
/// OS roles (Quit, Close Window, Cut/Copy/Paste, Minimize, Hide, …) are not actions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum MenuAction {
    // App
    About,
    OpenSettings,
    // File
    OpenAdd,
    NewDeck,
    NewFilteredDeck,
    Import,
    Export,
    Sync,
    SwitchProfile,
    CreateBackup,
    CheckDatabase,
    CheckMedia,
    EmptyCards,
    // Edit
    Undo,
    Redo,
    Find,
    // View
    ToggleSidebar,
    ZoomIn,
    ZoomOut,
    ZoomReset,
    // Go
    GoBack,
    GoForward,
    GoToday,
    GoDecks,
    CommandPalette,
    // Study
    StudyNow,
    CustomStudy,
    ShowAnswer,
    AnswerAgain,
    AnswerHard,
    AnswerGood,
    AnswerEasy,
    EditNote,
    FlagRed,
    FlagOrange,
    FlagGreen,
    FlagBlue,
    FlagPink,
    FlagTurquoise,
    FlagPurple,
    ToggleMark,
    BuryCard,
    BuryNote,
    SuspendCard,
    SuspendNote,
    OpenCardInfo,
    ReplayAudio,
    RecordVoice,
    OpenDeckOptions,
    DeleteNote,
    // Window
    OpenMain,
    OpenBrowse,
    OpenBrowseWindow,
    OpenNoteTypes,
    OpenStats,
    // Help
    OpenHelp,
    ShowShortcuts,
    ShowOnboarding,
}

/// Another profile was opened (CCR-15): every window must drop its cached data.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "profile_switched")]
pub struct ProfileSwitchedEvent {
    /// Name of the profile now open.
    pub profile: String,
}

/// Main was shown again (second launch, Dock, menu) while it was hidden for a background close
/// sync (SYNC-CLOSE-BG-b-r1, CCR-SYNC-CLOSE-BG-1): the close is cancelled. Sent to main only; its
/// page keeps the window and lets the sync finish in it.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "close_sync_reopened")]
pub struct CloseSyncReopenedEvent;

/// An open window was opened again and should read what to show (`windows_target`), OPTIONS-WINDOW
/// b. Sent to that window only.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "window_target_changed")]
pub struct WindowTargetChangedEvent;

/// Files other than packages were dropped on this window (DROP-MEDIA). The page adds them to the
/// field at the point with `editor_add_dropped_media`; it is told names, never paths.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "files_dropped")]
pub struct FilesDroppedEvent {
    pub drop_id: u32,
    pub names: Vec<String>,
    /// Where, from the webview's top left: physical pixels on Windows, logical ones elsewhere.
    pub x: i32,
    pub y: i32,
}

/// Every event, for the tauri-specta builder.
pub fn all() -> tauri_specta::Events {
    tauri_specta::collect_events![
        ProgressEvent,
        OpChangesEvent,
        DayRolledOverEvent,
        SyncStateEvent,
        DeepLinkEvent,
        MediaChangedEvent,
        MenuActionEvent,
        crate::commands::profiles::CollectionHealth,
        ProfileSwitchedEvent,
        CloseSyncReopenedEvent,
        WindowTargetChangedEvent,
        FilesDroppedEvent
    ]
}
