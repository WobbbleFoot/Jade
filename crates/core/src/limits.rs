//! How deep and how large content from outside may get (IMPORT-LIMITS). The caps on the package
//! file itself (entries, sizes) are in `import_export/package/limits.rs`.
//!
//! Names, templates and searches are walked by recursive code (trees, serialising, dropping, the
//! UI), and a thread has 2 MiB of stack, so their nesting is limited where they come in. Trees
//! built from stored rows apply the same limit, so a collection that is already deeper still
//! opens.

/// Most levels of a deck name, a tag, template sections or search groups.
///
/// Anki has one such limit: adding a deck fails when more than 11 levels are missing
/// (`rslib/src/decks/addupdate.rs:150-167`). It never limits the total, so a hierarchy built step
/// by step, or a package holding every parent, can be deeper. 100 is far above both what Anki
/// adds at once and what real collections use, so their names never change; and unlike Anki's
/// rule it doesn't depend on the decks that exist, so importing a package twice gives the same
/// names.
pub(crate) const MAX_NESTING: usize = 100;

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
