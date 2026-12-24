//! Tag registry: unicase, hierarchical with `::` (ANALYSIS §2).
//!
//! Owner: core-storage (P01.08). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::Usn;
use crate::limits::{check_name_length, cut_name, flatten_levels};
use crate::ops::{Op, OpChanges, OpOutput};

mod registry;

pub(crate) use registry::TAG_LEVEL_SEPARATOR;
pub(crate) use registry::tag_matches_prefix;
use registry::{PrefixRenames, normalize_tag_name, reparented_name, unicase_eq};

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
    /// All registered tags. A name past the length limit is shortened (NAME-CAP); the commands
    /// that take a tag know the real one by it.
    pub fn all_tags(&self) -> Result<Vec<Tag>> {
        let mut tags = self.storage.all_tags()?;
        for tag in &mut tags {
            if let Some(cut) = cut_name(&tag.name) {
                tag.name = cut;
            }
        }
        Ok(tags)
    }

    /// The tag hierarchy.
    pub fn tag_tree(&self) -> Result<Vec<TagTreeNode>> {
        Ok(registry::tags_to_tree(self.storage.all_tags()?))
    }

    /// Registers tags (case of existing tags wins); returns the canonical spellings.
    /// Called when notes are saved. Call inside `transact`.
    pub fn register_tags(&mut self, tags: &[String]) -> Result<Vec<String>> {
        Ok(self.canonify_tags(tags)?.0)
    }

    /// Renames a tag and its children in the registry and in notes. Returns notes changed.
    pub fn rename_tag(&mut self, old: &str, new: &str) -> Result<OpOutput<u32>> {
        let new = normalize_tag_name(&self.stored_tag_name(new)?)
            .ok_or_else(|| AppError::invalid_input("the new tag name is empty"))?;
        let renames = match normalize_tag_name(&self.stored_tag_name(old)?) {
            Some(old) => {
                self.check_tag_marks(&new, &old)?;
                let flat = flatten_levels(&new, TAG_LEVEL_SEPARATOR);
                check_name_length(flat.as_deref().unwrap_or(&new), Some(&old))?;
                PrefixRenames::new(vec![(old, new)])
            }
            None => PrefixRenames::new(Vec::new()),
        };
        self.transact_reporting(Op::RenameTag, |col| {
            let (notes, registry) = col.rename_tag_prefixes(&renames)?;
            Ok((notes, tag_changes(notes, registry)))
        })
    }

    /// Moves tags under `new_parent` (`None` = top level).
    pub fn reparent_tags(
        &mut self,
        tags: &[String],
        new_parent: Option<String>,
    ) -> Result<OpOutput<u32>> {
        let new_parent = new_parent.map(|p| self.stored_tag_name(&p)).transpose()?;
        let new_parent = new_parent.as_deref().and_then(normalize_tag_name);
        let tags = self.stored_tag_names(tags)?;
        let rules = tags
            .iter()
            .filter_map(|tag| normalize_tag_name(tag))
            .filter_map(|old| {
                let new = reparented_name(&old, new_parent.as_deref())?;
                // Reparenting never changes case: same name ignoring case = nothing to do.
                (!unicase_eq(&old, &new)).then_some((old, new))
            })
            .collect();
        let renames = PrefixRenames::new(rules);
        self.transact_reporting(Op::ReparentTags, |col| {
            let (notes, registry) = col.rename_tag_prefixes(&renames)?;
            Ok((notes, tag_changes(notes, registry)))
        })
    }

    /// Removes tags (and children) from the registry and all notes.
    pub fn remove_tags(&mut self, tags: &[String]) -> Result<OpOutput<u32>> {
        let tags = self.stored_tag_names(tags)?;
        self.transact_reporting(Op::RemoveTags, |col| {
            let (notes, registry) = col.remove_tags_inner(&tags)?;
            Ok((notes, tag_changes(notes, registry)))
        })
    }

    /// Drops registry entries no note uses.
    pub fn clear_unused_tags(&mut self) -> Result<OpOutput<u32>> {
        self.transact_reporting(Op::ClearUnusedTags, |col| {
            let removed = col.clear_unused_tags_inner()?;
            Ok((removed, tag_changes(0, removed > 0)))
        })
    }

    /// Collapses/expands a tag in the sidebar.
    pub fn set_tag_collapsed(&mut self, tag: &str, collapsed: bool) -> Result<OpOutput<()>> {
        let tag = self.stored_tag_name(tag)?;
        self.transact_reporting(Op::SetTagCollapsed, |col| {
            let changed = col.set_tag_collapsed_inner(&tag, collapsed)?;
            Ok(((), tag_changes(0, changed)))
        })
    }

    fn stored_tag_names(&self, tags: &[String]) -> Result<Vec<String>> {
        tags.iter().map(|tag| self.stored_tag_name(tag)).collect()
    }
}

/// Changes of a tag op: the registry, plus note rows when notes were rewritten (tags show in
/// the browser and in rendered `{{Tags}}`). Tags never affect what is due.
fn tag_changes(notes_changed: u32, registry_changed: bool) -> OpChanges {
    let notes = notes_changed > 0;
    OpChanges {
        tags: registry_changed || notes,
        notes,
        browser_table: notes,
        note_text: notes,
        ..OpChanges::none()
    }
}

#[cfg(test)]
mod tests;
