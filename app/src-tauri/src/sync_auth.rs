//! Where the shell keeps the sync session (`SyncAuthStore`, WIRE-CMD-SYNC).
//!
//! Interim store: an owner-only (`0600` on Unix) file in the open profile's folder, because no
//! OS-keychain crate is in the dependency tree yet (a `keyring` request is in the step report).
//! Swapping the keychain in later only changes [`ShellAuthStore`]; commands and core never see
//! the difference. Tokens are never logged, never put in an error message and never sent over
//! IPC: `sync_whoami` returns only the server and user name.

use athena_core::AppError;
use athena_core::sync_client::{FileAuthStore, StoredSyncAuth, SyncAuthStore};

use crate::profile::AppState;

/// The shell's [`SyncAuthStore`], scoped to the open profile.
#[derive(Debug, Clone)]
pub struct ShellAuthStore(FileAuthStore);

impl ShellAuthStore {
    /// The store of the currently open profile.
    pub fn for_open_profile(state: &AppState) -> Result<Self, AppError> {
        Ok(Self(FileAuthStore::new(&state.current_dir()?)))
    }
}

impl SyncAuthStore for ShellAuthStore {
    fn load(&self) -> Result<Option<StoredSyncAuth>, AppError> {
        self.0.load()
    }
    fn save(&self, stored: &StoredSyncAuth) -> Result<(), AppError> {
        self.0.save(stored)
    }
    fn clear(&self) -> Result<(), AppError> {
        self.0.clear()
    }
}
