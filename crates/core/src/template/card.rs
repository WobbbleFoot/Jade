//! Card rendering (ANALYSIS §12, §14; ARCHITECTURE §6; P02.09).
//!
//! 1. The question template is rendered; its AV tags become `[anki:play:q:N]` markers.
//! 2. The answer template is rendered with `{{FrontSide}}` = the raw question with its AV tags
//!    removed (so question audio is not replayed), then its own tags become `[anki:play:a:N]`.
//! 3. LaTeX tags become image links.
//! 4. Type-in placeholders `[[type:cloze:nc:ci:Field]]`: the first one on the question decides.
//!    On the question side they become the `<input id="typeans">` the card frame hosts; on the
//!    answer side `<code id="typeans" data-expected="…" [data-nc] [data-ci] data-font="…"
//!    data-size="…"></code>`, which [`fill_typed_answer`] replaces with the comparison.
//!
//! Card HTML (including scripts) is never sanitised here; isolation is the card frame's job
//! (ADR-0006).

use std::collections::HashMap;
use std::sync::LazyLock;

use regex::{NoExpand, Regex};

use super::av::{extract_av_tags, strip_av_tags};
use super::render::{error_html, render_question, within_output_limit};
use super::typeanswer::{self, TypeAnswerOptions, escape_html};
use super::{
    ParsedTemplate, RenderContext, RenderOptions, RenderedCard, TemplateError, TypedAnswer,
    field_is_empty, render_template,
};
use crate::cloze::extract_cloze_for_typing;
use crate::error::{AppError, Result};
use crate::limits::MAX_RENDERED_BYTES;
use crate::notes::Note;
use crate::notetype::Notetype;
use crate::text::regex;

/// `[[type:…]]` as written by the `type` filter.
static TYPE_PLACEHOLDER: LazyLock<Regex> = LazyLock::new(|| regex(r"\[\[type:(.+?)\]\]"));

/// The question-side type-in box, up to its style (focused by the card frame).
const TYPE_INPUT: &str =
    r#"<input type="text" id="typeans" autocomplete="off" autocapitalize="off" spellcheck="false""#;

/// Card-specific values not stored on the note.
pub(super) struct CardInfo {
    pub(super) template_idx: u16,
    pub(super) deck_name: String,
    pub(super) flags: u8,
    pub(super) card_id: i64,
}

pub(super) fn render(
    notetype: &Notetype,
    note: &Note,
    info: CardInfo,
    options: RenderOptions,
) -> Result<(RenderedCard, Vec<String>)> {
    let template_pos = if notetype.is_cloze() {
        0
    } else {
        usize::from(info.template_idx)
    };
    let template = notetype.templates.get(template_pos).ok_or_else(|| {
        AppError::not_found(format!(
            "note type {} has no card template {}",
            notetype.id.0, info.template_idx
        ))
    })?;
    let config = &template.config;
    let pick = |browser: &str, normal: &'_ str| -> String {
        if options.browser && !browser.trim().is_empty() {
            browser.to_owned()
        } else {
            normal.to_owned()
        }
    };
    let q_format = pick(&config.q_format_browser, &config.q_format);
    let a_format = pick(&config.a_format_browser, &config.a_format);

    let fields: HashMap<String, String> = notetype
        .fields
        .iter()
        .zip(note.fields.iter())
        .map(|(f, v)| (f.name.clone(), v.clone()))
        .collect();
    let card_ord = info.template_idx.saturating_add(1);
    let mut ctx = RenderContext {
        fields,
        card_ord,
        answer_side: false,
        front_side: None,
        tags: note.tags.join(" "),
        notetype_name: notetype.name.clone(),
        deck_name: info.deck_name,
        template_name: template.name.clone(),
        card_flag: info.flags,
        card_id: info.card_id,
    };

    let (question_raw, empty) =
        render_question(&q_format, &ctx, notetype.is_cloze(), options.browser)?;
    let (question_html, question_av_tags) = extract_av_tags(&question_raw, 'q');
    let question_html = within_output_limit(question_html, false);

    // An empty card has no answer side (Anki returns before rendering it); the card frame shows
    // the localised empty-card message on both sides (CCR-EMPTY-CARD).
    let (answer_html, answer_av_tags) = if options.partial || empty.is_some() {
        (String::new(), Vec::new())
    } else {
        ctx.answer_side = true;
        ctx.front_side = Some(strip_av_tags(&question_raw).into_owned());
        let answer_raw = render_template(&a_format, &ctx)?;
        let (html, tags) = extract_av_tags(&answer_raw, 'a');
        (within_output_limit(html, true), tags)
    };

    // LaTeX tags become image links (P12.04); the caller checks the files exist.
    let svg = notetype.config.latex_svg;
    let (question_html, mut latex) = latex_links(question_html, svg);
    let (answer_html, answer_latex) = latex_links(answer_html, svg);
    latex.extend(answer_latex);
    // An image link is longer than its tags.
    let question_html = within_output_limit(question_html, false);
    let answer_html = within_output_limit(answer_html, true);

    // Only now, as in Anki: LaTeX in a type field's expected text is compared as written.
    let (question_box, answer_box) = type_boxes(&question_html, notetype, &ctx);
    let question_html = replace_type_placeholders(&question_html, &question_box, false);
    let answer_html = replace_type_placeholders(&answer_html, &answer_box, true);

    let card = RenderedCard {
        question_html,
        answer_html,
        // STUDY-CARD-THEME: a shipped stock CSS renders as today's themed one (never stored).
        css: crate::notetype::stock_css::css_for_render(&notetype.config.css),
        question_av_tags,
        answer_av_tags,
        notetype_kind: notetype.config.kind,
        ord: info.template_idx,
        template_name: template.name.clone(),
        latex_missing: false,
        empty,
    };
    Ok((card, latex))
}

/// Anki's `card-templates-sample-cloze` (English; core has no i18n).
const SAMPLE_CLOZE: &str = "This is a {{c1::sample}} cloze deletion.";

/// Anki's `fill_empty_fields` (rslib notetype/render.rs:196-209), used only by the note type
/// preview (card layout screen): each blank field becomes `(Name)`, or the sample cloze when the
/// front template of card `template_idx` uses it with the `cloze` filter. Nothing changes if
/// that front template does not parse.
pub(super) fn fill_empty_fields(note: &mut Note, notetype: &Notetype, template_idx: u16) {
    let template_pos = if notetype.is_cloze() {
        0
    } else {
        usize::from(template_idx)
    };
    let Some(template) = notetype.templates.get(template_pos) else {
        return;
    };
    let Ok(parsed) = ParsedTemplate::from_text(&template.config.q_format) else {
        return;
    };
    let cloze_fields = parsed.cloze_field_names();
    for (value, field) in note.fields.iter_mut().zip(&notetype.fields) {
        if field_is_empty(value) {
            *value = if cloze_fields.contains(&field.name.as_str()) {
                SAMPLE_CLOZE.to_owned()
            } else {
                format!("({})", field.name)
            };
        }
    }
}

fn latex_links(html: String, svg: bool) -> (String, Vec<String>) {
    if !crate::latex::contains_latex(&html) {
        return (html, Vec::new());
    }
    let (text, extracted) = crate::latex::extract_latex(&html, svg);
    (
        text.into_owned(),
        extracted.into_iter().map(|e| e.fname).collect(),
    )
}

/// What the question's first type placeholder asks for; it decides for the whole card (Anki
/// `typeAnsQuestionFilter`, qt/aqt/reviewer.py:706-751).
enum TypeField {
    /// No placeholder, an empty field, or no cloze for this card (where Anki says to run Empty
    /// Cards; Jade has its own empty-card message): nothing to type.
    Nothing,
    Unknown(String),
    Typed {
        /// The question box's style.
        style: String,
        /// The answer side's placeholder element, read back by [`fill_typed_answer`].
        placeholder: String,
    },
}

fn type_field(question_html: &str, notetype: &Notetype, ctx: &RenderContext) -> TypeField {
    let Some(caps) = TYPE_PLACEHOLDER.captures(question_html) else {
        return TypeField::Nothing;
    };
    // `[cloze:][nc:][ci:]Field` (fixed order, see `filters::type_placeholder`).
    let (cloze, rest) = strip_modifier(&caps[1], "cloze:");
    let (nc, rest) = strip_modifier(rest, "nc:");
    let (ci, name) = strip_modifier(rest, "ci:");
    let field = notetype.fields.iter().find(|f| f.name == name);
    let (Some(field), Some(value)) = (field, ctx.fields.get(name)) else {
        return TypeField::Unknown(name.to_owned());
    };
    let expected = if cloze {
        extract_cloze_for_typing(value, ctx.card_ord)
    } else {
        value.clone()
    };
    if expected.is_empty() {
        return TypeField::Nothing;
    }
    let font = match field
        .config
        .font_name
        .char_indices()
        .nth(MAX_FONT_NAME_CHARS)
    {
        Some(_) => "",
        None => &field.config.font_name,
    };
    let size = field.config.font_size;
    TypeField::Typed {
        style: font_style(font, &size.to_string()),
        placeholder: format!(
            "<code id=\"typeans\" data-expected=\"{}\"{}{} data-font=\"{}\" data-size=\"{size}\"></code>",
            escape_attr(&expected),
            if nc { " data-nc" } else { "" },
            if ci { " data-ci" } else { "" },
            escape_attr(font),
        ),
    }
}

/// What replaces every type placeholder on the question and on the answer. The box is centred and
/// has the field's font and size, as in Anki (reviewer.py:743-750).
fn type_boxes(question_html: &str, notetype: &Notetype, ctx: &RenderContext) -> (String, String) {
    match type_field(question_html, notetype, ctx) {
        TypeField::Nothing => (String::new(), String::new()),
        TypeField::Unknown(name) => (unknown_type_field(&name), String::new()),
        TypeField::Typed { style, placeholder } => (
            format!("<center>{TYPE_INPUT} style=\"{style};\"></center>"),
            placeholder,
        ),
    }
}

/// The type field's font and size as CSS, safe inside a `style="…"` attribute. Fields Jade
/// recovers or imports can have no font and size 0, which would hide the text.
fn font_style(font: &str, size: &str) -> String {
    let family = if font.is_empty() {
        String::new()
    } else {
        format!("font-family: '{}'; ", escape_css_string(font))
    };
    let size = if size == "0" { DEFAULT_FONT_SIZE } else { size };
    format!("{family}font-size: {size}px")
}

/// Escapes for a CSS string: every ASCII character but letters, digits, space and `-_.,` becomes
/// `\HEX `. No quote, bracket, `&` or `;` is left, so the result also needs no HTML escaping.
fn escape_css_string(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_ascii() && !c.is_ascii_alphanumeric() && !" -_.,".contains(c) {
            out.push_str(&format!("\\{:X} ", u32::from(c)));
        } else {
            out.push(c);
        }
    }
    out
}

/// Puts `with` in place of every type placeholder, or gives the inline error if the side would
/// then be past the output limit. The size is worked out before anything is built: the number of
/// placeholders is the template's, the length of `with` the field's.
fn replace_type_placeholders(html: &str, with: &str, answer_side: bool) -> String {
    let (count, replaced) = TYPE_PLACEHOLDER
        .find_iter(html)
        .fold((0_usize, 0), |(n, len), m| (n + 1, len + m.len()));
    let size = count
        .saturating_mul(with.len())
        .saturating_add(html.len() - replaced);
    if size > MAX_RENDERED_BYTES {
        return error_html(&TemplateError::OutputTooLarge, answer_side);
    }
    TYPE_PLACEHOLDER
        .replace_all(html, NoExpand(with))
        .into_owned()
}

fn unknown_type_field(name: &str) -> String {
    format!(
        "<div class=\"template-error\" data-code=\"typeAnswerUnknownField\">Type answer: unknown field {}</div>",
        escape_attr(name)
    )
}

/// The element [`type_field`] writes on the answer side.
static TYPE_RESULT: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"<code id="typeans" data-expected="([^"]*)"( data-nc)?( data-ci)? data-font="([^"]*)" data-size="([0-9]+)"></code>"#,
    )
});

/// The question/answer separator, matched as exactly this text (Anki).
const ANSWER_RULE: &str = "<hr id=answer>";

/// A longer font name counts as none when a card is shown (the stored one stays): it is written
/// into every type box, and no real font has such a name.
const MAX_FONT_NAME_CHARS: usize = 256;

/// The size Anki gives a new field, in px.
const DEFAULT_FONT_SIZE: &str = "20";

/// Most bytes the comparisons add to one answer (security note C4, unbounded rendered output): a
/// template can repeat its type field, and each one gets the whole comparison. Anki has no limit.
const MAX_FILLED_BYTES: usize = 1024 * 1024;

/// Anki's `typeAnsAnswerFilter` (qt/aqt/reviewer.py:753-795).
pub(super) fn fill_typed_answer(answer_html: &str, typed: &str) -> TypedAnswer {
    let Some(caps) = TYPE_RESULT.captures(answer_html) else {
        return TypedAnswer {
            html: answer_html.to_owned(),
            tokens: Vec::new(),
        };
    };
    let options = TypeAnswerOptions {
        ignore_combining: caps.get(2).is_some(),
        case_insensitive: caps.get(3).is_some(),
    };
    let result = typeanswer::compare(&unescape_attr(&caps[1]), typed, options);
    // The separator goes right before the comparison, so it works with `{{FrontSide}}`.
    let rule = if answer_html.contains(ANSWER_RULE) {
        ANSWER_RULE
    } else {
        ""
    };
    let block = format!(
        "{rule}\n<div style=\"{}\">{}</div>",
        font_style(&unescape_attr(&caps[4]), &caps[5]),
        result.html
    );
    TypedAnswer {
        html: fill_type_results(&answer_html.replace(ANSWER_RULE, ""), &block),
        tokens: result.tokens,
    }
}

/// Puts `block` into the type elements, in order, while the total stays within
/// [`MAX_FILLED_BYTES`]; the rest stay as they are, which shows nothing. The first is always
/// filled: its size follows from the field, not from the template.
fn fill_type_results(html: &str, block: &str) -> String {
    let fits = (MAX_FILLED_BYTES / block.len().max(1)).max(1);
    let mut out = String::with_capacity(html.len() + block.len());
    let mut copied = 0;
    for element in TYPE_RESULT.find_iter(html).take(fits) {
        out.push_str(&html[copied..element.start()]);
        out.push_str(block);
        copied = element.end();
    }
    out.push_str(&html[copied..]);
    out
}

fn strip_modifier<'a>(spec: &'a str, prefix: &str) -> (bool, &'a str) {
    match spec.strip_prefix(prefix) {
        Some(rest) => (true, rest),
        None => (false, spec),
    }
}

/// Attribute escaping. `[` too, so no later pass (LaTeX, `[anki:play:…]`) matches inside it.
fn escape_attr(text: &str) -> String {
    escape_html(text).replace('[', "&#91;")
}

/// Undoes [`escape_attr`] exactly (`decode_entities` would turn no-break spaces into spaces).
fn unescape_attr(text: &str) -> String {
    text.replace("&#91;", "[")
        .replace("&gt;", ">")
        .replace("&lt;", "<")
        .replace("&#x27;", "'")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
}
