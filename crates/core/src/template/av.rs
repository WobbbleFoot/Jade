//! AV-tag extraction (ANALYSIS §14; Anki's card_rendering `extract_av_tags`).
//!
//! `[sound:file]` and `[anki:tts lang=xx …]text[/anki:tts]` are pulled out of rendered HTML,
//! in document order, into a playlist; each is replaced by the marker `[anki:play:<q|a>:<n>]`
//! that the card frame (P11.03, `card-frame/runtime.ts`) turns into a replay button.

use std::borrow::Cow;
use std::sync::LazyLock;

use regex::{Captures, Regex};

use super::AvTag;
use crate::text::{decode_entities, regex, strip_html_exact};

/// Group 1: sound filename. Group 2: tts arguments. Group 3: tts text.
static AV_TAGS: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"(?xs)
        \[sound:(.+?)\]
        |
        \[anki:tts([^\]]*)\](.*?)\[/anki:tts\]",
    )
});

/// `<br>` and block tags read as a pause, i.e. a space (Anki `HTML_LINEBREAK_TAGS`).
static TTS_LINEBREAKS: LazyLock<Regex> =
    LazyLock::new(|| regex(r"(?xsi)<\s*(?:br|/?div|/?p|/?li|/?h\d|/?tr|/?td|/?table)\b[^>]*>"));

/// Replaces AV tags with play markers for `side` (`'q'` or `'a'`) and returns the playlist.
pub(super) fn extract_av_tags(html: &str, side: char) -> (String, Vec<AvTag>) {
    let mut tags = Vec::new();
    let out = AV_TAGS.replace_all(html, |caps: &Captures<'_>| {
        tags.push(tag_from(caps));
        format!("[anki:play:{side}:{}]", tags.len() - 1)
    });
    (out.into_owned(), tags)
}

/// Removes AV tags (the answer side's `{{FrontSide}}` must not replay question audio).
pub(super) fn strip_av_tags(html: &str) -> Cow<'_, str> {
    AV_TAGS.replace_all(html, "")
}

fn tag_from(caps: &Captures<'_>) -> AvTag {
    if let Some(file) = caps.get(1) {
        return AvTag::Sound {
            filename: decode_entities(file.as_str()).into_owned(),
        };
    }
    let args = caps.get(2).map_or("", |m| m.as_str());
    let text = caps.get(3).map_or("", |m| m.as_str());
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
