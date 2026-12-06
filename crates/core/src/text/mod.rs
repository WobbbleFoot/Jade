//! HTML and text utilities (ANALYSIS §3.2, §15).
//!
//! Owner: templates (P02.01). Contract: master.
//!
//! The checksum/sort-field stripper (`strip_html_preserving_media_filenames`), `decode_entities`
//! and `html_to_text_line` reproduce Anki's rslib/src/text.rs byte for byte, because their
//! output is stored (`sfld`, `csum`) or compared against Anki's. The regexes below are copied
//! verbatim from there; the `regex` crate is the same engine Anki uses.

use std::borrow::Cow;
use std::sync::LazyLock;

use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use unicode_normalization::{UnicodeNormalization, is_nfc};

mod entities;
mod media_rewrite;
#[cfg(test)]
mod tests;

pub(crate) use media_rewrite::rewrite_media_refs;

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

/// Compiles a constant pattern (this module's, and the template filters').
#[allow(clippy::expect_used)]
pub(crate) fn regex(pattern: &str) -> Regex {
    // Invariant: only called with constant literals (here and in template/), each exercised by
    // unit tests, so compilation cannot fail at runtime.
    Regex::new(pattern).expect("constant regex compiles")
}

/// Comments, `<style>`/`<script>` blocks and tags (Anki `HTML`).
static HTML: LazyLock<Regex> = LazyLock::new(|| {
    regex(concat!(
        "(?si)",
        r"(<!--.*?-->)|(<style.*?>.*?</style>)|(<script.*?>.*?</script>)",
        r"|(<.*?>)",
    ))
});

/// `<br>` and block-level tags, opening or closing, with or without attributes.
static BLOCK_TAGS: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"(?xsi)
        </?
        (?:
            br|address|article|aside|blockquote|canvas|dd|div
            |dl|dt|fieldset|figcaption|figure|footer|form
            |h[1-6]|header|hr|li|main|nav|noscript|ol
            |output|p|pre|section|table|tbody|thead|tfoot|tr|td|th|ul|video
        )
        \b[^>]*>
        ",
    )
});

/// Media tags with their `src`/`data` filename in group 1, 2 or 3 (Anki `HTML_MEDIA_TAGS`).
static HTML_MEDIA_TAGS: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"(?xsi)
            # the start of the image, audio, object, or source tag
            <\b(?:img|audio|video|object|source)\b

            # any non-`>`, except inside `"` or `'`
            (?:
                [^>]
            |
                "[^"]+?"
            |
                '[^']+?'
            )+?

            # capture `src` or `data` attribute
            \b(?:src|data)\b=
            (?:
                    # 1: double-quoted filename
                    "
                    ([^"]+?)
                    "
                    [^>]*>
                |
                    # 2: single-quoted filename
                    '
                    ([^']+?)
                    '
                    [^>]*>
                |
                    # 3: unquoted filename
                    ([^ >]+?)
                    (?:
                        # then either a space and the rest
                        \x20[^>]*>
                        |
                        # or the tag immediately ends
                        >
                    )
            )
            "#,
    )
});

/// `[sound:fname]` (Anki `AV_TAGS`; videos use sound tags too).
static AV_TAGS: LazyLock<Regex> = LazyLock::new(|| regex(r"(?xs)\[sound:(.+?)\]"));

/// CSS `url()` with a double-quoted, single-quoted or bare argument in group 1, 2 or 3.
static CSS_URL: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"(?xi)
        \burl\(\s*
        (?:
            "([^"]*)"
        |
            '([^']*)'
        |
            ([^)"'\s]+)
        )
        \s*\)
        "#,
    )
});

/// Non-file references: remote, protocol-relative and inline (`data:`/`blob:`) URLs.
static NON_FILE_URL: LazyLock<Regex> =
    LazyLock::new(|| regex(r"(?i)^(?:(?:https?|ftp|file|data|blob):|//)"));

static PERSISTENT_HTML_SPACERS: LazyLock<Regex> =
    LazyLock::new(|| regex(r"(?i)<br\s*/?>|<div>|\n"));

static TYPE_TAG: LazyLock<Regex> = LazyLock::new(|| regex(r"\[\[type:[^]]+\]\]"));

static SOUND_TAG: LazyLock<Regex> = LazyLock::new(|| regex(r"\[sound:([^]]+)\]"));

/// Files a note type's CSS includes with a leading underscore (rslib text.rs:170-189, verbatim:
/// the single-quoted `.css` alternative does not need `@import`).
static UNDERSCORED_CSS_IMPORTS: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"(?xi)
            (?:@import\s+           # import statement with a bare
                "(_[^"]*.css)"      # double quoted
                |                   # or
                '(_[^']*.css)'      # single quoted css filename
            )
            |                       # or
            (?:url\(\s*             # a url function with a
                "(_[^"]+)"          # double quoted
                |                   # or
                '(_[^']+)'          # single quoted
                |                   # or
                (_.+?)              # unquoted filename
            \s*\))
    "#,
    )
});

/// Strings, sound tags and `src`/`data` values with a leading underscore in a card template
/// (rslib text.rs:191-207, verbatim).
static UNDERSCORED_REFERENCES: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"(?x)
                \[sound:(_[^]]+)\]  # a filename in a sound tag
            |                       # or
                "(_[^"]+)"          # a double quoted
            |                       # or
                '(_[^']+)'          # single quoted string
            |                       # or
                \b(?:src|data)      # a 'src' or 'data' attribute
                =                   # followed by
                (_[^ >]+)           # an unquoted value
    "#,
    )
});

/// Underscore files a note type's CSS references, in order (rslib text.rs:340-345).
pub(crate) fn extract_underscored_css_imports(css: &str) -> Vec<&str> {
    first_groups(&UNDERSCORED_CSS_IMPORTS, css)
}

/// Underscore files a card template references, in order (rslib text.rs:347-352).
pub(crate) fn extract_underscored_references(template: &str) -> Vec<&str> {
    first_groups(&UNDERSCORED_REFERENCES, template)
}

/// The first participating group of each match (each alternative above has exactly one).
fn first_groups<'a>(re: &Regex, text: &'a str) -> Vec<&'a str> {
    re.captures_iter(text)
        .filter_map(|caps| caps.iter().skip(1).flatten().next())
        .map(|m| m.as_str())
        .collect()
}

/// Applies `f` to `cow`, keeping the original (and its borrow) when `f` changes nothing.
fn map_cow<'a>(cow: Cow<'a, str>, f: impl FnOnce(&str) -> Cow<'_, str>) -> Cow<'a, str> {
    let changed = match f(&cow) {
        Cow::Owned(text) => Some(text),
        Cow::Borrowed(_) => None,
    };
    match changed {
        Some(text) => Cow::Owned(text),
        None => cow,
    }
}

/// `str::trim` that keeps a borrow when possible.
fn trim_cow(cow: Cow<'_, str>) -> Cow<'_, str> {
    match cow {
        Cow::Borrowed(text) => Cow::Borrowed(text.trim()),
        Cow::Owned(text) => {
            let trimmed = text.trim();
            if trimmed.len() == text.len() {
                Cow::Owned(text)
            } else {
                Cow::Owned(trimmed.to_owned())
            }
        }
    }
}

/// Removes tags (`<br>`/blocks → space) and decodes entities.
///
/// Comments and `<style>`/`<script>` blocks are removed with their content; media tags are
/// removed entirely. Entity decoding follows [`decode_entities`]. Parity-sensitive callers
/// (checksums, sort field) use [`strip_html_preserving_media_filenames`] instead, which, like
/// Anki, does not insert spaces.
pub fn strip_html(html: &str) -> Cow<'_, str> {
    map_cow(BLOCK_TAGS.replace_all(html, " "), strip_html_exact)
}

/// Anki's `strip_html`: tags, comments and `<style>`/`<script>` blocks removed without adding
/// spaces, then entities decoded. Used where output must match Anki byte for byte.
pub(crate) fn strip_html_exact(html: &str) -> Cow<'_, str> {
    map_cow(HTML.replace_all(html, ""), decode_entities)
}

/// Anki's `strip_html_preserving_entities`: like [`strip_html_exact`] but entities stay
/// encoded (MathJax inside clozes, P02.04).
pub(crate) fn strip_html_preserving_entities(html: &str) -> Cow<'_, str> {
    HTML.replace_all(html, "")
}

/// The `htmlescape` crate's `encode_attribute` (0.3.1), which Anki uses for `data-cloze` and
/// image-occlusion text: `"&'<>` become `&quot;`/`&amp;`/`&#x27;`/`&lt;`/`&gt;`, every other
/// char below U+0100 that is not an ASCII letter or digit becomes `&#xHH;` (uppercase hex),
/// and everything from U+0100 up is copied as is.
pub(crate) fn encode_attribute(text: &str) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(text.len() * 3);
    for c in text.chars() {
        match c {
            '"' => out.push_str("&quot;"),
            '&' => out.push_str("&amp;"),
            '\'' => out.push_str("&#x27;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c if c.is_ascii_alphanumeric() || u32::from(c) >= 0x100 => out.push(c),
            // Writing to a String cannot fail.
            c => {
                let _ = write!(out, "&#x{:02X};", u32::from(c));
            }
        }
    }
    out
}

/// Like `strip_html` but keeps media filenames (`img src`, `[sound:]`) — used for checksums.
///
/// Exactly Anki's stripper for `sfld`/`csum` (ANALYSIS §3.2): each media tag becomes
/// `" <filename> "`, other tags are removed **without** spacing, entities are decoded, and
/// `[sound:…]` tags are plain text so they stay as they are.
pub fn strip_html_preserving_media_filenames(html: &str) -> Cow<'_, str> {
    map_cow(
        HTML_MEDIA_TAGS.replace_all(html, r" ${1}${2}${3} "),
        strip_html_exact,
    )
}

/// Decodes HTML entities.
///
/// Anki parity (it uses the `htmlescape` crate): decoding is all-or-nothing. Entities must end
/// in `;`, named entities are the case-sensitive HTML 4 set, numeric ones are `&#123;` or
/// `&#x7B;`. If any entity is unknown or malformed the text is returned unchanged; otherwise
/// every U+00A0 (e.g. from `&nbsp;`) becomes a plain space.
pub fn decode_entities(text: &str) -> Cow<'_, str> {
    if !text.contains('&') {
        return Cow::Borrowed(text);
    }
    match decode_entities_strict(text) {
        Some(decoded) => Cow::Owned(decoded.replace('\u{a0}', " ")),
        None => Cow::Borrowed(text),
    }
}

/// The `htmlescape` 0.3.1 decoding state machine; `None` where it would return an error.
fn decode_entities_strict(text: &str) -> Option<String> {
    #[derive(Clone, Copy)]
    enum State {
        Normal,
        Entity,
        Named,
        Numeric,
        Dec,
        Hex,
    }

    let mut out = String::with_capacity(text.len());
    let mut buf = String::new();
    let mut state = State::Normal;
    for c in text.chars() {
        state = match state {
            State::Normal if c == '&' => State::Entity,
            State::Normal => {
                out.push(c);
                State::Normal
            }
            State::Entity if c == '#' => State::Numeric,
            State::Entity if c == ';' => return None,
            State::Entity | State::Named if c != ';' => {
                buf.push(c);
                State::Named
            }
            State::Entity | State::Named => {
                out.push(named_entity(&buf)?);
                buf.clear();
                State::Normal
            }
            State::Numeric if c.is_ascii_digit() => {
                buf.push(c);
                State::Dec
            }
            State::Numeric if c == 'x' => State::Hex,
            State::Dec | State::Hex if c == ';' => {
                let radix = if matches!(state, State::Dec) { 10 } else { 16 };
                out.push(numeric_entity(&buf, radix)?);
                buf.clear();
                State::Normal
            }
            State::Dec if c.is_ascii_digit() => {
                buf.push(c);
                State::Dec
            }
            State::Hex if c.is_ascii_hexdigit() => {
                buf.push(c);
                State::Hex
            }
            State::Numeric | State::Dec | State::Hex => return None,
        };
    }
    matches!(state, State::Normal).then_some(out)
}

fn named_entity(name: &str) -> Option<char> {
    let table = entities::NAMED_ENTITIES;
    table
        .binary_search_by(|(entity, _)| (*entity).cmp(name))
        .ok()
        .and_then(|idx| table.get(idx))
        .map(|&(_, c)| c)
}

fn numeric_entity(digits: &str, radix: u32) -> Option<char> {
    u32::from_str_radix(digits, radix)
        .ok()
        .and_then(char::from_u32)
}

/// NFC-normalises text.
pub fn normalize_to_nfc(text: &str) -> Cow<'_, str> {
    if is_nfc(text) {
        Cow::Borrowed(text)
    } else {
        Cow::Owned(text.nfc().collect())
    }
}

/// Field normalisation on save: NFC, ASCII control chars removed except `\n` and `\t`.
pub fn normalize_field(text: &str) -> Cow<'_, str> {
    map_cow(remove_invalid_field_chars(text), normalize_to_nfc)
}

/// The control-character half of [`normalize_field`], for when the collection's
/// "normalise note text" option is off (Anki `normalize_field(_, false)`).
pub(crate) fn remove_invalid_field_chars(text: &str) -> Cow<'_, str> {
    fn invalid(c: char) -> bool {
        c.is_ascii_control() && c != '\n' && c != '\t'
    }
    if text.contains(invalid) {
        Cow::Owned(text.replace(invalid, ""))
    } else {
        Cow::Borrowed(text)
    }
}

/// Media files referenced from HTML.
///
/// Finds `<img|audio|video|object|source>` `src`/`data` attributes (Anki's matcher), CSS
/// `url()` and `[sound:]` tags, in document order (duplicates kept). Names are
/// entity-decoded. Remote (`http(s)://`, `//…`) and inline (`data:`) URLs are skipped.
pub fn extract_media_refs(html: &str) -> Vec<MediaRef> {
    locate_media_refs(html)
        .into_iter()
        .map(|found| found.media)
        .collect()
}

/// The pattern that found a media reference.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum RefPattern {
    Tag,
    CssUrl,
    Sound,
}

impl RefPattern {
    const ALL: [Self; 3] = [Self::Tag, Self::CssUrl, Self::Sound];

    fn regex(self) -> &'static Regex {
        match self {
            Self::Tag => &HTML_MEDIA_TAGS,
            Self::CssUrl => &CSS_URL,
            Self::Sound => &AV_TAGS,
        }
    }

    fn kind(self) -> MediaRefKind {
        match self {
            Self::Sound => MediaRefKind::Sound,
            Self::Tag | Self::CssUrl => MediaRefKind::Html,
        }
    }
}

/// A media reference and where it sits in the HTML: the pattern's whole match and the capture
/// holding the name.
#[derive(Debug)]
struct LocatedRef {
    whole: std::ops::Range<usize>,
    name: std::ops::Range<usize>,
    pattern: RefPattern,
    media: MediaRef,
}

/// [`extract_media_refs`] with positions: one scan of `html` per pattern, in document order.
fn locate_media_refs(html: &str) -> Vec<LocatedRef> {
    #[cfg(test)]
    scan_budget::spend(html.len());
    let mut found = Vec::new();
    for pattern in RefPattern::ALL {
        for caps in pattern.regex().captures_iter(html) {
            if let (Some(whole), Some(name)) = (caps.get(0), first_group(&caps))
                && let Some(fname) = media_filename(name.as_str())
            {
                found.push(LocatedRef {
                    whole: whole.range(),
                    name: name.range(),
                    pattern,
                    media: MediaRef {
                        fname,
                        kind: pattern.kind(),
                    },
                });
            }
        }
    }
    // Stable sort: equal starts cannot occur across patterns, so order is by position.
    found.sort_by_key(|found| found.whole.start);
    found
}

/// The first participating capture group.
fn first_group<'t>(caps: &Captures<'t>) -> Option<regex::Match<'t>> {
    caps.iter().skip(1).flatten().next()
}

/// Decodes a captured reference into a local filename, or `None` if it isn't one.
fn media_filename(raw: &str) -> Option<String> {
    let decoded = decode_entities(raw);
    let name = decoded.trim();
    // Bare captures may still carry quotes, e.g. `url(&quot;a.png&quot;)` or `src=""`.
    let name = ['"', '\'']
        .iter()
        .find_map(|q| name.strip_prefix(*q).and_then(|n| n.strip_suffix(*q)))
        .unwrap_or(name)
        .trim();
    if name.is_empty() || name.starts_with(['"', '\'']) || NON_FILE_URL.is_match(name) {
        None
    } else {
        Some(name.to_owned())
    }
}

/// One-line plain text for browser cells.
///
/// Anki's `html_to_text_line(html, preserve_media_filenames = true)`: `<br>`, `<div>` and
/// newlines become spaces, `[[type:…]]` is dropped, `[sound:x]` becomes `x`, media tags become
/// their filenames, other tags are stripped, entities decoded and the result trimmed.
pub fn html_to_text_line(html: &str) -> Cow<'_, str> {
    let text = PERSISTENT_HTML_SPACERS.replace_all(html, " ");
    let text = map_cow(text, |s| TYPE_TAG.replace_all(s, ""));
    let text = map_cow(text, |s| SOUND_TAG.replace_all(s, "$1"));
    let text = map_cow(text, strip_html_preserving_media_filenames);
    trim_cow(text)
}

/// SHA-1 of already-stripped text, first 4 bytes as a big-endian u32 (ANALYSIS §3.2).
/// Callers holding the raw field use [`crate::notes::field_checksum`].
pub(crate) fn checksum_of_stripped(stripped: &str) -> u32 {
    let digest = Sha1::digest(stripped.as_bytes());
    let mut prefix = [0u8; 4];
    // A SHA-1 digest is always 20 bytes, so the first four exist.
    prefix.copy_from_slice(&digest[..4]);
    u32::from_be_bytes(prefix)
}

/// Test-only work bound for media-reference scanning: while a [`scan_budget::limit`] guard
/// lives, every scan of HTML for media references on this thread spends the bytes it scans,
/// and every search for a name inside a reference spends the bytes it compares; work past the
/// budget panics. A test proves a rewrite is linear in the field size without timing it.
#[cfg(test)]
pub(crate) mod scan_budget {
    use std::cell::Cell;

    thread_local! {
        static LEFT: Cell<Option<usize>> = const { Cell::new(None) };
    }

    /// Removes the budget when dropped.
    pub(crate) struct Guard(());

    impl Drop for Guard {
        fn drop(&mut self) {
            LEFT.with(|left| left.set(None));
        }
    }

    #[must_use]
    pub(crate) fn limit(bytes: usize) -> Guard {
        LEFT.with(|left| left.set(Some(bytes)));
        Guard(())
    }

    pub(super) fn spend(bytes: usize) {
        LEFT.with(|left| {
            if let Some(budget) = left.get() {
                let Some(rest) = budget.checked_sub(bytes) else {
                    left.set(None);
                    panic!("media reference scanning went over its budget");
                };
                left.set(Some(rest));
            }
        });
    }
}
