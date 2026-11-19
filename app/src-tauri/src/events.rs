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
    pub progress: athena_core::progress::Progress,
}

/// Emitted after every mutation (in addition to the command's own result) so other windows
/// can invalidate their queries.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "op_changes")]
pub struct OpChangesEvent {
    pub changes: athena_core::OpChanges,
    pub op: athena_core::Op,
    /// Label of the window that caused it (so it can skip its own echo).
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
    pub status: athena_core::sync_client::SyncStatus,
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

/// Every event, for the tauri-specta builder.
pub fn all() -> tauri_specta::Events {
    tauri_specta::collect_events![
        ProgressEvent,
        OpChangesEvent,
        DayRolledOverEvent,
        SyncStateEvent,
        DeepLinkEvent,
        MediaChangedEvent
    ]
}
