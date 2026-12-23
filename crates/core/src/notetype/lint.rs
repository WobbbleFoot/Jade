//! Template lint for the note types manager (NOTETYPE-LINT-CORE): the issues shown as an inline
//! banner while a card type's front or back is edited. Pure, part of [`super::check_notetype_draft`]
//! so it costs no extra IPC round trip per keystroke.
//!
//! Advisory only. Save still runs Anki's `check_templates` (ANALYSIS §11.7, `validate.rs`) and
//! refuses the first problem. The lint lists every problem save would refuse, using the same
//! helpers, plus one Jade hint (an unclosed `{{`, which Anki renders as text), and it flags both
//! card types of a duplicate front where save refuses only the later one.

use serde::Serialize;

use crate::limits::MAX_NESTING;
use crate::template::{ParsedTemplate, SectionSigil, TemplateError, has_unclosed_handle};

use super::Notetype;
use super::validate::{front_has_field, same_front, unknown_names};

/// The issues of one card type (`CardTypeIssues[i]` is the draft's card type `i`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CardTypeIssues {
    pub front: Vec<TemplateIssue>,
    pub back: Vec<TemplateIssue>,
}

/// One problem on a front or back. Order per side: a parse issue or the unknown fields, the
/// unclosed `{{` hint, then (front) no field, (template 0 of a cloze note type, either side) no
/// cloze, then (front) duplicate.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TemplateIssue {
    /// A replacement or conditional names something that is neither a field of the draft nor a
    /// special field (case-sensitive; `{{}}` is allowed). Save refuses it (`noSuchField`).
    UnknownField { name: String },
    /// `{{#name}}` / `{{^name}}` (per `sigil`: `"#"` or `"^"`) is never closed; the innermost
    /// unclosed section is reported. The side doesn't parse (`templateParse`).
    UnclosedSection { name: String, sigil: SectionSigil },
    /// `{{/name}}` closes nothing (`expected` = `None`) or not the innermost open section
    /// (`expected` = its name). The side doesn't parse (`templateParse`).
    UnexpectedClose {
        name: String,
        expected: Option<String>,
    },
    /// Sections are nested more than `limit` deep. The side doesn't parse (`templateParse`).
    SectionsTooDeep { limit: u32 },
    /// A `{{` that is never closed (renders as text). A Jade hint: save allows it.
    UnclosedTag,
    /// The front names no field (special fields and `{{}}` count). Save: `noFrontField`.
    NoFrontField,
    /// The first card type of a cloze note type has no `{{cloze:…}}` on this side. Save:
    /// `missingCloze`.
    NoCloze,
    /// Same raw front text as card type `other` (0-based: the most recent earlier twin, else the
    /// first later one). Save refuses the later twin (`duplicate`).
    DuplicateFront { other: u32 },
}

/// Issues for every card type of `notetype`, index-aligned with `notetype.templates`. A cloze
/// note type's card types past the first get none: save keeps them as stored, unchecked
/// ([`super::validate::checked`]).
pub(super) fn lint_templates(notetype: &Notetype) -> Vec<CardTypeIssues> {
    let checked = super::validate::checked(notetype);
    notetype
        .templates
        .iter()
        .enumerate()
        .map(|(index, template)| {
            if index >= checked {
                return CardTypeIssues::default();
            }
            let (front_tree, mut front) = lint_side(notetype, &template.config.q_format);
            let (back_tree, mut back) = lint_side(notetype, &template.config.a_format);
            if front_tree.as_ref().is_some_and(|q| !front_has_field(q)) {
                front.push(TemplateIssue::NoFrontField);
            }
            if notetype.is_cloze() {
                // Only template 0 gets here (`checked`). A side that doesn't parse already has
                // its parse issue.
                for (tree, issues) in [(&front_tree, &mut front), (&back_tree, &mut back)] {
                    if tree
                        .as_ref()
                        .is_some_and(|t| !t.contains_cloze_replacement())
                    {
                        issues.push(TemplateIssue::NoCloze);
                    }
                }
            }
            // Save names the most recent earlier twin; the first twin has only later ones. A
            // cloze note type's unchecked card types aren't twins.
            let twin = same_front(notetype, index)
                .take_while(|i| *i < index)
                .last()
                .or_else(|| same_front(notetype, index).find(|i| *i > index && *i < checked));
            if let Some(other) = twin {
                front.push(TemplateIssue::DuplicateFront {
                    other: u32::try_from(other).unwrap_or(u32::MAX),
                });
            }
            CardTypeIssues { front, back }
        })
        .collect()
}

/// One side: its tree when it parses, and its parse issue or unknown fields, then the unclosed
/// `{{` hint.
fn lint_side(notetype: &Notetype, text: &str) -> (Option<ParsedTemplate>, Vec<TemplateIssue>) {
    let mut issues = Vec::new();
    let tree = match ParsedTemplate::from_text(text) {
        Ok(tree) => {
            issues.extend(
                unknown_names(notetype, &tree).map(|name| TemplateIssue::UnknownField {
                    name: name.to_owned(),
                }),
            );
            Some(tree)
        }
        Err(err) => {
            issues.push(parse_issue(err));
            None
        }
    };
    if has_unclosed_handle(text, tree.as_ref()) {
        issues.push(TemplateIssue::UnclosedTag);
    }
    (tree, issues)
}

fn parse_issue(err: TemplateError) -> TemplateIssue {
    match err {
        TemplateError::ConditionalNotClosed { open, sigil } => {
            TemplateIssue::UnclosedSection { name: open, sigil }
        }
        TemplateError::ConditionalNotOpen {
            closed,
            currently_open,
        } => TemplateIssue::UnexpectedClose {
            name: closed,
            expected: currently_open,
        },
        TemplateError::SectionsTooDeep => TemplateIssue::SectionsTooDeep {
            limit: u32::try_from(MAX_NESTING).unwrap_or(u32::MAX),
        },
        // The parser never returns these (render-time errors); map them to the nearest issue.
        TemplateError::EmptyKey | TemplateError::OutputTooLarge => TemplateIssue::UnknownField {
            name: String::new(),
        },
        TemplateError::NoSuchField { field, .. } => TemplateIssue::UnknownField { name: field },
    }
}
