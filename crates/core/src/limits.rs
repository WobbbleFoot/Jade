//! How deep and how large content from outside may get (IMPORT-LIMITS). The caps on the package
//! file itself (entries, sizes) are in `import_export/package/limits.rs`.
//!
//! Names, templates and searches are walked by recursive code (trees, serialising, dropping, the
//! UI), and a thread has 2 MiB of stack, so their nesting is limited where they come in. Trees
//! built from stored rows apply the same limit, so a collection that is already deeper still
//! opens.

use std::borrow::Cow;

use unicode_normalization::char::is_combining_mark;

use crate::error::{AppError, Result};

/// Most levels of a deck name, a tag, template sections or search groups.
///
/// The depth of Anki's deck tree (`rslib/src/decks/tree.rs:36-38`: its message format can't carry
/// 100 levels, and it has met collections that have them). Anki keeps a deeper name but shows the
/// deck next to its parent and leaves it out of the parent's counts, so with the same limit every
/// name Jade keeps nests and counts the same way in both. It is far above what real collections
/// use. Anki's other limit is on adding a deck: at most 11 levels may be missing
/// (`rslib/src/decks/addupdate.rs:150-167`). That one depends on the decks that exist, so here
/// importing a package twice would give other names. Anki has no limit for the other three.
pub(crate) const MAX_NESTING: usize = 99;

/// Most bytes one side of a card may render to. A field can be repeated by its template and by
/// nested clozes, so the output isn't bounded by what is stored. Anki has no such limit.
pub(crate) const MAX_RENDERED_BYTES: usize = 32 * 1024 * 1024;

/// Most characters of a deck, tag, note type, field, card template or preset name, all levels
/// together (NAME-CAP). The lists the app starts with hold every name, so one of 100 MB, which
/// compresses to nothing in a package, would make it unusable. Anki has no such limit.
///
/// A command refuses a longer name ([`check_name_length`]), an import shortens it ([`cut_name`]),
/// and what is already stored (or synced) longer is shown shortened ([`shown_name`]).
pub(crate) const MAX_NAME_CHARS: usize = 1_000;

/// Characters a shortened name keeps. With its mark that leaves room below [`MAX_NAME_CHARS`] for
/// the `+` or `_` a name clash adds.
const CUT_NAME_CHARS: usize = 950;
/// Hex digits of the full name's hash at the end of a shortened name.
const CUT_NAME_HASH: usize = 16;
/// Most characters a cut moves back to keep an accent or an emoji whole.
const MAX_CLUSTER: usize = 32;

/// Clashes on one name that get another mark, as in Anki; a later one gets an id or a number, so
/// a file full of one name costs neither quadratic time nor ever longer names.
pub(crate) const MAX_NAME_MARKS: usize = 20;

/// Whether `name` has more than [`MAX_NAME_CHARS`] characters.
pub(crate) fn is_long_name(name: &str) -> bool {
    name.len() > MAX_NAME_CHARS && name.chars().nth(MAX_NAME_CHARS).is_some()
}

/// A name past the limit as its start, `…` and a hash of all of it; `None` within the limit.
/// Always the same for the same name, so importing again finds what the first import made, and
/// different for names that differ only past the limit.
pub(crate) fn cut_name(name: &str) -> Option<String> {
    if !is_long_name(name) {
        return None;
    }
    let head: Vec<(usize, char)> = name.char_indices().take(CUT_NAME_CHARS + 1).collect();
    let joined = |i: usize| match (head.get(i - 1), head.get(i)) {
        (Some((_, before)), Some((_, c))) => {
            is_combining_mark(*c)
                || matches!(c, '\u{200d}' | '\u{fe00}'..='\u{fe0f}' | '\u{1f3fb}'..='\u{1f3ff}')
                || *before == '\u{200d}'
        }
        _ => false,
    };
    let cut = (CUT_NAME_CHARS - MAX_CLUSTER..=CUT_NAME_CHARS)
        .rev()
        .find(|&i| !joined(i))
        .unwrap_or(CUT_NAME_CHARS);
    let end = head.get(cut).map_or(name.len(), |(at, _)| *at);
    let hash = crate::media::sha1_hex(name.as_bytes());
    let hash = hash.get(..CUT_NAME_HASH).unwrap_or(&hash);
    Some(format!("{}…{hash}", name[..end].trim_end()))
}

/// `name` for a list or a tree in the UI, shortened if it is past the limit. Never store it: the
/// commands that take a name back look up the real one first (`stored_deck_name`,
/// `stored_tag_name`).
pub(crate) fn shown_name(name: &str) -> Cow<'_, str> {
    cut_name(name).map_or(Cow::Borrowed(name), Cow::Owned)
}

/// Whether `name` ends as [`cut_name`] ends one, so it may stand for a longer one.
pub(crate) fn may_be_cut(name: &str) -> bool {
    cut_mark(name).is_some()
}

/// The `…` and hash that [`cut_name`] ends a name with.
fn cut_mark(name: &str) -> Option<&str> {
    let mark = &name[name.rfind('…')?..];
    let hash = mark.trim_start_matches('…');
    (hash.len() == CUT_NAME_HASH && hash.bytes().all(|b| b.is_ascii_hexdigit())).then_some(mark)
}

/// Refuses a new `name` that ends in a shortened name's mark but stands for no stored name: a
/// shortened name whose start was edited. Storing it would lose the rest of the real name. A mark
/// that is part of `current`, the real name (an import stored it so), is like any other text.
pub(crate) fn check_cut_mark(name: &str, current: &str) -> Result<()> {
    match cut_mark(name) {
        Some(mark) if !current.contains(mark) => Err(AppError::invalid_input(
            "this is the shortened form of a longer name; enter the whole new name",
        )
        .with_details(serde_json::json!({ "reason": "nameShortened", "field": "name" }))),
        _ => Ok(()),
    }
}

/// Refuses a `name` past the limit that a command would store in place of `current`. A name that
/// is stored too long may stay or get shorter.
pub(crate) fn check_name_length(name: &str, current: Option<&str>) -> Result<()> {
    if !is_long_name(name) || current.is_some_and(|c| name.chars().count() <= c.chars().count()) {
        return Ok(());
    }
    Err(AppError::invalid_input(format!(
        "a name can have at most {MAX_NAME_CHARS} characters"
    ))
    .with_details(serde_json::json!({
        "reason": "nameTooLong", "field": "name", "limit": MAX_NAME_CHARS,
    })))
}

/// `name` with at most [`MAX_NESTING`] levels: the levels below the last one are joined to it with
/// `-`, so nothing of it is dropped. `None` if it is within the limit.
pub(crate) fn flatten_levels(name: &str, separator: &str) -> Option<String> {
    let (end, _) = name.match_indices(separator).nth(MAX_NESTING - 1)?;
    let (kept, deeper) = name.split_at(end);
    Some(format!("{kept}{}", deeper.replace(separator, "-")))
}

#[cfg(test)]
#[path = "limits_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "limits_name_tests.rs"]
mod name_tests;
