//! Template renderer (ANALYSIS §12; P02.03). Mirrors Anki's rslib/src/template.rs
//! `render_into`:
//!
//! - Text is copied; comments are written back as `<!--…-->`.
//! - `{{FrontSide}}` (any filters ignored) is the rendered question on the answer side and empty
//!   on the question side. It is always special, even if the note has a field of that name.
//! - Special fields `Tags`, `Type`, `Deck`, `Subdeck`, `Card`, `CardFlag`, `CardID` exist
//!   unless the note has a real field with the same name, which wins.
//! - `{{}}` is an error (EmptyKey); an empty key with filters (`{{tts en_US:}}`) runs the
//!   filters on empty text.
//! - The card's own `c<ord>` (`c1` on card 1) is a field with value `1` unless the note has a
//!   real field of that name (Anki's notetype/render.rs, any notetype).
//! - An unknown field in a replacement or conditional is an error; other `{{#cN}}`-style cloze
//!   conditionals without such a field are just false.
//! - A conditional is true when the field is non-empty: anything but whitespace and bare
//!   `<br>`/`<div>` tags (Anki's `field_is_empty`).
//!
//! Template errors (syntax, `{{}}`, unknown field, too much output) replace the whole side with
//! one inline, styled error block, as in Anki. Only internal failures are `Err`.

use std::borrow::Cow;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::LazyLock;

use regex::Regex;

use super::filters::{FilterContext, apply_filters};
use super::parser::is_cloze_conditional;
use super::{EmptyCard, ParsedNode, ParsedTemplate, RenderContext, TemplateError};
use crate::cloze::cloze_ordinals;
use crate::error::{AppError, Result};
use crate::limits::MAX_RENDERED_BYTES;
use crate::text::regex;

pub(super) fn render_template(template: &str, ctx: &RenderContext) -> Result<String> {
    let rendered = ParsedTemplate::from_text(template)
        .map_err(Failure::Template)
        .and_then(|parsed| Renderer::new(ctx).render(parsed.nodes()));
    match rendered {
        Ok(html) => Ok(html),
        Err(Failure::Template(err)) => Ok(error_html(&err, ctx.answer_side)),
        Err(Failure::Internal(err)) => Err(err),
    }
}

/// Renders the question side and checks whether the card is empty, as Anki's `render_card`
/// (rslib template.rs:617-650, `cloze_is_empty` :670):
///
/// - a cloze card whose number (`ctx.card_ord`) is in no value of the render field map is
///   [`EmptyCard::MissingCloze`] (browser or not);
/// - a normal card, outside the browser, whose template reaches no non-empty field of the render
///   field map (`renders_with_fields`; literal text never counts) is [`EmptyCard::EmptyFront`].
///
/// A template error renders inline and is never reported as empty (Anki returns the error).
pub(super) fn render_question(
    template: &str,
    ctx: &RenderContext,
    is_cloze: bool,
    browser: bool,
) -> Result<(String, Option<EmptyCard>)> {
    let parsed = match ParsedTemplate::from_text(template) {
        Ok(parsed) => parsed,
        Err(err) => return Ok((error_html(&err, ctx.answer_side), None)),
    };
    let renderer = Renderer::new(ctx);
    let empty = if is_cloze {
        let mut numbers = BTreeSet::new();
        for value in renderer.fields.values() {
            numbers.extend(cloze_ordinals(value));
        }
        (!numbers.contains(&ctx.card_ord)).then_some(EmptyCard::MissingCloze {
            number: ctx.card_ord,
        })
    } else if browser {
        None
    } else {
        let nonempty: HashSet<&str> = renderer
            .fields
            .iter()
            .filter(|(_, value)| !field_is_empty(value))
            .map(|(name, _)| name.as_ref())
            .collect();
        (!parsed.renders_with_fields(&nonempty)).then_some(EmptyCard::EmptyFront)
    };
    match renderer.render(parsed.nodes()) {
        Ok(html) => Ok((html, empty)),
        Err(Failure::Template(err)) => Ok((error_html(&err, ctx.answer_side), None)),
        Err(Failure::Internal(err)) => Err(err),
    }
}

/// Why a render stopped.
enum Failure {
    /// Shown to the user inline.
    Template(TemplateError),
    /// Propagated as `Err`.
    Internal(AppError),
}

impl From<TemplateError> for Failure {
    fn from(err: TemplateError) -> Self {
        Self::Template(err)
    }
}

impl From<AppError> for Failure {
    fn from(err: AppError) -> Self {
        Self::Internal(err)
    }
}

struct Renderer<'a> {
    ctx: &'a RenderContext,
    /// Anki's render field map: note fields plus the special fields and `c<ord>` they don't
    /// shadow. The empty-card check reads it too.
    fields: HashMap<Cow<'a, str>, Cow<'a, str>>,
    filters: FilterContext<'a>,
}

impl<'a> Renderer<'a> {
    fn new(ctx: &'a RenderContext) -> Self {
        let mut fields: HashMap<Cow<'a, str>, Cow<'a, str>> = ctx
            .fields
            .iter()
            .map(|(name, text)| (Cow::Borrowed(name.as_str()), Cow::Borrowed(text.as_str())))
            .collect();
        let deck = ctx.deck_name.as_str();
        let specials: [(&'a str, Cow<'a, str>); 7] = [
            ("Tags", Cow::Borrowed(ctx.tags.trim())),
            ("Type", Cow::Borrowed(&ctx.notetype_name)),
            ("Deck", Cow::Borrowed(deck)),
            (
                "Subdeck",
                Cow::Borrowed(deck.rsplit("::").next().unwrap_or(deck)),
            ),
            ("Card", Cow::Borrowed(&ctx.template_name)),
            ("CardFlag", flag_name(ctx.card_flag)),
            ("CardID", Cow::Owned(ctx.card_id.to_string())),
        ];
        for (name, value) in specials {
            fields.entry(Cow::Borrowed(name)).or_insert(value);
        }
        // Anki's notetype/render.rs adds `c<ord>` = "1" for every notetype after the special
        // fields, so `{{#c1}}` is true on card 1 unless a real field `c1` says otherwise (Q21).
        fields
            .entry(Cow::Owned(format!("c{}", ctx.card_ord)))
            .or_insert(Cow::Borrowed("1"));
        Self {
            ctx,
            fields,
            filters: FilterContext { ctx, hint_count: 0 },
        }
    }

    fn render(mut self, nodes: &[ParsedNode]) -> Result<String, Failure> {
        let mut out = String::new();
        self.render_into(nodes, &mut out)?;
        Ok(out)
    }

    fn render_into(&mut self, nodes: &[ParsedNode], out: &mut String) -> Result<(), Failure> {
        for node in nodes {
            match node {
                ParsedNode::Text(text) => out.push_str(text),
                ParsedNode::Comment(text) => {
                    out.push_str("<!--");
                    out.push_str(text);
                    out.push_str("-->");
                }
                ParsedNode::Replacement { key, .. } if key == "FrontSide" => {
                    if self.ctx.answer_side {
                        out.push_str(self.ctx.front_side.as_deref().unwrap_or_default());
                    }
                }
                ParsedNode::Replacement { key, filters } if key.is_empty() => {
                    if filters.is_empty() {
                        return Err(TemplateError::EmptyKey.into());
                    }
                    out.push_str(&apply_filters("", filters, "", &mut self.filters)?);
                }
                ParsedNode::Replacement { key, filters } => {
                    let Some(text) = self.fields.get(key.as_str()) else {
                        let mut found = String::from("{{");
                        for filter in filters.iter().rev() {
                            found.push_str(filter);
                            found.push(':');
                        }
                        found.push_str(key);
                        found.push_str("}}");
                        return Err(TemplateError::NoSuchField {
                            found,
                            field: key.clone(),
                        }
                        .into());
                    };
                    out.push_str(&apply_filters(text, filters, key, &mut self.filters)?);
                }
                ParsedNode::Conditional { key, children } => {
                    if self.is_nonempty(key, '#')? {
                        self.render_into(children, out)?;
                    }
                }
                ParsedNode::NegatedConditional { key, children } => {
                    if !self.is_nonempty(key, '^')? {
                        self.render_into(children, out)?;
                    }
                }
            }
            if out.len() > MAX_RENDERED_BYTES {
                return Err(TemplateError::OutputTooLarge.into());
            }
        }
        Ok(())
    }

    /// Whether the conditional on `key` is true; `prefix` (`#`/`^`) is for the error message.
    fn is_nonempty(&self, key: &str, prefix: char) -> Result<bool, TemplateError> {
        match self.fields.get(key) {
            Some(text) => Ok(!field_is_empty(text)),
            None if is_cloze_conditional(key) => Ok(false),
            None => Err(TemplateError::NoSuchField {
                found: format!("{{{{{prefix}{key}}}}}"),
                field: key.to_owned(),
            }),
        }
    }
}

/// Anki's `flag_name`: `flag<n>` for the card's raw flag byte, so an unflagged card gives
/// `flag0` (rslib/src/notetype/render.rs:182-195, `format!("flag{n}")`).
fn flag_name(flag: u8) -> Cow<'static, str> {
    Cow::Owned(format!("flag{flag}"))
}

/// Only whitespace and bare `<br>`/`<div>` tags (Anki's `field_is_empty`).
static EMPTY_FIELD: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"(?xsi)
        ^(?:
        [[:space:]]
        |
        </?(?:br|div)\ ?/?>
        )*$",
    )
});

/// True if `text` would count as empty for conditionals and card generation.
pub(crate) fn field_is_empty(text: &str) -> bool {
    EMPTY_FIELD.is_match(text)
}

/// Inline style of the error block. The card frame has no app tokens, so values are literal.
const ERROR_STYLE: &str = "display:inline-block;max-width:36em;margin:1em auto;\
padding:.75em 1em;border:1px solid rgba(255,69,58,.55);border-radius:10px;\
background:rgba(255,69,58,.08);font:15px/1.45 system-ui,sans-serif;text-align:left";

/// `html`, or the inline error if later steps grew it past [`MAX_RENDERED_BYTES`].
pub(super) fn within_output_limit(html: String, answer_side: bool) -> String {
    if html.len() > MAX_RENDERED_BYTES {
        error_html(&TemplateError::OutputTooLarge, answer_side)
    } else {
        html
    }
}

/// The inline error that replaces a side. `data-code` lets the card frame localise it.
pub(super) fn error_html(err: &TemplateError, answer_side: bool) -> String {
    let header = if answer_side {
        "Back template has a problem:"
    } else {
        "Front template has a problem:"
    };
    let details = err.details();
    let code = details
        .get("code")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    format!(
        "<div class=\"template-error\" data-code=\"{code}\" role=\"alert\" \
         style=\"{ERROR_STYLE}\"><strong>{header}</strong><br>{}</div>",
        escape_html(&err.to_string())
    )
}

/// Escapes `& < > " '`.
fn escape_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}
