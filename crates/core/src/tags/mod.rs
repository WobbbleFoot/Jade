//! Tag registry: unicase, hierarchical with `::` (ANALYSIS §2).
//!
//! Owner: core-storage (P01.08). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::Usn;
use crate::ops::OpOutput;

/// Toggled by "Mark note".
pub const MARKED_TAG: &str = "marked";
/// Added to leeches (ANALYSIS §6.4).
pub const LEECH_TAG: &str = "leech";
/// Added by Check Media to notes with missing files (P07.02).
pub const MISSING_MEDIA_TAG: &str = "missing-media";

/// A registry row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub name: String,
    pub usn: Usn,
    pub collapsed: bool,
}

/// The tag hierarchy for the browser sidebar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TagTreeNode {
    /// Last component.
    pub name: String,
    /// Full name (`a::b`).
    pub full_name: String,
    pub collapsed: bool,
    pub children: Vec<TagTreeNode>,
}

impl Collection {
    /// All registered tags.
    pub fn all_tags(&self) -> Result<Vec<Tag>> {
        crate::stub!("P01.08")
    }

    /// The tag hierarchy.
    pub fn tag_tree(&self) -> Result<Vec<TagTreeNode>> {
        crate::stub!("P01.08")
    }

    /// Registers tags (case of existing tags wins); returns the canonical spellings.
    /// Called when notes are saved. Call inside `transact`.
    pub fn register_tags(&mut self, tags: &[String]) -> Result<Vec<String>> {
        crate::stub!("P01.08", tags)
    }

    /// Renames a tag and its children in the registry and in notes. Returns notes changed.
    pub fn rename_tag(&mut self, old: &str, new: &str) -> Result<OpOutput<u32>> {
        crate::stub!("P01.08", old, new)
    }

    /// Moves tags under `new_parent` (`None` = top level).
    pub fn reparent_tags(
        &mut self,
        tags: &[String],
        new_parent: Option<String>,
    ) -> Result<OpOutput<u32>> {
        crate::stub!("P01.08", tags, new_parent)
    }

    /// Removes tags (and children) from the registry and all notes.
    pub fn remove_tags(&mut self, tags: &[String]) -> Result<OpOutput<u32>> {
        crate::stub!("P01.08", tags)
    }

    /// Drops registry entries no note uses.
    pub fn clear_unused_tags(&mut self) -> Result<OpOutput<u32>> {
        crate::stub!("P01.08")
    }

    /// Collapses/expands a tag in the sidebar.
    pub fn set_tag_collapsed(&mut self, tag: &str, collapsed: bool) -> Result<OpOutput<()>> {
        crate::stub!("P01.08", tag, collapsed)
    }
}
