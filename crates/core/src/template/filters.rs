//! Built-in template filters (ANALYSIS §12; Anki rslib/src/template_filters.rs).
//!
//! Filters run in application order (nearest the key first). Rules, as in Anki:
//! - `text` strips HTML with Anki's exact stripper (no added spaces, entities decoded).
//! - `furigana` / `kana` / `kanji` rewrite `漢字[かんじ]` (a space before the base is eaten;
//!   `&nbsp;` counts as a space; `x[sound:…]` is left alone).
//! - `hint` wraps non-blank text in a click-to-reveal link.
//! - `tts <args>` wraps the text in `[anki:tts lang=<args>]…[/anki:tts]`.
//! - `cloze` / `cloze-only` delegate to the cloze engine.
//! - An empty filter name (`{{text::F}}`) does nothing.
//! - The first unknown filter stops processing: it and every later filter are left unapplied
//!   and the text so far is output (Anki hands those to add-ons; Jade has none).
//!
//! `type` is special: it emits the `[[type:…]]` placeholder that card rendering (P02.09)
//! replaces with the input box. Filters applied before it are ignored, except the modifiers
//! `cloze`, `nc` (ignore combining characters) and `ci` (case-insensitive), which become
//! placeholder prefixes in that fixed order: `[[type:cloze:nc:ci:Field]]`. Filters after it
//! run on the placeholder.

use std::borrow::Cow;
use std::sync::LazyLock;

use regex::{Captures, Regex};

use super::RenderContext;
use crate::error::Result;
use crate::limits::MAX_RENDERED_BYTES;
use crate::text::{regex, strip_html_exact};

/// Field text and the filter state needed by `hint` (unique ids) and `cloze` (ordinal, side).
pub(super) struct FilterContext<'a> {
    pub(super) ctx: &'a RenderContext,
    /// Hints rendered so far on this side; makes every hint id in one render unique.
    pub(super) hint_count: u32,
}

/// Applies `filters` (application order) to `text` from field `field_name`.
pub(super) fn apply_filters(
    text: &str,
    filters: &[String],
    field_name: &str,
    fctx: &mut FilterContext<'_>,
) -> Result<String> {
    let (mut text, rest): (Cow<'_, str>, &[String]) = match filters.iter().position(|f| f == "type")
    {
        Some(pos) => (
            Cow::Owned(type_placeholder(&filters[..pos], field_name)),
            &filters[pos + 1..],
        ),
        None => (Cow::Borrowed(text), filters),
    };
    for filter in rest {
        match apply_filter(filter, &text, field_name, fctx)? {
            Some(Cow::Owned(out)) => text = Cow::Owned(out),
            Some(Cow::Borrowed(_)) => {}
            None => break,
        }
        // Too much already: the renderer refuses it, so stop growing it.
        if text.len() > MAX_RENDERED_BYTES {
            break;
        }
    }
    Ok(text.into_owned())
}

/// One filter; `None` if the filter is unknown.
fn apply_filter<'t>(
    filter: &str,
    text: &'t str,
    field_name: &str,
    fctx: &mut FilterContext<'_>,
) -> Result<Option<Cow<'t, str>>> {
    let ctx = fctx.ctx;
    Ok(Some(match filter {
        "" => Cow::Borrowed(text),
        "text" => strip_html_exact(text),
        "furigana" => furigana(text, Ruby::Furigana),
        "kana" => furigana(text, Ruby::Kana),
        "kanji" => furigana(text, Ruby::Kanji),
        "hint" => hint(text, field_name, fctx),
        "cloze" if ctx.answer_side => {
            Cow::Owned(crate::cloze::render_cloze_answer(text, ctx.card_ord)?)
        }
        "cloze" => Cow::Owned(crate::cloze::render_cloze_question(text, ctx.card_ord)?),
        // Question side: the active clozes' hints (`...` by default); answer side: their text.
        "cloze-only" => Cow::Owned(crate::cloze::reveal_cloze_text_only(
            text,
            ctx.card_ord,
            !ctx.answer_side,
        )),
        _ => match filter.strip_prefix("tts ") {
            Some(args) => Cow::Owned(format!("[anki:tts lang={args}]{text}[/anki:tts]")),
            None => return Ok(None),
        },
    }))
}

/// `[[type:<modifiers>Field]]`; only `cloze`, `nc`, `ci` among `before` matter.
fn type_placeholder(before: &[String], field_name: &str) -> String {
    let mut out = String::from("[[type:");
    for modifier in ["cloze", "nc", "ci"] {
        if before.iter().any(|f| f == modifier) {
            out.push_str(modifier);
            out.push(':');
        }
    }
    out.push_str(field_name);
    out.push_str("]]");
    out
}

#[derive(Clone, Copy)]
enum Ruby {
    Furigana,
    Kana,
    Kanji,
}

/// Anki's `FURIGANA` pattern: optional leading space, base (no space or `>`), `[reading]`.
static FURIGANA: LazyLock<Regex> = LazyLock::new(|| regex(r" ?([^ >]+?)\[(.+?)\]"));

fn furigana(text: &str, mode: Ruby) -> Cow<'_, str> {
    if !text.contains('[') {
        return Cow::Borrowed(text);
    }
    let text = text.replace("&nbsp;", " ");
    let out = FURIGANA.replace_all(&text, |caps: &Captures<'_>| {
        let base = caps.get(1).map_or("", |m| m.as_str());
        let reading = caps.get(2).map_or("", |m| m.as_str());
        if reading.starts_with("sound:") {
            return caps.get(0).map_or("", |m| m.as_str()).to_owned();
        }
        match mode {
            Ruby::Furigana => format!("<ruby><rb>{base}</rb><rt>{reading}</rt></ruby>"),
            Ruby::Kana => reading.to_owned(),
            Ruby::Kanji => base.to_owned(),
        }
    });
    Cow::Owned(out.into_owned())
}

/// Anki's hint markup. Blank text is left as is. The id is a stable hash of the field, text,
/// side and per-render hint number, so it is unique within a render (two hints of the same
/// field, or a question hint repeated by `{{FrontSide}}` next to an answer hint, never clash)
/// and identical across re-renders.
fn hint<'t>(text: &'t str, field_name: &str, fctx: &mut FilterContext<'_>) -> Cow<'t, str> {
    if text.trim().is_empty() {
        return Cow::Borrowed(text);
    }
    let n = fctx.hint_count;
    fctx.hint_count += 1;
    let side = if fctx.ctx.answer_side { "a" } else { "q" };
    let id = format!(
        "{:016x}",
        fnv1a(
            &[field_name.as_bytes(), text.as_bytes(), side.as_bytes()],
            n
        )
    );
    Cow::Owned(format!(
        r##"
<a class=hint href="#"
onclick="this.style.display='none';
document.getElementById('hint{id}').style.display='block';
return false;" draggable=false>
{field_name}</a>
<div id="hint{id}" class=hint style="display: none">{text}</div>
"##
    ))
}

/// 64-bit FNV-1a over `parts` (each followed by a 0xff separator) and `n`. Stable across
/// builds, unlike `DefaultHasher`.
fn fnv1a(parts: &[&[u8]], n: u32) -> u64 {
    const OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
    const PRIME: u64 = 0x0000_0100_0000_01b3;
    let mut hash = OFFSET;
    let bytes = parts
        .iter()
        .flat_map(|part| part.iter().copied().chain([0xff]))
        .chain(n.to_le_bytes());
    for byte in bytes {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(PRIME);
    }
    hash
}
