//! AV-tag extraction (ANALYSIS §14; Anki's card_rendering `extract_av_tags`).
//!
//! `[sound:file]` and `[anki:tts lang=xx …]text[/anki:tts]` are pulled out of rendered HTML,
//! in document order, into a playlist; each is replaced by the marker `[anki:play:<q|a>:<n>]`
//! that the card frame (P11.03, `card-frame/runtime.ts`) turns into a replay button.

use std::borrow::Cow;
use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;

use super::AvTag;
use crate::text::spans::replace_spans;
use crate::text::{decode_entities, regex, strip_html_exact};

/// An AV tag as written.
enum Found<'t> {
    Sound(&'t str),
    Tts { args: &'t str, text: &'t str },
}

/// The AV tags of `html`, in document order: `[sound:name]` and
/// `[anki:tts args]text[/anki:tts]`. One pass: once no `[/anki:tts]` follows, later openers are
/// text without looking again.
fn av_tags(html: &str) -> impl Iterator<Item = (Range<usize>, Found<'_>)> {
    let mut from = 0;
    let mut tts_closes = true;
    std::iter::from_fn(move || {
        loop {
            let start = from + html.get(from..)?.find('[')?;
            let rest = &html[start..];
            from = start + 1;
            if let Some(name) = rest.strip_prefix("[sound:") {
                // At least one character, which may be `]`.
                let first = name.chars().next()?.len_utf8();
                let len = first + name[first..].find(']')?;
                from = html.len() - name.len() + len + 1;
                return Some((start..from, Found::Sound(&name[..len])));
            }
            if tts_closes && let Some(tag) = rest.strip_prefix("[anki:tts") {
                let (args, content) = tag.split_once(']')?;
                if let Some((text, after)) = content.split_once("[/anki:tts]") {
                    from = html.len() - after.len();
                    return Some((start..from, Found::Tts { args, text }));
                }
                tts_closes = false;
            }
        }
    })
}

/// `<br>` and block tags read as a pause, i.e. a space (Anki `HTML_LINEBREAK_TAGS`).
static TTS_LINEBREAKS: LazyLock<Regex> =
    LazyLock::new(|| regex(r"(?xsi)<\s*(?:br|/?div|/?p|/?li|/?h\d|/?tr|/?td|/?table)\b[^>]*>"));

/// Replaces AV tags with play markers for `side` (`'q'` or `'a'`) and returns the playlist.
pub(super) fn extract_av_tags(html: &str, side: char) -> (String, Vec<AvTag>) {
    let mut tags = Vec::new();
    let out = replace_spans(html, av_tags(html), |found, out| {
        out.push_str(&format!("[anki:play:{side}:{}]", tags.len()));
        tags.push(tag_from(&found));
    });
    (out.into_owned(), tags)
}

/// Removes AV tags (the answer side's `{{FrontSide}}` must not replay question audio).
pub(super) fn strip_av_tags(html: &str) -> Cow<'_, str> {
    replace_spans(html, av_tags(html), |_, _| {})
}

fn tag_from(found: &Found<'_>) -> AvTag {
    let (args, text) = match *found {
        Found::Sound(name) => {
            return AvTag::Sound {
                filename: decode_entities(name).into_owned(),
            };
        }
        Found::Tts { args, text } => (args, text),
    };
    let mut parts = args.split_ascii_whitespace();
    let first = parts.next().unwrap_or_default();
    let lang = first.strip_prefix("lang=").unwrap_or(first);
    let mut voices = Vec::new();
    let mut speed = 1.0_f32;
    let mut blank = DEFAULT_CLOZE_BLANK;
    for arg in parts {
        if let Some(list) = arg.strip_prefix("voices=") {
            voices = list
                .split(',')
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
                .collect();
        } else if let Some(value) = arg.strip_prefix("speed=") {
            speed = value.parse().unwrap_or(1.0);
        } else if let Some(value) = arg.strip_prefix("cloze_blank=") {
            blank = value;
        }
    }
    AvTag::Tts {
        text: tts_text(text).replace(CLOZE_BLANK, blank),
        lang: tts_text(lang),
        voices,
        speed,
    }
}

/// The question-side cloze blank (`[...]`, no hint). A hint (`[hint]`) is spoken as is.
const CLOZE_BLANK: &str = "[...]";

/// What the blank is spoken as unless the tag sets `cloze_blank=` (Anki's English
/// `card-templates-blank`; the core has no locale, see the FIX-TTS report).
const DEFAULT_CLOZE_BLANK: &str = "blank";

/// Anki's `strip_html_for_tts`: line breaks → space, then strip tags and decode entities.
fn tts_text(html: &str) -> String {
    let spaced = TTS_LINEBREAKS.replace_all(html, " ");
    strip_html_exact(&spaced).trim().to_owned()
}
