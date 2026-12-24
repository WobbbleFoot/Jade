//! Rewriting references to renamed media files (ANALYSIS §15): `.apkg` import, the `.colpkg`
//! device fallback and Check Media share this one rule.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use super::{LocatedRef, RefPattern, locate_media_refs, media_filename, normalize_to_nfc};

/// Occurrences of the old name checked per written form inside one reference. A name capture
/// decodes to the name, so the name rarely appears in it more than once; each check re-reads
/// the whole reference, and padding such as `&#xa0;` (an `a` that decodes to a trimmed space)
/// could otherwise make one reference cost its length squared. A reference whose name hides
/// behind more false occurrences than this is left as it is.
const MAX_TRIES_PER_FORM: usize = 8;

/// Longest capture replaced whole when the name is spelled another way in it (`it&#39;s.png`).
/// A 120-byte name takes less, whatever its spelling.
const MAX_RESPELLED: usize = 2_000;

/// Rounds of "drop the edits that changed how a neighbour reads, check again". One round is
/// the rule; a second is needed only when dropping an edit uncovers another clash. Past this,
/// the field is left as it is (fail closed).
const MAX_ROUNDS: usize = 4;

/// One reference's rename: `range` of the original field becomes `to`, so that reference
/// `index` reads `name`.
struct Edit<'a> {
    index: usize,
    range: Range<usize>,
    to: String,
    name: &'a str,
}

/// Escapes a filename the way it appears inside an HTML attribute.
fn html_escape(name: &str) -> String {
    name.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Rewrites references to renamed media in one field. Only whole references change: an
/// `<img src>`, `[sound:]` or CSS `url()` whose name is a key of `renamed` (Anki
/// `replace_media_refs`, anki-ref `rslib/src/text.rs:315-338`, plus CSS `url()`, A-Q12). Text
/// that merely contains the name, or a longer name containing it (`con .png` inside
/// `falcon .png`), is left alone. Every rewrite is decided against the original field, so a new
/// name that is another file's old name is not renamed twice. `None` if nothing changed.
///
/// The work is linear in the field (fields are untrusted package input): one scan finds the
/// references, each reference is checked inside its own match (a bounded number of times), and
/// one more scan confirms that the result holds exactly the expected references, each where it
/// should be. A rename whose new name changes how a neighbouring reference reads is dropped and
/// the rest are checked again; the safe renames stay (Check Media has already renamed the
/// files on disk, so a dropped rename leaves that one reference pointing at the old name).
pub(crate) fn rewrite_media_refs(field: &str, renamed: &HashMap<String, String>) -> Option<String> {
    if renamed.is_empty() {
        return None;
    }
    let refs = locate_media_refs(field);
    let mut edits: Vec<Edit<'_>> = refs
        .iter()
        .enumerate()
        .filter_map(|(index, found)| {
            let fname = &found.media.fname;
            let name = renamed.get(fname).or_else(|| match found.pattern {
                // A sound's name is read as it is; the others are URLs.
                RefPattern::Sound => None,
                _ => renamed.get(&percent_decoded(fname)?),
            })?;
            let (range, to) = whole_reference_edit(field, found, name)?;
            Some(Edit {
                index,
                range,
                to,
                name,
            })
        })
        .collect();
    // References are ordered by where their whole match starts, not by where their name sits
    // (a `url()` inside an `<img style>` names a file before the tag's `src` does): order the
    // edits by position. Matches of different patterns can overlap; the first edit wins.
    edits.sort_by_key(|edit| edit.range.start);
    edits.dedup_by(|later, kept| later.range.start < kept.range.end);
    for _ in 0..MAX_ROUNDS {
        if edits.is_empty() {
            return None;
        }
        let (out, placed) = apply(field, &edits);
        let clashes = unexpected_spans(&refs, &edits, &placed, &out);
        if clashes.is_empty() {
            return (out != field).then_some(out);
        }
        let before = edits.len();
        edits = edits
            .into_iter()
            .zip(&placed)
            .filter(|(_, at)| !overlaps_any(at, &clashes))
            .map(|(edit, _)| edit)
            .collect();
        if edits.len() == before {
            // A clash no edit touches: nothing to attribute it to.
            return None;
        }
    }
    None
}

/// The file the page opens for `name` in an image, video or CSS reference, if that is another name:
/// what stands before a `?` or `#`, percent-decoded and with split accents joined, as the media
/// address does it (`filename_from_path` in the app's `protocols/media.rs`). Not for a sound,
/// whose name is read as it is.
pub(crate) fn opened_name(name: &str) -> Option<String> {
    let path = name.split(['?', '#']).next().unwrap_or(name);
    let decoded = percent_decoded(path);
    let opened = normalize_to_nfc(decoded.as_deref().unwrap_or(path));
    (opened != name).then(|| opened.into_owned())
}

/// `name` with its `%20` and the like decoded, as the media address does it (`percent_decode` in
/// the app's `protocols/http_util.rs`): a `%` that starts no code stays. `None` if it has no `%`,
/// or if what comes out is no text.
fn percent_decoded(name: &str) -> Option<String> {
    let (start, coded) = name.split_once('%')?;
    let digit = |byte: u8| char::from(byte).to_digit(16);
    let mut out = start.as_bytes().to_vec();
    for part in coded.split('%') {
        let byte = match part.as_bytes() {
            [a, b, ..] => digit(*a).zip(digit(*b)).map(|(a, b)| a * 16 + b),
            _ => None,
        };
        match byte.and_then(|byte| u8::try_from(byte).ok()) {
            Some(byte) => {
                out.push(byte);
                out.extend_from_slice(&part.as_bytes()[2..]);
            }
            None => {
                out.push(b'%');
                out.extend_from_slice(part.as_bytes());
            }
        }
    }
    String::from_utf8(out).ok()
}

/// The field with `edits` (sorted, disjoint) applied, and where each replacement landed.
fn apply(field: &str, edits: &[Edit<'_>]) -> (String, Vec<Range<usize>>) {
    let mut out = String::with_capacity(field.len());
    let mut placed = Vec::with_capacity(edits.len());
    let mut copied = 0;
    for edit in edits {
        out.push_str(&field[copied..edit.range.start]);
        let start = out.len();
        out.push_str(&edit.to);
        placed.push(start..out.len());
        copied = edit.range.end;
    }
    out.push_str(&field[copied..]);
    (out, placed)
}

/// Spans of `out` where the references differ from the expected ones: every reference of
/// `refs`, moved by the edits before it and naming its edit's new name if it has one. A
/// reference found in `out` but not expected gives its own span; an expected one not found
/// gives the span it should have had. Merged, sorted and disjoint.
fn unexpected_spans(
    refs: &[LocatedRef],
    edits: &[Edit<'_>],
    placed: &[Range<usize>],
    out: &str,
) -> Vec<Range<usize>> {
    // Where position `at` of the field is in `out`.
    let moved = |at: usize| match edits.partition_point(|edit| edit.range.end <= at) {
        0 => at,
        n => at - edits[n - 1].range.end + placed[n - 1].end,
    };
    let names: HashMap<usize, &str> = edits.iter().map(|edit| (edit.index, edit.name)).collect();
    let expected: HashSet<(usize, usize, RefPattern, &str)> = refs
        .iter()
        .enumerate()
        .map(|(index, found)| {
            let name = names.get(&index).copied().unwrap_or(&found.media.fname);
            (
                moved(found.whole.start),
                moved(found.whole.end),
                found.pattern,
                name,
            )
        })
        .collect();
    let after = locate_media_refs(out);
    let mut seen = HashSet::new();
    let mut spans = Vec::new();
    for found in &after {
        let key = (
            found.whole.start,
            found.whole.end,
            found.pattern,
            found.media.fname.as_str(),
        );
        if expected.contains(&key) {
            seen.insert(key);
        } else {
            spans.push(found.whole.clone());
        }
    }
    spans.extend(
        expected
            .iter()
            .filter(|key| !seen.contains(*key))
            .map(|key| key.0..key.1),
    );
    spans.sort_by_key(|span| span.start);
    let mut merged: Vec<Range<usize>> = Vec::with_capacity(spans.len());
    for span in spans {
        match merged.last_mut() {
            Some(last) if span.start < last.end => last.end = last.end.max(span.end),
            _ => merged.push(span),
        }
    }
    merged
}

/// Whether `range` shares a byte with any of `spans` (sorted, disjoint).
fn overlaps_any(range: &Range<usize>, spans: &[Range<usize>]) -> bool {
    let first = spans.partition_point(|span| span.end <= range.start);
    spans.get(first).is_some_and(|span| span.start < range.end)
}

/// The edit that turns reference `found` into one naming `new`: an occurrence of its old name
/// (as written, or HTML-escaped) inside its name capture, replaced; the whole capture if the name
/// is spelled another way in it. `None` if none of the first
/// [`MAX_TRIES_PER_FORM`] occurrences leaves exactly one reference of the same pattern,
/// spanning the whole match, naming `new`.
fn whole_reference_edit(
    field: &str,
    found: &LocatedRef,
    new: &str,
) -> Option<(Range<usize>, String)> {
    let old = found.media.fname.as_str();
    let capture = &field[found.name.clone()];
    let mut forms = vec![(old.to_owned(), new.to_owned())];
    let escaped = (html_escape(old), html_escape(new));
    if escaped.0 != old {
        forms.push(escaped);
    }
    if capture.len() <= MAX_RESPELLED && forms.iter().all(|(from, _)| !capture.contains(from)) {
        let to = html_escape(new).replace('\'', "&#39;");
        return reads_as_one_reference(field, found, &to, new).then(|| (found.name.clone(), to));
    }
    for (from, to) in forms {
        // One linear search per form (std's two-way matcher). It skips occurrences that
        // overlap an earlier one; a capture that decodes to the name has none that matter.
        #[cfg(test)]
        super::scan_budget::spend(capture.len() + from.len());
        for (at, _) in capture
            .match_indices(from.as_str())
            .take(MAX_TRIES_PER_FORM)
        {
            let candidate = format!("{}{to}{}", &capture[..at], &capture[at + from.len()..]);
            if reads_as_one_reference(field, found, &candidate, new) {
                let start = found.name.start + at;
                return Some((start..start + from.len(), to));
            }
        }
    }
    None
}

/// Whether `found`'s own match, with its name capture replaced by `capture`, is still exactly
/// one match of the same pattern over all of it, with that capture as its name, reading `new`.
fn reads_as_one_reference(field: &str, found: &LocatedRef, capture: &str, new: &str) -> bool {
    let before = &field[found.whole.start..found.name.start];
    let after = &field[found.name.end..found.whole.end];
    let whole = format!("{before}{capture}{after}");
    #[cfg(test)]
    super::scan_budget::spend(whole.len());
    let Some((matched, name)) = found.pattern.matches(&whole).next() else {
        return false;
    };
    matched == (0..whole.len())
        && name == (before.len()..before.len() + capture.len())
        && media_filename(&whole[name]).as_deref() == Some(new)
}
