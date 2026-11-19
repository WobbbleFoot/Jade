//! Automatic backups as `.colpkg` with Anki's thinning policy (ADR-0008, ANALYSIS §21).
//!
//! Owner: interop-parity (P08.05). Contract: master.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::time::TimestampSecs;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    pub created: TimestampSecs,
    pub size_bytes: u64,
}

impl Collection {
    /// Creates a backup in `backup_folder` if forced or ≥ the minimum interval has passed since
    /// the last one and the collection changed; then thins old backups. Returns the new file.
    pub fn maybe_backup(&mut self, backup_folder: &Path, force: bool) -> Result<Option<PathBuf>> {
        crate::stub!("P08.05", backup_folder, force)
    }
}

/// Backups in a folder, newest first.
pub fn list_backups(backup_folder: &Path) -> Result<Vec<BackupInfo>> {
    crate::stub!("P08.05", backup_folder)
}
