//! Template checks on save (ANALYSIS §11.7 RULE): a port of Anki's `check_templates`
//! (rslib/src/notetype/mod.rs:368-453, 479-527, 691-705).
//!
//! Run by the user ops that save a note type (`add_notetype`, `update_notetype`,
//! `clone_notetype`) on the normalised copy (names fixed, renamed/removed fields rewritten in
//! the templates) and, as Anki's `prepare_for_update`, before the note type name is made unique,
//! an id is taken or anything is written; all inside the op's transaction, so a refused save
//! writes nothing. The `*_inner` paths (import, sync, check database, stock types) skip them, as
//! in Anki: a note type that is already invalid still opens, generates and renders cards, but
//! any save is refused until the same save fixes it.
//!
//! The error is `AppErrorKind::TemplateError` with these `details` (a stable shape: the UI
//! translates from it, the English message is for developers):
//! - `code`: always `"cardType"`;
//! - `reason`: `"duplicate"` | `"noFrontField"` | `"noSuchField"` | `"templateParse"` |
//!   `"missingCloze"` (see [`Problem`]);
//! - `template`: the refused card type's 0-based position;
//! - `notetype`: the note type name as given (normalised, before any `+` is appended);
//! - `duplicateOf` (`duplicate` only): 0-based position of the most recent earlier card type
//!   with the same front;
//! - `field` (`noSuchField` only): the unknown name as written in the template;
//! - `parse` (`templateParse` only): the parse error's own details (`TemplateError::details`,
//!   e.g. `{ code: "conditionalNotClosed", missing, sigil }`, `sigil` = `"#"` | `"^"`).

use std::fmt;

use crate::error::AppError;
use crate::template::{ParsedTemplate, TemplateError};

use super::Notetype;

/// Anki's `SPECIAL_FIELDS` (rslib/src/notetype/mod.rs:71-82): names a template may use that
/// aren't note fields. Case-sensitive. Exported to the UI (field-name completion) as a bindings
/// constant.
pub const SPECIAL_FIELDS: [&str; 8] = [
    "FrontSide",
    "Card",
    "CardFlag",
    "Deck",
    "Subdeck",
    "Tags",
    "Type",
    "CardID",
];

/// Why a card type was refused (Anki's `CardTypeErrorDetails`).
#[derive(Debug, Clone, PartialEq, Eq)]
enum Problem {
    /// `duplicate`: same raw front text as the card type at this 0-based index.
    Duplicate { index: usize },
    /// `noFrontField`: the front references no field (special fields and `{{}}` count).
    NoFrontField,
    /// `noSuchField`: a replacement or conditional names something that is not a field or a
    /// special field.
    NoSuchField { field: String },
    /// `templateParse`: the front or back does not parse.
    TemplateParse(TemplateError),
    /// `missingCloze`: a cloze note type's first card type lacks `{{cloze:…}}` on the front or
    /// the back.
    MissingCloze,
}

/// A refused card type (Anki's `CardTypeError`).
#[derive(Debug, Clone, PartialEq, Eq)]
struct CardTypeError {
    notetype: String,
    /// 0-based card type position.
    ordinal: usize,
    problem: Problem,
}

/// Developer English in Anki's wording (ftl `card-templates-*`; unverified: the ftl file is not
/// in anki-ref). The UI translates from `details`.
impl fmt::Display for CardTypeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "Card template {} in note type '{}' has a problem. ",
            self.ordinal + 1,
            self.notetype
        )?;
        match &self.problem {
            Problem::Duplicate { index } => write!(
                f,
                "The front side is identical to card template {}.",
                index + 1
            ),
            Problem::NoFrontField => {
                f.write_str("Expected to find a field on the front of the card template.")
            }
            Problem::NoSuchField { field } => write!(f, "Field '{field}' not found."),
            Problem::TemplateParse(_) => f.write_str("See the preview for more information."),
            Problem::MissingCloze => f.write_str(
                "Expected to find '{{cloze:Text}}' or similar on the front and back of the card \
                 template.",
            ),
        }
    }
}

impl From<CardTypeError> for AppError {
    fn from(err: CardTypeError) -> Self {
        let mut details = serde_json::json!({
            "code": "cardType",
            "template": err.ordinal,
            "notetype": err.notetype,
        });
        let (reason, extra) = match &err.problem {
            Problem::Duplicate { index } => ("duplicate", Some(("duplicateOf", (*index).into()))),
            Problem::NoFrontField => ("noFrontField", None),
            Problem::NoSuchField { field } => {
                ("noSuchField", Some(("field", field.as_str().into())))
            }
            Problem::TemplateParse(parse) => ("templateParse", Some(("parse", parse.details()))),
            Problem::MissingCloze => ("missingCloze", None),
        };
        details["reason"] = reason.into();
        if let Some((key, value)) = extra {
            details[key] = value;
        }
        AppError::template(err.to_string()).with_details(details)
    }
}

/// A refused card type before the note type's name is attached.
struct Refusal {
    /// 0-based card type position.
    ordinal: usize,
    problem: Problem,
}

impl Refusal {
    fn at(ordinal: usize) -> impl FnOnce(Problem) -> Self {
        move |problem| Self { ordinal, problem }
    }
}

/// Anki's `check_templates`: duplicate fronts, then each card type in order (parse, front
/// field, unknown field), then the cloze filter. Browser formats are not checked.
pub(super) fn check_templates(notetype: &Notetype) -> Result<(), AppError> {
    check(notetype).map_err(|Refusal { ordinal, problem }| {
        AppError::from(CardTypeError {
            notetype: notetype.name.clone(),
            ordinal,
            problem,
        })
    })
}

fn check(notetype: &Notetype) -> Result<(), Refusal> {
    fronts_unique(notetype)?;
    let mut first = None;
    for (ordinal, template) in notetype
        .templates
        .iter()
        .enumerate()
        .take(checked(notetype))
    {
        let sides = ParsedTemplate::from_text(&template.config.q_format)
            .and_then(|q| ParsedTemplate::from_text(&template.config.a_format).map(|a| (q, a)))
            .map_err(|e| Refusal::at(ordinal)(Problem::TemplateParse(e)))?;
        check_card_type(notetype, &sides.0, &sides.1).map_err(Refusal::at(ordinal))?;
        if first.is_none() {
            first = Some(sides);
        }
    }
    if notetype.is_cloze()
        && !first
            .is_some_and(|(q, a)| q.contains_cloze_replacement() && a.contains_cloze_replacement())
    {
        return Err(Refusal::at(0)(Problem::MissingCloze));
    }
    Ok(())
}

/// How many of `notetype`'s card types the checks read: a cloze type's first only. Its others
/// are stored but never render and the user can't edit them (`prepared_for_save` keeps them as
/// stored), so they mustn't block a save. Anki's `check_templates` (rslib/src/notetype/mod.rs:
/// 519-527) reads them all; its card layout can't reach them either (CLOZE-TEMPLATE-TRUNCATE).
pub(super) fn checked(notetype: &Notetype) -> usize {
    if notetype.is_cloze() {
        notetype.templates.len().min(1)
    } else {
        notetype.templates.len()
    }
}

/// Anki's `ensure_template_fronts_unique`: the first card type whose front repeats an earlier
/// one, naming the most recent earlier twin (within the [`checked`] card types).
fn fronts_unique(notetype: &Notetype) -> Result<(), Refusal> {
    for index in 0..checked(notetype) {
        if let Some(earlier) = same_front(notetype, index)
            .take_while(|i| *i < index)
            .last()
        {
            return Err(Refusal::at(index)(Problem::Duplicate { index: earlier }));
        }
    }
    Ok(())
}

/// The other card types whose raw `q_format` equals card type `index`'s, in order. None when that
/// front mentions `{{Card}}` (any spacing): such fronts may repeat. Shared with the lint.
pub(super) fn same_front(notetype: &Notetype, index: usize) -> impl Iterator<Item = usize> + '_ {
    let front = notetype.templates.get(index).map(|t| &t.config.q_format);
    let exempt = front.is_none_or(|front| mentions_card(front));
    notetype
        .templates
        .iter()
        .enumerate()
        .filter(move |(i, t)| !exempt && *i != index && Some(&t.config.q_format) == front)
        .map(|(i, _)| i)
}

/// Anki's `\{\{\s*Card\s*\}\}` (Rust regex `\s` = Unicode whitespace, as `trim_start`). The
/// regex may start at any `{`, so a run of braces is tried at every position (`{{{Card}}}`
/// matches from its second brace).
fn mentions_card(text: &str) -> bool {
    text.match_indices('{').any(|(at, _)| {
        text[at..].strip_prefix("{{").is_some_and(|rest| {
            rest.trim_start()
                .strip_prefix("Card")
                .is_some_and(|rest| rest.trim_start().starts_with("}}"))
        })
    })
}

/// Anki's `ensure_valid_parsed_card_templates` for one parsed card type.
fn check_card_type(
    notetype: &Notetype,
    front: &ParsedTemplate,
    back: &ParsedTemplate,
) -> Result<(), Problem> {
    if !front_has_field(front) {
        return Err(Problem::NoFrontField);
    }
    let unknown = unknown_names(notetype, front)
        .chain(unknown_names(notetype, back))
        .next();
    match unknown {
        Some(field) => Err(Problem::NoSuchField {
            field: field.to_owned(),
        }),
        None => Ok(()),
    }
}

/// Anki's "no front field" rule: the front references some name (special fields, `{{}}` and
/// conditional keys count; cloze conditionals don't). Shared with the lint.
pub(super) fn front_has_field(front: &ParsedTemplate) -> bool {
    !front.referenced_field_names().is_empty()
}

/// Anki's `first_unknown_field_name`, all of them: the side's referenced names (deduplicated, in
/// order of appearance) that are not empty (add-ons use `{{}}`), not a special field and not a
/// field of `notetype` (case-sensitive). Shared with the lint.
pub(super) fn unknown_names<'a>(
    notetype: &'a Notetype,
    side: &'a ParsedTemplate,
) -> impl Iterator<Item = &'a str> + 'a {
    side.referenced_field_names().into_iter().filter(|name| {
        !name.is_empty()
            && !SPECIAL_FIELDS.contains(name)
            && notetype.fields.iter().all(|f| f.name != *name)
    })
}
