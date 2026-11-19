//! Media change tracking for sync: `media.db` with `media(fname, sha1, mtime, dirty)` and
//! `meta(last_media_usn)` (SYNC_PROTOCOL §5).
//!
//! Owner: sync (P07.03). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::progress::JobContext;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct MediaChanges {
    pub added: u32,
    pub changed: u32,
    pub removed: u32,
}

impl Collection {
    /// Incrementally rescans the media folder (by mtime/size), marking changes dirty.
    pub fn register_media_changes(&mut self, job: &JobContext) -> Result<MediaChanges> {
        crate::stub!("P07.03", job)
    }

    /// Files awaiting upload.
    pub fn dirty_media_count(&self) -> Result<u32> {
        crate::stub!("P07.03")
    }
}
