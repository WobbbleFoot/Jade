//! Merging two versions of a note type (MERGE-NOTETYPES), ported from Anki 26.09.4
//! `rslib/src/notetype/merge.rs:9-107` and `apkg/import/notes.rs:609-616` (`copy_ords`).
//! Fields and templates are matched by config id, else by name; nothing is ever removed.

use super::{CardTemplate, NoteField, Notetype};

impl Notetype {
    /// Inserts the fields and templates of `other` that `self` lacks, and moves matching ones
    /// to `other`'s positions where those exist (Anki `merge`, merge.rs:12-17).
    pub(crate) fn merge(&mut self, other: &Self) {
        self.merge_fields(other);
        if !self.is_cloze() {
            self.merge_templates(other);
        }
    }

    /// Anki `merge_fields` (merge.rs:26-50), with its clamps: a match past our end stays where it
    /// is, and a missing field past our end is appended.
    fn merge_fields(&mut self, other: &Self) {
        for (index, field) in other.fields.iter().enumerate() {
            match self.fields.iter().position(|f| f.is_match(field)) {
                Some(i) if i == index => (),
                Some(i) => {
                    if index < self.fields.len() {
                        self.fields.swap(i, index);
                    }
                }
                None => {
                    let mut missing = field.clone();
                    missing.ord = None;
                    self.fields.insert(index.min(self.fields.len()), missing);
                }
            }
        }
    }

    /// Anki `merge_templates` (merge.rs:58-79).
    fn merge_templates(&mut self, other: &Self) {
        for (index, template) in other.templates.iter().enumerate() {
            match self.templates.iter().position(|t| t.is_match(template)) {
                Some(i) if i == index => (),
                Some(i) => {
                    if index < self.templates.len() {
                        self.templates.swap(i, index);
                    }
                }
                None => {
                    let mut missing = template.clone();
                    missing.ord = None;
                    self.templates
                        .insert(index.min(self.templates.len()), missing);
                }
            }
        }
    }

    /// Takes `other`'s field and template ords, position by position (Anki `copy_ords`,
    /// apkg/import/notes.rs:609-616).
    pub(crate) fn copy_ords(&mut self, other: &Self) {
        for (field, theirs) in self.fields.iter_mut().zip(&other.fields) {
            field.ord = theirs.ord;
        }
        for (template, theirs) in self.templates.iter_mut().zip(&other.templates) {
            template.ord = theirs.ord;
        }
    }
}

/// Anki `is_match` (merge.rs:88-107): both ids set → the ids decide; otherwise the names.
fn ids_or_names_match(id: Option<i64>, other_id: Option<i64>, name: &str, other: &str) -> bool {
    match (id, other_id) {
        (Some(id), Some(other_id)) => id == other_id,
        _ => name == other,
    }
}

impl NoteField {
    pub(crate) fn is_match(&self, other: &Self) -> bool {
        ids_or_names_match(self.config.id, other.config.id, &self.name, &other.name)
    }
}

impl CardTemplate {
    pub(crate) fn is_match(&self, other: &Self) -> bool {
        ids_or_names_match(self.config.id, other.config.id, &self.name, &other.name)
    }
}
