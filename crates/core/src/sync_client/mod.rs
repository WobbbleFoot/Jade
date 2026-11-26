//! Collection sync client (SYNC_PROTOCOL §4, §6). Never talks to AnkiWeb.
//!
//! Owner: sync (P13.06). Contract: master. Wire types live in `athena-sync-types`.

pub mod engine;
#[cfg(test)]
mod engine_tests;
mod wire;

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::progress::JobContext;

/// Server endpoint and tokens.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncAuth {
    pub endpoint: String,
    pub access_token: String,
    pub refresh_token: String,
}

/// Toolbar sync state (SYNC_PROTOCOL §6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SyncStatus {
    Idle,
    Syncing,
    Error,
    NeedsFullSync,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FullSyncReason {
    SchemaChanged,
    FirstSync,
    SanityFailed,
    ServerReset,
}

/// Result of a normal sync.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SyncOutcome {
    NoChanges,
    Success,
    /// The user must choose upload or download (both sides have content).
    FullSyncRequired(FullSyncReason),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FullSyncDirection {
    Upload,
    Download,
}

impl Collection {
    /// Incremental sync (one transaction; rollback on error).
    pub fn sync_collection(&mut self, auth: &SyncAuth, job: &JobContext) -> Result<SyncOutcome> {
        crate::stub!("P13.06", auth, job)
    }

    /// One-way full sync (backup first).
    pub fn full_sync(
        &mut self,
        auth: &SyncAuth,
        direction: FullSyncDirection,
        job: &JobContext,
    ) -> Result<()> {
        crate::stub!("P13.06", auth, direction, job)
    }

    /// Media sync using the media tracking DB.
    pub fn sync_media(&mut self, auth: &SyncAuth, job: &JobContext) -> Result<()> {
        crate::stub!("P13.06", auth, job)
    }
}
