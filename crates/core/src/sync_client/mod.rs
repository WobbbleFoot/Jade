//! Collection sync client (SYNC_PROTOCOL §4, §6). Never talks to AnkiWeb.
//!
//! Owner: sync (P13.06). Contract: master. Wire types live in `athena-sync-types`.

pub mod account;
pub mod auth_file;
pub(crate) mod client;
pub mod engine;
#[cfg(test)]
mod engine_tests;
pub mod reason;
pub mod session;
pub mod transport;
mod wire;

pub use account::{FullSyncSummary, SideCounts, SyncIdentity};
pub use auth_file::FileAuthStore;
pub use transport::{HttpTransport, SyncRequest, SyncResponse, SyncTransport};

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::progress::JobContext;

/// Server endpoint and tokens.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncAuth {
    pub endpoint: String,
    pub access_token: String,
    pub refresh_token: String,
}

/// Tokens plus the username they belong to, as kept in the OS keychain.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredSyncAuth {
    pub auth: SyncAuth,
    pub username: String,
}

impl std::fmt::Debug for StoredSyncAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoredSyncAuth")
            .field("auth", &self.auth)
            .field("username", &self.username)
            .finish()
    }
}

/// Where the shell keeps the signed-in session (the OS keychain in the app). Core never
/// touches the keychain itself.
pub trait SyncAuthStore: Send + Sync {
    fn load(&self) -> Result<Option<StoredSyncAuth>>;
    fn save(&self, stored: &StoredSyncAuth) -> Result<()>;
    fn clear(&self) -> Result<()>;
}

/// Tokens are secrets: `Debug` shows only the endpoint.
impl std::fmt::Debug for SyncAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SyncAuth")
            .field("endpoint", &self.endpoint)
            .finish_non_exhaustive()
    }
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
        let transport = HttpTransport::new(&auth.endpoint).map_err(reason::ensure_reason)?;
        self.sync_collection_with(&transport, auth, job)
            .map_err(reason::ensure_reason)
    }

    /// One-way full sync (backup first).
    pub fn full_sync(
        &mut self,
        auth: &SyncAuth,
        direction: FullSyncDirection,
        job: &JobContext,
    ) -> Result<()> {
        let transport = HttpTransport::new(&auth.endpoint).map_err(reason::ensure_reason)?;
        self.full_sync_with(&transport, auth, direction, job)
            .map_err(reason::ensure_reason)
    }

    /// Media sync using the media tracking DB.
    pub fn sync_media(&mut self, auth: &SyncAuth, job: &JobContext) -> Result<()> {
        let transport = HttpTransport::new(&auth.endpoint).map_err(reason::ensure_reason)?;
        self.sync_media_with(&transport, auth, job)
            .map_err(reason::ensure_reason)
    }
}
