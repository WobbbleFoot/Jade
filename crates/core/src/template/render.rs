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
//! Template errors (syntax, `{{}}`, unknown field) replace the whole side with one inline,
//! styled error block, as in Anki. Only internal failures are `Err`.

use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::LazyLock;

use regex::Regex;

use super::filters::{FilterContext, apply_filters};
use super::{ParsedNode, ParsedTemplate, RenderContext, TemplateError};
use crate::error::{AppError, Result};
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
    /// Note fields plus the special fields they don't shadow.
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

/// Anki's `flag_name`: `flag1`…`flag7`, else empty.
fn flag_name(flag: u8) -> Cow<'static, str> {
    match flag {
        1..=7 => Cow::Owned(format!("flag{flag}")),
        _ => Cow::Borrowed(""),
    }
}

/// `c` followed by a number (`{{#c1}}`).
fn is_cloze_conditional(key: &str) -> bool {
    key.strip_prefix('c')
        .is_some_and(|n| n.parse::<u32>().is_ok())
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

/// The inline error that replaces a side. `data-code` lets the card frame localise it.
fn error_html(err: &TemplateError, answer_side: bool) -> String {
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
