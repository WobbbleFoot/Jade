//! Media paths in card HTML, encoded for the web view (Anki `encode_iri_paths`).

use std::borrow::Cow;
use std::fmt::Write as _;
use std::ops::Range;

use super::spans::{replace_spans, strip_word};

/// Tags whose `src` or `data` names a media file (Anki `HTML_MEDIA_TAGS`).
const MEDIA_TAGS: [&str; 5] = ["img", "audio", "video", "object", "source"];

/// Card HTML with the local media paths of its tags percent-encoded for the web view: Anki's
/// `encode_iri_paths` (`rslib/src/text.rs:546-600`), which every surface that shows a card
/// applies (`qt/aqt/main.py:640-643`). Fields keep the plain name.
///
/// Attributes are read as a browser reads them, in one pass, instead of with Anki's pattern.
/// Three differences, each a name that would otherwise not show or a text that would change: the
/// `#` of a character reference (`&#39;`) stays, so does the same text elsewhere in the tag (a
/// description), and the tag's own `src` counts also after a `data-src`.
///
/// Scripts that build tags pass through here as in Anki, so nothing more may be encoded: a `%`
/// is an operator there. The media protocol takes a `%` that starts no escape as written.
pub(crate) fn encode_media_paths(html: &str) -> Cow<'_, str> {
    replace_spans(html, unencoded_paths(html), encode)
}

/// The attribute values of `html` that [`encode`] changes, in order.
fn unencoded_paths(html: &str) -> impl Iterator<Item = (Range<usize>, &str)> {
    let mut at = 0;
    // Whether `at` is inside a media tag, between two attributes.
    let mut in_tag = false;
    // Whether the tag has had an attribute that Anki's pattern matches: it stops at the first.
    let mut had_path = false;
    std::iter::from_fn(move || {
        loop {
            if !in_tag {
                at += html.get(at..)?.find('<')? + 1;
                let Some(rest) = MEDIA_TAGS.iter().find_map(|t| strip_word(&html[at..], t)) else {
                    continue;
                };
                if !rest.starts_with(|c: char| c.is_ascii_whitespace() || c == '/') {
                    continue;
                }
                at = html.len() - rest.len();
                in_tag = true;
                had_path = false;
            }
            let Some(attribute) = next_attribute(html, at)? else {
                in_tag = false;
                continue;
            };
            at = attribute.end;
            let names_a_file = match attribute.name {
                Name::Path => true,
                Name::CustomPath => !had_path,
                Name::Other => continue,
            };
            had_path = true;
            let path = &html[attribute.value.clone()];
            if names_a_file && !is_remote(path) && needs_encoding(path) {
                return Some((attribute.value, path));
            }
        }
    })
}

enum Name {
    /// `src` or `data`.
    Path,
    /// A name that ends in one of them as a word, such as `data-src`, which a script may read.
    CustomPath,
    Other,
}

/// What Anki's `\b(?:src|data)\b=` makes of an attribute name.
fn kind_of(name: &str) -> Name {
    let before = ["src", "data"].iter().find_map(|word| {
        let (before, last) = name.split_at_checked(name.len().checked_sub(word.len())?)?;
        last.eq_ignore_ascii_case(word).then_some(before)
    });
    match before.map(|before| before.chars().next_back()) {
        Some(None) => Name::Path,
        Some(Some(c)) if !c.is_alphanumeric() && c != '_' => Name::CustomPath,
        _ => Name::Other,
    }
}

struct Attribute {
    /// [`Name::Other`] if it has no value.
    name: Name,
    value: Range<usize>,
    /// Just after the value and its closing quote.
    end: usize,
}

/// The attribute of a tag at or after byte `at`. `Some(None)` at the tag's `>`; `None` if the
/// tag never ends.
fn next_attribute(html: &str, at: usize) -> Option<Option<Attribute>> {
    let skip_space = |at: usize| {
        let rest = html.get(at..)?;
        Some(at + rest.find(|c: char| !c.is_ascii_whitespace())?)
    };
    let rest = html.get(at..)?;
    let start = at + rest.find(|c: char| !c.is_ascii_whitespace() && c != '/')?;
    if html[start..].starts_with('>') {
        return Some(None);
    }
    let in_name = |c: char| !c.is_ascii_whitespace() && !matches!(c, '/' | '>' | '=');
    let first = html[start..].chars().next()?.len_utf8();
    let name_end = start + first + html[start + first..].find(|c: char| !in_name(c))?;
    let name = &html[start..name_end];
    let equals = skip_space(name_end)?;
    if !html[equals..].starts_with('=') {
        return Some(Some(Attribute {
            name: Name::Other,
            value: name_end..name_end,
            end: name_end,
        }));
    }
    let open = skip_space(equals + 1)?;
    let quote = html[open..]
        .chars()
        .next()
        .filter(|c| matches!(c, '"' | '\''));
    let (value, end) = match quote {
        Some(quote) => {
            let close = open + 1 + html[open + 1..].find(quote)?;
            (open + 1..close, close + 1)
        }
        None => {
            let close = open + html[open..].find(|c: char| c.is_ascii_whitespace() || c == '>')?;
            (open..close, close)
        }
    };
    Some(Some(Attribute {
        name: kind_of(name),
        value,
        end,
    }))
}

/// Anki's `REMOTE_FILENAME`: `(?i)^https?://`.
fn is_remote(path: &str) -> bool {
    ["http://", "https://"]
        .iter()
        .any(|scheme| strip_word(path, scheme).is_some())
}

/// Whether the ASCII byte at `i` is encoded. Anki's `FRAGMENT_QUERY_UNION`, except the `#` of a
/// character reference. Other characters stay: the web view encodes them itself.
fn is_encoded(path: &[u8], i: usize) -> bool {
    match path[i] {
        b' ' | b'"' | b'<' | b'>' | b'`' => true,
        b'#' => !(i > 0 && path[i - 1] == b'&' && is_numeric_reference(&path[i + 1..])),
        c => c.is_ascii_control(),
    }
}

/// Whether `rest` completes the character reference that `&#` starts.
fn is_numeric_reference(rest: &[u8]) -> bool {
    match rest {
        [b'x' | b'X', digit, ..] => digit.is_ascii_hexdigit(),
        [digit, ..] => digit.is_ascii_digit(),
        [] => false,
    }
}

fn needs_encoding(path: &str) -> bool {
    let bytes = path.as_bytes();
    // An embedded picture (`data:`) is a long value with nothing to encode: rule out whole blocks
    // first, without a branch per byte.
    const MAY_NEED: [u8; 6] = [b'"', b'#', b'<', b'>', b'`', 0x7f];
    let may_need = |&b: &u8| {
        MAY_NEED
            .iter()
            .fold(b <= b' ', |found, &c| found | (b == c))
    };
    let block = 64;
    bytes.chunks(block).enumerate().any(|(n, chunk)| {
        chunk.iter().fold(false, |found, b| found | may_need(b))
            && (n * block..n * block + chunk.len()).any(|i| is_encoded(bytes, i))
    })
}

fn encode(path: &str, out: &mut String) {
    for (i, c) in path.char_indices() {
        if is_encoded(path.as_bytes(), i) {
            let _ = write!(out, "%{:02X}", u32::from(c)); // Writing to a String cannot fail.
        } else {
            out.push(c);
        }
    }
}
