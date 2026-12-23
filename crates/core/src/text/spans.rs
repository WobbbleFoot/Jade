//! Linear scanners for spans written `opener … closer` (`<!-- … -->`, `[latex] … [/latex]`).
//!
//! Each one finds what Anki's regex finds, but a regex reads to the end of the text for an opener
//! that never closes, once per later match. Here a kind of closer that was not found once is not
//! looked for again: no closer after one place means none after a later one.

use std::borrow::Cow;
use std::ops::Range;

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
