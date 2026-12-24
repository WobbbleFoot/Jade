//! Saving an edited note on top of what is stored now (NOTE-BASE): an editor sends what it last
//! read or saved along, so a save can't undo what an import, another window or a queued op wrote
//! to the note meanwhile.

use std::borrow::Cow;
use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use unicase::UniCase;

use super::{Note, fix_field_count};
use crate::collection::Collection;
use crate::error::{AppError, Result};

/// The part of a note that an editor edits, as it last read or saved it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NoteContent {
    pub fields: Vec<String>,
    pub tags: Vec<String>,
}

type TagKeys = HashSet<UniCase<String>>;

impl Collection {
    /// Puts what was edited in `note` since `base` on the stored note: a field equal to its base
    /// takes the stored value, any other one keeps the value sent; the tags are the stored ones
    /// without those removed since the base and with those added. `Conflict` if the note has
    /// another note type by now. Call inside `transact`, after the field layout was checked.
    pub(super) fn put_edits_on_stored(&self, note: &mut Note, base: &NoteContent) -> Result<()> {
        let mut stored = self
            .get_note(note.id)?
            .ok_or_else(|| AppError::not_found(format!("note {} not found", note.id)))?;
        if stored.notetype_id != note.notetype_id {
            return Err(AppError::conflict(
                "the note's type changed after this note was opened; reload the note",
            ));
        }
        let mut base = Cow::Borrowed(base);
        if stored.fields.len() != base.fields.len() || note.fields.len() != base.fields.len() {
            // The layout is the same, so this is a note stored with too many or too few fields,
            // which its last save fixed. The same fix makes all three comparable.
            let count = self.require_notetype(note.notetype_id)?.fields.len();
            fix_field_count(&mut note.fields, count);
            fix_field_count(&mut stored.fields, count);
            fix_field_count(&mut base.to_mut().fields, count);
        }
        for ((field, base), stored) in note.fields.iter_mut().zip(&base.fields).zip(stored.fields) {
            if field == base {
                *field = stored;
            }
        }
        if note.tags != base.tags {
            let (sent, before) = (self.tag_keys(&note.tags)?, self.tag_keys(&base.tags)?);
            let now = self.tag_keys(&stored.tags)?;
            let mut added = Vec::new();
            for tag in note.tags.iter().flat_map(|tags| tags.split_whitespace()) {
                if let Some(key) = self.tag_key(tag)?
                    && !before.contains(&key)
                    && !now.contains(&key)
                {
                    added.push(tag.to_owned());
                }
            }
            let mut tags = Vec::with_capacity(stored.tags.len() + added.len());
            for tag in stored.tags {
                let removed = self
                    .tag_key(&tag)?
                    .is_some_and(|key| before.contains(&key) && !sent.contains(&key));
                if !removed {
                    tags.push(tag);
                }
            }
            tags.append(&mut added);
            note.tags = tags;
        } else {
            note.tags = stored.tags;
        }
        Ok(())
    }

    /// What two spellings of a tag have in common: the name it would be stored under, without case.
    fn tag_key(&self, tag: &str) -> Result<Option<UniCase<String>>> {
        let stored = self.stored_tag_name(tag)?;
        Ok(self
            .canonical_tag_name(&stored)?
            .map(|(name, _)| UniCase::new(name)))
    }

    fn tag_keys(&self, tags: &[String]) -> Result<TagKeys> {
        let mut keys = TagKeys::new();
        for tag in tags.iter().flat_map(|tags| tags.split_whitespace()) {
            keys.extend(self.tag_key(tag)?);
        }
        Ok(keys)
    }
}
