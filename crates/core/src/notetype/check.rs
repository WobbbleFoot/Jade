//! Checks for an unsaved note type draft (SCHEMA-CHECK-CORE): whether saving it would change the
//! schema (full sync, ANALYSIS §23), which field/template names the note types manager refuses
//! and the template lint (NOTETYPE-LINT-CORE, `lint.rs`). Pure: no collection, no transaction,
//! nothing written.
//!
//! The schema answer comes from [`ord_changes`], the same function `update_notetype` uses, and the
//! lint runs on the copy save would check (`schema::prepared_for_save`), so the preview can't
//! drift from what save does.
//!
//! The name rules are the manager's, stricter than Anki's save (ANALYSIS §11.6): Anki silently
//! fixes bad characters and appends `+` to duplicates, and never refuses a `SPECIAL_FIELDS` name.
//! Save keeps Anki's behaviour; only the manager's rename field refuses these.

use serde::Serialize;
use unicase::UniCase;

use crate::error::{AppError, Result};
use crate::text::normalize_to_nfc;
use crate::time::TimestampSecs;

use super::Notetype;
use super::lint::{CardTypeIssues, lint_templates};
use super::schema::{Repair, prepared_for_save, with_stored_cloze_extras};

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
    let changes = ord_changes(original, draft)?;
    let field_names: Vec<&str> = draft.fields.iter().map(|f| f.name.as_str()).collect();
    let template_names: Vec<&str> = draft.templates.iter().map(|t| t.name.as_str()).collect();
    Ok(NotetypeDraftCheck {
        schema_change: changes.schema_change(),
        fields: name_problems(&field_names, Item::Field),
        templates: name_problems(&template_names, Item::Template),
        template_issues: lint_as_saved(original, draft, &changes.field_map),
    })
}

/// The template lint of the copy save would check (LINT-SAVE-NORMALIZE): field names normalised
/// and references to renamed/removed fields renamed/pruned, as save does before its check. Save's
/// repair (adding the first field to a side left without one) is not applied, so the lint still
/// reports that gap in the user's text. Index-aligned with `draft.templates`: a cloze type's card
/// types past the first get no issues (save keeps them as stored, unchecked).
///
/// - Fast path, most keystrokes (template text): no field renamed or removed and every name is
///   one save keeps, so the draft is the copy save checks.
/// - An original without ords was never saved (`get_notetype` fills them): there is no save
///   rewrite to model, so the draft is linted as typed.
/// - A field name save would refuse (empty, only stripped characters: being retyped) keeps its
///   saved name, or is left out if the field is new, so it doesn't hide the other renames.
/// - Anything else save can't normalise (no fields, no templates) is linted as typed; save
///   reports it.
fn lint_as_saved(
    original: &Notetype,
    draft: &Notetype,
    field_map: &[Option<usize>],
) -> Vec<CardTypeIssues> {
    if !has_ords(original) || names_kept(original, draft, field_map) {
        return lint_templates(draft);
    }
    let (lintable, field_map) = with_lintable_names(original, draft, field_map);
    // As the user op saves it.
    let lintable = with_stored_cloze_extras(original, lintable);
    match prepared_for_save(original, lintable, &field_map, TimestampSecs(0), Repair::No) {
        Ok(prepared) => {
            let mut issues = lint_templates(&prepared);
            issues.resize_with(draft.templates.len(), CardTypeIssues::default);
            issues
        }
        Err(_) => lint_templates(draft),
    }
}

/// Every field and template has an `ord`, as a note type read back from storage does.
fn has_ords(notetype: &Notetype) -> bool {
    notetype.fields.iter().all(|f| f.ord.is_some())
        && notetype.templates.iter().all(|t| t.ord.is_some())
}

/// Save would store `draft`'s field names unchanged and rewrite no template: every original field
/// is kept under its saved name, and new names are already normalised and unique.
fn names_kept(original: &Notetype, draft: &Notetype, field_map: &[Option<usize>]) -> bool {
    let all_kept = (0..original.fields.len()).all(|i| field_map.contains(&Some(i)));
    let same_names = draft.fields.iter().zip(field_map).all(|(f, o)| match o {
        Some(i) => original
            .fields
            .get(*i)
            .is_some_and(|saved| saved.name == f.name),
        None => crate::storage::fixed_field_name(&f.name) == f.name,
    });
    let mut seen = std::collections::HashSet::new();
    all_kept
        && same_names
        && draft
            .fields
            .iter()
            .all(|f| seen.insert(UniCase::new(f.name.as_str())))
}

/// `draft` with the names save would refuse replaced, and its field map to match: a field whose
/// name normalises to nothing keeps its saved name (a new one is left out), and an empty note type
/// or template name gets a stand-in (the lint doesn't read them).
fn with_lintable_names(
    original: &Notetype,
    draft: &Notetype,
    field_map: &[Option<usize>],
) -> (Notetype, Vec<Option<usize>>) {
    let mut lintable = draft.clone();
    let fields = std::mem::take(&mut lintable.fields);
    let mut map = Vec::with_capacity(field_map.len());
    for (mut field, &from) in fields.into_iter().zip(field_map) {
        if crate::storage::fixed_field_name(&field.name).is_empty() {
            match from.and_then(|i| original.fields.get(i)) {
                Some(saved) => field.name.clone_from(&saved.name),
                None => continue,
            }
        }
        lintable.fields.push(field);
        map.push(from);
    }
    if lintable.name.replace('"', "").is_empty() {
        lintable.name = "-".into();
    }
    for template in &mut lintable.templates {
        if template.name.replace('"', "").is_empty() {
            template.name = "-".into();
        }
    }
    (lintable, map)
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
