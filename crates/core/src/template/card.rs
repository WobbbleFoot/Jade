//! Card rendering (ANALYSIS §12, §14; ARCHITECTURE §6; P02.09).
//!
//! 1. The question template is rendered; its AV tags become `[anki:play:q:N]` markers.
//! 2. The answer template is rendered with `{{FrontSide}}` = the raw question with its AV tags
//!    removed (so question audio is not replayed), then its own tags become `[anki:play:a:N]`.
//! 3. Type-in placeholders `[[type:cloze:nc:ci:Field]]`: on the question side they become the
//!    `<input id="typeans">` the card frame hosts; on the answer side they become
//!    `<code id="typeans" data-expected="…" [data-nc] [data-ci]></code>`, which the reviewer fills
//!    with the `compare_typed_answer` diff. An unknown field renders an inline error.
//!
//! Card HTML (including scripts) is never sanitised here; isolation is the card frame's job
//! (ADR-0006).

use std::collections::HashMap;
use std::sync::LazyLock;

use regex::{Captures, Regex};

use super::av::{extract_av_tags, strip_av_tags};
use super::render::{render_question, within_output_limit};
use super::{
    ParsedTemplate, RenderContext, RenderOptions, RenderedCard, field_is_empty, render_template,
};
use crate::cloze::extract_cloze_for_typing;
use crate::error::{AppError, Result};
use crate::limits::MAX_RENDERED_BYTES;
use crate::notes::Note;
use crate::notetype::Notetype;
use crate::text::regex;

/// `[[type:…]]` as written by the `type` filter.
static TYPE_PLACEHOLDER: LazyLock<Regex> = LazyLock::new(|| regex(r"\[\[type:(.+?)\]\]"));

/// The question-side type-in box (focused by the card frame).
const TYPE_INPUT: &str = r#"<input type="text" id="typeans" autocomplete="off" autocapitalize="off" spellcheck="false">"#;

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
    let question_html = replace_type_placeholders(&question_html, &ctx, false);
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
        let html = replace_type_placeholders(&html, &ctx, true);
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

/// The result may be past the output limit, but not by more than one box; the caller refuses it.
fn replace_type_placeholders(html: &str, ctx: &RenderContext, answer: bool) -> String {
    let mut added = 0;
    TYPE_PLACEHOLDER
        .replace_all(html, |caps: &Captures<'_>| {
            let spec = caps.get(1).map_or("", |m| m.as_str());
            if added > MAX_RENDERED_BYTES {
                return String::new();
            }
            let html = type_box(spec, ctx, answer);
            added += html.len();
            html
        })
        .into_owned()
}

/// `spec` is `[cloze:][nc:][ci:]Field` (fixed order, see `filters::type_placeholder`).
fn type_box(spec: &str, ctx: &RenderContext, answer: bool) -> String {
    let (cloze, rest) = strip_modifier(spec, "cloze:");
    let (nc, rest) = strip_modifier(rest, "nc:");
    let (ci, field) = strip_modifier(rest, "ci:");
    let Some(value) = ctx.fields.get(field) else {
        return format!(
            "<div class=\"template-error\" data-code=\"typeAnswerUnknownField\">Type answer: unknown field {}</div>",
            escape_attr(field)
        );
    };
    let expected = if cloze {
        let text = extract_cloze_for_typing(value, ctx.card_ord);
        if text.is_empty() {
            // Anki shows no box when the card has no cloze to type.
            return String::new();
        }
        text
    } else {
        value.clone()
    };
    if !answer {
        return TYPE_INPUT.to_owned();
    }
    let mut out = format!(
        "<code id=\"typeans\" data-expected=\"{}\"",
        escape_attr(&expected)
    );
    if nc {
        out.push_str(" data-nc");
    }
    if ci {
        out.push_str(" data-ci");
    }
    out.push_str("></code>");
    out
}

fn strip_modifier<'a>(spec: &'a str, prefix: &str) -> (bool, &'a str) {
    match spec.strip_prefix(prefix) {
        Some(rest) => (true, rest),
        None => (false, spec),
    }
}

/// Minimal attribute escaping (`&`, `"`, `<`, `>`); browsers decode it back exactly.
fn escape_attr(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    out
}
