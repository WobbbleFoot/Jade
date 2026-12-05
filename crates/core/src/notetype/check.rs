//! Checks for an unsaved note type draft (SCHEMA-CHECK-CORE): whether saving it would change the
//! schema (full sync, ANALYSIS §23), which field/template names the note types manager refuses
//! and the template lint (NOTETYPE-LINT-CORE, `lint.rs`). Pure: no collection, no transaction,
//! nothing written.
//!
//! The schema answer comes from [`ord_changes`], the same function `update_notetype` uses, so the
//! preview can't drift from what save does.
//!
//! The name rules are the manager's, stricter than Anki's save (ANALYSIS §11.6): Anki silently
//! fixes bad characters and appends `+` to duplicates, and never refuses a `SPECIAL_FIELDS` name.
//! Save keeps Anki's behaviour; only the manager's rename field refuses these.

use serde::Serialize;
use unicase::UniCase;

use crate::error::{AppError, Result};
use crate::text::normalize_to_nfc;

use super::Notetype;
use super::lint::{CardTypeIssues, lint_templates};

/// Why the note types manager refuses a field or template name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NameProblem {
    /// Nothing but whitespace.
    Empty,
    /// Fields only: a character save would strip (`:` `{` `}` `"`, or a leading `#` `/` `^`).
    Characters,
    /// Fields only: a template keyword (`SPECIAL_FIELDS`, case-sensitive). A Jade rule.
    Reserved,
    /// Same name (trimmed, NFC, case-insensitive) as another item of the same list.
    Duplicate,
}

/// What [`check_notetype_draft`] found. `fields[i]` / `templates[i]` describe the draft's item
/// `i` (`None` = the name is fine).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NotetypeDraftCheck {
    /// Saving would add, remove or reorder fields or (normal note types) templates, or change
    /// only the sort field, which forces a full sync.
    pub schema_change: bool,
    pub fields: Vec<Option<NameProblem>>,
    pub templates: Vec<Option<NameProblem>>,
    /// The template lint, index-aligned with `draft.templates` (advisory; save runs Anki's
    /// checks, ANALYSIS §11.7).
    pub template_issues: Vec<CardTypeIssues>,
}

/// Checks `draft` (an edited copy of the saved `original`) without saving it.
///
/// Errors like save does: `InvalidInput` for a changed kind or a bad/duplicate `ord`. As on
/// save, `draft.config.sort_field_idx` is a position in `draft.fields`.
pub fn check_notetype_draft(original: &Notetype, draft: &Notetype) -> Result<NotetypeDraftCheck> {
    let schema_change = ord_changes(original, draft)?.schema_change();
    let field_names: Vec<&str> = draft.fields.iter().map(|f| f.name.as_str()).collect();
    let template_names: Vec<&str> = draft.templates.iter().map(|t| t.name.as_str()).collect();
    Ok(NotetypeDraftCheck {
        schema_change,
        fields: name_problems(&field_names, Item::Field),
        templates: name_problems(&template_names, Item::Template),
        template_issues: lint_templates(draft),
    })
}

/// Which list a name belongs to: fields get every rule, templates only empty and duplicate.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Item {
    Field,
    Template,
}

/// One problem per name, checked in order: empty, characters, reserved, duplicate.
fn name_problems(names: &[&str], item: Item) -> Vec<Option<NameProblem>> {
    let keys: Vec<String> = names
        .iter()
        .map(|n| normalize_to_nfc(n).trim().to_owned())
        .collect();
    keys.iter()
        .enumerate()
        .map(|(i, key)| {
            if key.is_empty() {
                return Some(NameProblem::Empty);
            }
            if item == Item::Field {
                if crate::storage::fixed_field_name(key) != *key {
                    return Some(NameProblem::Characters);
                }
                if super::validate::SPECIAL_FIELDS.contains(&key.as_str()) {
                    return Some(NameProblem::Reserved);
                }
            }
            let folded = UniCase::new(key.as_str());
            let duplicate = keys
                .iter()
                .enumerate()
                .any(|(j, other)| j != i && UniCase::new(other.as_str()) == folded);
            duplicate.then_some(NameProblem::Duplicate)
        })
        .collect()
}

/// How saving `draft` over `original` moves fields and templates: for each draft item, the
/// original index it came from (`None` = new).
pub(super) struct OrdChanges {
    pub field_map: Vec<Option<usize>>,
    pub template_map: Vec<Option<usize>>,
    /// Fields added, removed or moved.
    pub fields_changed: bool,
    /// Templates added, removed or moved (normal note types only: cloze ords are cloze numbers).
    pub templates_changed: bool,
    /// Fields unchanged, but the sort field is a different one after save clamps it (Anki
    /// `schemachange.rs:76-79`). `false` when fields changed: that is a schema change anyway.
    pub sort_field_changed: bool,
}

impl OrdChanges {
    /// Save bumps `col.scm` (ANALYSIS §11.3, §23).
    pub fn schema_change(&self) -> bool {
        self.fields_changed || self.templates_changed || self.sort_field_changed
    }
}

/// Validates the draft's `ord`s against `original` and maps them, exactly as save does. A cloze
/// draft's templates past the first are ignored. `InvalidInput` for a changed kind or a bad or
/// repeated `ord`.
pub(super) fn ord_changes(original: &Notetype, draft: &Notetype) -> Result<OrdChanges> {
    if draft.config.kind != original.config.kind {
        return Err(AppError::invalid_input(
            "a note type's kind (normal/cloze) can't be changed",
        ));
    }
    let field_ords: Vec<_> = draft.fields.iter().map(|f| f.ord).collect();
    let field_map = checked_ords(&field_ords, original.fields.len(), "field")?;
    let mut template_ords: Vec<_> = draft.templates.iter().map(|t| t.ord).collect();
    if draft.is_cloze() {
        template_ords.truncate(1);
    }
    let template_map = checked_ords(&template_ords, original.templates.len(), "template")?;
    let fields_changed = ords_changed(&field_map, original.fields.len());
    let templates_changed =
        !original.is_cloze() && ords_changed(&template_map, original.templates.len());
    let sort_field_changed =
        !fields_changed && saved_sort_idx(draft) != original.config.sort_field_idx;
    Ok(OrdChanges {
        field_map,
        template_map,
        fields_changed,
        templates_changed,
        sort_field_changed,
    })
}

/// The sort field `update_notetype` saves for `draft`: `config.sort_field_idx` is the field's
/// position in the draft (what the manager sends, SORTFIELD-REORDER-IDX), not its original `ord`.
/// Out of range → the last field, as Anki's clamp (rslib/src/notetype/mod.rs:362-365,
/// SORTFIELD-CLAMP-PARITY).
pub(super) fn saved_sort_idx(draft: &Notetype) -> u32 {
    let last = u32::try_from(draft.fields.len().saturating_sub(1)).unwrap_or(u32::MAX);
    draft.config.sort_field_idx.min(last)
}

/// Incoming `ord`s validated against the stored note type: each `Some(o)` is `< old_len` and
/// used once.
pub(super) fn checked_ords(
    ords: &[Option<u32>],
    old_len: usize,
    what: &str,
) -> Result<Vec<Option<usize>>> {
    let mut seen = vec![false; old_len];
    ords.iter()
        .map(|ord| match ord {
            None => Ok(None),
            Some(o) => {
                let idx = usize::try_from(*o).unwrap_or(usize::MAX);
                match seen.get_mut(idx) {
                    Some(slot) if !*slot => {
                        *slot = true;
                        Ok(Some(idx))
                    }
                    _ => Err(AppError::invalid_input(format!("bad {what} ord {o}"))),
                }
            }
        })
        .collect()
}

/// True unless `ords` is exactly `0..old_len` (nothing added, removed or moved).
fn ords_changed(ords: &[Option<usize>], old_len: usize) -> bool {
    ords.len() != old_len || ords.iter().enumerate().any(|(i, o)| *o != Some(i))
}
