//! The media folder (ANALYSIS §15).
//!
//! Owner: core-storage (P07.01, P07.02). Contract: master.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ops::OpOutput;
use crate::progress::JobContext;

/// Files whose names start with this are deck assets (never reported unused).
pub const DECK_ASSET_PREFIX: char = '_';

/// Check Media results (P07.02).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct MediaCheckOutput {
    /// Referenced but absent.
    pub missing: Vec<String>,
    /// Present but unreferenced (excluding `_` files).
    pub unused: Vec<String>,
    /// Files renamed to valid names (old → new); references were rewritten.
    pub renamed: Vec<(String, String)>,
    /// Notes with missing media.
    pub missing_media_notes: Vec<crate::ids::NoteId>,
    /// Files in the trash folder.
    pub trash_count: u32,
}

impl Collection {
    /// Adds a file under a sanitised name; same content reuses the name, different content gets
    /// `stem-<sha1>.ext`. Returns the final name (ANALYSIS §15).
    pub fn add_media_file(&mut self, desired_name: &str, data: &[u8]) -> Result<String> {
        crate::stub!("P07.01", desired_name, data)
    }

    /// Moves files to the media trash.
    pub fn trash_media_files(&mut self, names: &[String]) -> Result<()> {
        crate::stub!("P07.01", names)
    }

    /// Absolute path of a media file; rejects traversal and invalid names.
    pub fn media_file_path(&self, name: &str) -> Result<PathBuf> {
        crate::stub!("P07.01", name)
    }

    /// Scans notes and templates for missing/unused/badly named files.
    pub fn check_media(&mut self, job: &JobContext) -> Result<MediaCheckOutput> {
        crate::stub!("P07.02", job)
    }

    /// Trashes all unused files reported by the last check.
    pub fn trash_unused_media(&mut self, names: &[String]) -> Result<OpOutput<u32>> {
        crate::stub!("P07.02", names)
    }

    /// Restores every file from the media trash.
    pub fn restore_media_trash(&mut self) -> Result<u32> {
        crate::stub!("P07.02")
    }

    /// Permanently deletes the media trash.
    pub fn empty_media_trash(&mut self) -> Result<u32> {
        crate::stub!("P07.02")
    }

    /// Tags notes with missing media `missing-media`.
    pub fn tag_missing_media(&mut self, output: &MediaCheckOutput) -> Result<OpOutput<u32>> {
        crate::stub!("P07.02", output)
    }
}
