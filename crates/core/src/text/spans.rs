//! Linear scanners for spans written `opener … closer` (`<!-- … -->`, `[latex] … [/latex]`).
//!
//! Each one finds what Anki's regex finds, but a regex reads to the end of the text for an opener
//! that never closes, once per later match. Here a kind of closer that was not found once is not
//! looked for again: no closer after one place means none after a later one.

use std::borrow::Cow;
use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;

use super::regex;

/// `text` with each span of `spans` (in order, disjoint) replaced by what `write` appends for it.
/// Borrowed if there is none.
pub(crate) fn replace_spans<'t, T>(
    text: &'t str,
    spans: impl Iterator<Item = (Range<usize>, T)>,
    mut write: impl FnMut(T, &mut String),
) -> Cow<'t, str> {
    let mut out = String::new();
    let mut copied = 0;
    let mut changed = false;
    for (span, found) in spans {
        if !changed {
            out.reserve(text.len());
            changed = true;
        }
        out.push_str(&text[copied..span.start]);
        write(found, &mut out);
        copied = span.end;
    }
    if !changed {
        return Cow::Borrowed(text);
    }
    out.push_str(&text[copied..]);
    Cow::Owned(out)
}

/// `text` after `word` (lowercase), compared as the `regex` crate's `(?i)` does: ASCII case, and
/// `ſ` (U+017F) for `s`. No word used here has a `k`, the other letter with a non-ASCII case.
pub(crate) fn strip_word<'t>(text: &'t str, word: &str) -> Option<&'t str> {
    let mut rest = text.chars();
    for expected in word.chars() {
        let c = match rest.next()? {
            '\u{17f}' => 's',
            c => c.to_ascii_lowercase(),
        };
        if c != expected {
            return None;
        }
    }
    Some(rest.as_str())
}

/// The first `lead` (exact) followed by `word` (any case) at or after byte `from`.
pub(crate) fn find_from(text: &str, from: usize, lead: &str, word: &str) -> Option<Range<usize>> {
    let mut at = from;
    loop {
        at += text.get(at..)?.find(lead)?;
        let tail = at + lead.len();
        if let Some(rest) = strip_word(&text[tail..], word) {
            return Some(at..text.len() - rest.len());
        }
        at = tail;
    }
}

/// Just after the first `c` at or after byte `from`.
fn after(text: &str, from: usize, c: char) -> Option<usize> {
    Some(from + text.get(from..)?.find(c)? + c.len_utf8())
}

/// Comments, `<style>`/`<script>` blocks and tags: Anki's `HTML` regex
/// (`rslib/src/text.rs:81-90`).
pub(super) fn html_spans(text: &str) -> impl Iterator<Item = (Range<usize>, ())> + '_ {
    let mut from = 0;
    // Comments, styles, scripts: whether one may still close.
    let mut closes = [true; 3];
    std::iter::from_fn(move || {
        let start = after(text, from, '<')? - 1;
        // Without a `>` nothing from here on can match.
        from = match html_block_end(text, start, &mut closes) {
            Some(end) => end,
            None => after(text, start, '>')?,
        };
        Some((start..from, ()))
    })
}

/// Where the comment, `<style…>` or `<script…>` block opened at `start` ends, if it closes.
fn html_block_end(text: &str, start: usize, closes: &mut [bool; 3]) -> Option<usize> {
    let tag = &text[start + 1..];
    let (kind, rest) = if let Some(rest) = tag.strip_prefix("!--") {
        (0, rest)
    } else if let Some(rest) = strip_word(tag, "style") {
        (1, rest)
    } else {
        (2, strip_word(tag, "script")?)
    };
    if !closes[kind] {
        return None;
    }
    let inside = text.len() - rest.len();
    let closer = match kind {
        0 => find_from(text, inside, "-->", ""),
        1 => find_from(text, after(text, inside, '>')?, "</", "style>"),
        _ => find_from(text, after(text, inside, '>')?, "</", "script>"),
    };
    closes[kind] = closer.is_some();
    closer.map(|found| found.end)
}

/// What Anki's `HTML_MEDIA_TAGS` (`rslib/src/text.rs`) looks for before and in a media tag.
static MEDIA_TAG: LazyLock<Regex> =
    LazyLock::new(|| regex(r"(?i)<(?:img|audio|video|object|source)\b"));
static PATH_ATTRIBUTE: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)\b(?:src|data)="));

/// The file name of a media tag and where the tag ends.
#[derive(Clone, Copy)]
struct Path {
    start: usize,
    end: usize,
    tag_end: usize,
}

/// The nearest quote of one kind.
#[derive(Clone, Copy)]
struct Quote {
    at: usize,
    /// The first `>` after it.
    tag_end: Option<usize>,
    /// What the pattern finds if it goes on just after it.
    found: Option<Path>,
}

/// The media tags of `text` and the file name in each: exactly the matches of Anki's
/// `HTML_MEDIA_TAGS`, in order.
///
/// After the tag's name the pattern skips single characters other than `>`, or whole quoted
/// texts, up to the first `src=` or `data=` with a usable value. It tries, at each place: that
/// attribute; one character; a quoted text. So what it finds from a place follows from what it
/// finds from later ones, and one pass from the end has the answer for every tag. A regex starts
/// again at each tag, and with quotes that don't pair up it reads to the end every time.
pub(super) fn media_tag_spans(
    text: &str,
) -> impl Iterator<Item = (Range<usize>, Range<usize>)> + '_ {
    let mut tags: Vec<(Range<usize>, Option<Path>)> = MEDIA_TAG
        .find_iter(text)
        .map(|tag| (tag.range(), None))
        .collect();
    if let Some(first) = tags.first().map(|(tag, _)| tag.end) {
        find_paths(text, first, &mut tags);
    }
    let mut from = 0;
    tags.into_iter().filter_map(move |(tag, path)| {
        let path = path.filter(|_| tag.start >= from)?;
        from = path.tag_end;
        Some((tag.start..path.tag_end, path.start..path.end))
    })
}

/// Fills in the path of each tag of `tags`, whose first one ends at `first`.
fn find_paths(text: &str, first: usize, tags: &mut [(Range<usize>, Option<Path>)]) {
    let attributes: Vec<Range<usize>> = PATH_ATTRIBUTE
        .find_iter(text)
        .map(|attribute| attribute.range())
        .collect();
    let mut attributes = attributes.into_iter().rev().peekable();
    let mut tags = tags
        .iter_mut()
        .rev()
        // Nothing follows a tag name at the very end.
        .skip_while(|(tag, _)| tag.end == text.len())
        .peekable();
    // Of the text after byte `i`: what the pattern finds from there, and the nearest `>`, quotes,
    // and space or `>`.
    let mut found: Option<Path> = None;
    let mut tag_end = None;
    let (mut double, mut single): (Option<Quote>, Option<Quote>) = (None, None);
    let mut bare_end = None;
    // The value of the attribute that is being passed.
    let mut value = None;
    let bytes = text.as_bytes();
    for i in (first..bytes.len()).rev() {
        let byte = bytes[i];
        let quote = match byte {
            b'"' => double,
            b'\'' => single,
            _ => None,
        }
        // Not empty.
        .filter(|closing| closing.at > i + 1);

        let after = found;
        let path = attributes
            .next_if(|a| a.start == i)
            .and_then(|_| value.take());
        // Another attribute may end just where that one started.
        if attributes.peek().is_some_and(|a| a.end == i) {
            let quoted = quote.and_then(|closing| {
                Some(Path {
                    start: i + 1,
                    end: closing.at,
                    tag_end: closing.tag_end? + 1,
                })
            });
            value = quoted.or_else(|| {
                // Up to a space or `>` after the first character, which may be a space itself:
                // the pattern's `[^ >]` is in verbose mode, where a space means nothing.
                let end = bare_end.filter(|_| byte != b'>')?;
                Some(Path {
                    start: i,
                    end,
                    tag_end: tag_end? + 1,
                })
            });
        }
        found = path
            .or(after.filter(|_| byte != b'>'))
            .or_else(|| quote?.found);
        if let Some((_, path)) = tags.next_if(|(tag, _)| tag.end == i) {
            *path = found;
        }

        match byte {
            b'"' | b'\'' => {
                let this = Some(Quote {
                    at: i,
                    tag_end,
                    found: after,
                });
                if byte == b'"' {
                    double = this;
                } else {
                    single = this;
                }
            }
            b'>' => (tag_end, bare_end) = (Some(i), Some(i)),
            b' ' => bare_end = Some(i),
            _ => {}
        }
    }
}
