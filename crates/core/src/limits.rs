//! How deep and how large content from outside may get (IMPORT-LIMITS). The caps on the package
//! file itself (entries, sizes) are in `import_export/package/limits.rs`.
//!
//! Names, templates and searches are walked by recursive code (trees, serialising, dropping, the
//! UI), and a thread has 2 MiB of stack, so their nesting is limited where they come in. Trees
//! built from stored rows apply the same limit, so a collection that is already deeper still
//! opens.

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
