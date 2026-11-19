//! HTML and text utilities (ANALYSIS §3.2, §15).
//!
//! Owner: templates (P02.01). Contract: master. Infallible helpers carry `STUB` placeholders
//! (identity-ish behaviour) until P02.01 lands; do not rely on their output before then.

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

/// Kinds of media references found in HTML.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MediaRefKind {
    /// `<img src>`, `<source src>`, `<object data>`, CSS `url()`.
    Html,
    /// `[sound:file]`.
    Sound,
}

/// A media filename referenced from field or template HTML.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct MediaRef {
    /// Decoded filename.
    pub fname: String,
    pub kind: MediaRefKind,
}

/// Removes tags (`<br>`/blocks → space) and decodes entities.
pub fn strip_html(html: &str) -> Cow<'_, str> {
    Cow::Borrowed(html) // STUB(P02.01)
}

/// Like `strip_html` but keeps media filenames (`img src`, `[sound:]`) — used for checksums.
pub fn strip_html_preserving_media_filenames(html: &str) -> Cow<'_, str> {
    Cow::Borrowed(html) // STUB(P02.01)
}

/// Decodes HTML entities.
pub fn decode_entities(text: &str) -> Cow<'_, str> {
    Cow::Borrowed(text) // STUB(P02.01)
}

/// NFC-normalises text.
pub fn normalize_to_nfc(text: &str) -> Cow<'_, str> {
    Cow::Borrowed(text) // STUB(P02.01)
}

/// Field normalisation on save: NFC, ASCII control chars removed except `\n` and `\t`.
pub fn normalize_field(text: &str) -> Cow<'_, str> {
    Cow::Borrowed(text) // STUB(P02.01)
}

/// Media files referenced from HTML.
pub fn extract_media_refs(html: &str) -> Vec<MediaRef> {
    let _ = html;
    Vec::new() // STUB(P02.01)
}

/// One-line plain text for browser cells.
pub fn html_to_text_line(html: &str) -> Cow<'_, str> {
    Cow::Borrowed(html) // STUB(P02.01)
}
