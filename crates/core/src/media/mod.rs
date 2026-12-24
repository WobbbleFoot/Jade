//! The media folder (ANALYSIS §15).
//!
//! Owner: core-storage (P07.01, P07.02). Contract: master.

mod check;
mod files;
#[cfg(test)]
pub(crate) use files::fake_device_probe;
#[cfg(all(test, windows))]
pub(crate) use files::names_a_device;
pub(crate) use files::{
    add_hash_suffix_to_file_stem, file_sha1, normalize_filename, nth_hashed_name, sha1_digest_hex,
    sha1_hex, validate_filename, windows_device_safe_name,
};

use std::path::{Path, PathBuf};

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
        let folder = self.media_folder()?;
        files::add_data_to_folder_uniquely(&folder, desired_name, data)
    }

    /// [`Self::add_media_file`] for a file the user picked, pasted, dropped or recorded: its name is
    /// also cleaned as Anki cleans it, so the tag written for it (`[sound:name]`) reads back as
    /// this name. Files from a package keep the lenient rule (ANALYSIS §15).
    pub fn add_user_media_file(&mut self, desired_name: &str, data: &[u8]) -> Result<String> {
        self.add_media_file(&files::readable_in_a_tag(desired_name), data)
    }

    /// Moves files to the media trash.
    pub fn trash_media_files(&mut self, names: &[String]) -> Result<()> {
        let folder = self.media_folder()?;
        files::trash_files(&folder, names)
    }

    /// Absolute path of a media file; rejects traversal, invalid names and a name this OS reads
    /// as a device (`con .png` on Windows 10), so no caller opens a device.
    pub fn media_file_path(&self, name: &str) -> Result<PathBuf> {
        files::validate_filename(name)?;
        let path = self.media_folder()?.join(name);
        if files::names_a_device(&path) {
            return Err(crate::error::AppError::invalid_input(format!(
                "media filename names a device on this system: {name:?}"
            )));
        }
        Ok(path)
    }

    /// Scans notes and templates for missing/unused/badly named files. When the check rewrites
    /// notes (or removes a file that was there before it) the changes are those of its
    /// `SkipUndo` transaction, which clears undo; otherwise they are empty and the op is
    /// `CheckMedia` (MEDIA-CHECK-OPCHANGES).
    pub fn check_media(&mut self, job: &JobContext) -> Result<OpOutput<MediaCheckOutput>> {
        self.check_media_inner(job, &mut |_| Ok(()))
    }

    /// Trashes all unused files reported by the last check.
    pub fn trash_unused_media(&mut self, names: &[String]) -> Result<OpOutput<u32>> {
        self.transact(crate::ops::Op::CheckMedia, |col| {
            col.trash_unused_media_inner(names)
        })
    }

    /// Restores every file from the media trash.
    pub fn restore_media_trash(&mut self) -> Result<u32> {
        self.restore_media_trash_inner()
    }

    /// Permanently deletes the media trash.
    pub fn empty_media_trash(&mut self) -> Result<u32> {
        self.empty_media_trash_inner()
    }

    /// Tags notes with missing media `missing-media`.
    pub fn tag_missing_media(&mut self, output: &MediaCheckOutput) -> Result<OpOutput<u32>> {
        self.transact(crate::ops::Op::AddTags, |col| {
            col.tag_missing_media_inner(&output.missing_media_notes)
        })
    }

    /// The media folder; in-memory collections without explicit paths have none.
    pub(crate) fn media_folder(&self) -> Result<PathBuf> {
        let folder = &self.paths().media_folder;
        if folder == Path::new(":memory:").with_extension("media").as_path() {
            return Err(crate::error::AppError::invalid_input(
                "an in-memory collection has no media folder",
            ));
        }
        Ok(folder.clone())
    }

    /// Hex SHA-1 of a media file's content, or `None` if it doesn't exist.
    #[allow(dead_code, reason = "used by media sync change tracking (P07.03)")]
    pub(crate) fn media_file_sha1(&self, name: &str) -> Result<Option<String>> {
        files::file_sha1(&self.media_file_path(name)?)
    }
}

#[cfg(test)]
mod check_tests;
#[cfg(test)]
mod tests;
