//! Tag registry internals, ported from Anki's `rslib/src/tags/{register,rename,reparent,remove,
//! tree}.rs` (ANALYSIS §2 "Tags", §3 `tags` table).
//!
//! Names are matched case-insensitively with Unicode case folding (`unicase`, the same folding
//! the SQLite collation uses) and component-wise on `::`, so `a` matches `A::b` but not `ab`.
//! Every write goes through `storage` row helpers; note rewrites keep `sfld`/`csum`, stamp
//! `mtime = now`, `usn = -1`.

use std::borrow::Cow;
use std::collections::HashSet;

use unicase::UniCase;

use super::{Tag, TagTreeNode};
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::Usn;
use crate::limits::{MAX_NESTING, flatten_levels};
use crate::text::normalize_to_nfc;

/// Separator of hierarchy levels in a tag name.
pub(crate) const TAG_LEVEL_SEPARATOR: &str = "::";

/// Anki `normalize_tag_name`: per component NFC, whitespace removed (it would split the stored
/// tag list), `:` trimmed from both ends, empty components become `blank`. `None` when the
/// whole name is empty.
pub(crate) fn normalize_tag_name(name: &str) -> Option<String> {
    let name = name.trim();
    if name.is_empty() {
        return None;
    }
    let components: Vec<Cow<'_, str>> = name
        .split(TAG_LEVEL_SEPARATOR)
        .map(normalize_component)
        .collect();
    Some(components.join(TAG_LEVEL_SEPARATOR))
}

fn normalize_component(component: &str) -> Cow<'_, str> {
    let mut out = normalize_to_nfc(component);
    if out.contains(char::is_whitespace) {
        out = Cow::Owned(out.chars().filter(|c| !c.is_whitespace()).collect());
    }
    let trimmed = out.trim_matches(':');
    if trimmed.is_empty() {
        Cow::Borrowed("blank")
    } else if trimmed.len() != out.len() {
        Cow::Owned(trimmed.to_owned())
    } else {
        out
    }
}

/// True if `a` and `b` are the same name ignoring case (Unicode-aware).
pub(crate) fn unicase_eq(a: &str, b: &str) -> bool {
    UniCase::new(a) == UniCase::new(b)
}

/// The part of `tag` after `prefix` if `tag` is `prefix` (`Some("")`) or a descendant of it
/// (`Some("::rest")`), compared case-insensitively per component.
fn strip_tag_prefix<'a>(tag: &'a str, prefix: &str) -> Option<&'a str> {
    let mut tag_components = tag.split(TAG_LEVEL_SEPARATOR);
    let mut consumed = 0usize;
    for (idx, component) in prefix.split(TAG_LEVEL_SEPARATOR).enumerate() {
        let head = tag_components.next()?;
        if !unicase_eq(head, component) {
            return None;
        }
        consumed += head.len()
            + if idx > 0 {
                TAG_LEVEL_SEPARATOR.len()
            } else {
                0
            };
    }
    tag.get(consumed..)
}

/// True if `tag` is `prefix` or one of its descendants.
pub(crate) fn tag_matches_prefix(tag: &str, prefix: &str) -> bool {
    strip_tag_prefix(tag, prefix).is_some()
}

/// Anki `reparented_name`: `None` if `new_parent` is the tag itself or one of its descendants.
pub(crate) fn reparented_name(existing: &str, new_parent: Option<&str>) -> Option<String> {
    let base = existing
        .rsplit(TAG_LEVEL_SEPARATOR)
        .next()
        .unwrap_or(existing);
    match new_parent {
        Some(parent) if tag_matches_prefix(parent, existing) => None,
        Some(parent) => Some(format!("{parent}{TAG_LEVEL_SEPARATOR}{base}")),
        None => Some(base.to_owned()),
    }
}

/// Removes unicase duplicates, keeping the first spelling and the order.
fn dedupe_unicase(tags: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    tags.into_iter()
        .filter(|tag| seen.insert(UniCase::new(tag.clone())))
        .collect()
}

/// Prefix renames, most specific `old` first so `a::b → x` wins over `a → y` for `a::b::c`.
pub(crate) struct PrefixRenames(Vec<(String, String)>);

impl PrefixRenames {
    pub(crate) fn new(mut rules: Vec<(String, String)>) -> Self {
        rules.retain(|(old, new)| old != new);
        rules.sort_by_key(|(old, _)| std::cmp::Reverse(old.split(TAG_LEVEL_SEPARATOR).count()));
        Self(rules)
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The renamed `tag`, or `None` if no rule applies.
    fn apply(&self, tag: &str) -> Option<String> {
        self.0
            .iter()
            .find_map(|(old, new)| strip_tag_prefix(tag, old).map(|rest| format!("{new}{rest}")))
    }
}

impl Collection {
    /// Anki `prepare_tag_for_registering`: the canonical spelling of `name` and whether it is
    /// not registered yet. An existing tag's case wins; otherwise the case of the nearest
    /// existing ancestor (or any tag below it) is adopted. A new name with too many levels is
    /// flattened. `None` for a blank name.
    pub(crate) fn canonical_tag_name(&self, name: &str) -> Result<Option<(String, bool)>> {
        let Some(normalized) = normalize_tag_name(name) else {
            return Ok(None);
        };
        if let Some(existing) = self.storage.get_tag(&normalized)? {
            return Ok(Some((existing.name, false)));
        }
        if let Some(flat) = flatten_levels(&normalized, TAG_LEVEL_SEPARATOR) {
            // Within the limit now, so this goes one level down.
            return self.canonical_tag_name(&flat);
        }
        let components: Vec<&str> = normalized.split(TAG_LEVEL_SEPARATOR).collect();
        for depth in (1..components.len()).rev() {
            let parent = components[..depth].join(TAG_LEVEL_SEPARATOR);
            if let Some(spelling) = self.storage.preferred_tag_case(&parent)? {
                let rest = components[depth..].join(TAG_LEVEL_SEPARATOR);
                return Ok(Some((
                    format!("{spelling}{TAG_LEVEL_SEPARATOR}{rest}"),
                    true,
                )));
            }
        }
        Ok(Some((normalized, true)))
    }

    /// Registers `name` if it is new; returns its canonical spelling and whether a row was
    /// added. `None` for a blank name. Call inside an op.
    pub(crate) fn register_tag_inner(
        &mut self,
        name: &str,
        collapsed: bool,
    ) -> Result<Option<(String, bool)>> {
        let Some((canonical, is_new)) = self.canonical_tag_name(name)? else {
            return Ok(None);
        };
        if is_new {
            self.storage.put_tag(&Tag {
                name: canonical.clone(),
                usn: Usn::PENDING,
                collapsed,
            })?;
        }
        Ok(Some((canonical, is_new)))
    }

    /// Anki `canonify_tags`: splits on whitespace, registers each tag, and returns the
    /// canonical spellings without unicase duplicates, sorted in unicase order. The bool is
    /// true if a registry row was added.
    pub(crate) fn canonify_tags(&mut self, tags: &[String]) -> Result<(Vec<String>, bool)> {
        let mut seen: HashSet<UniCase<String>> = HashSet::new();
        let mut added = false;
        for tag in tags.iter().flat_map(|tags| tags.split_whitespace()) {
            if let Some((canonical, is_new)) = self.register_tag_inner(tag, false)? {
                added |= is_new;
                seen.insert(UniCase::new(canonical));
            }
        }
        let mut out: Vec<UniCase<String>> = seen.into_iter().collect();
        out.sort_unstable();
        Ok((out.into_iter().map(UniCase::into_inner).collect(), added))
    }

    /// Rewrites the tags of every note that has a tag `matches` accepts, using `rewrite`
    /// (which may register tags). Writes only notes whose tag list changed. Returns the count.
    fn rewrite_note_tags(
        &mut self,
        matches: impl Fn(&str) -> bool,
        mut rewrite: impl FnMut(&mut Collection, Vec<String>) -> Result<Vec<String>>,
    ) -> Result<u32> {
        let ids = self.storage.note_ids_with_tags_matching(&matches)?;
        let mut changed = 0u32;
        for id in ids {
            let Some(mut note) = self.storage.get_note(id)? else {
                continue;
            };
            let new_tags = dedupe_unicase(rewrite(self, note.tags.clone())?);
            if new_tags == note.tags {
                continue;
            }
            note.tags = new_tags;
            note.mtime = self.now_secs();
            note.usn = Usn::PENDING;
            self.storage.put_note(&note)?;
            changed = changed.saturating_add(1);
        }
        Ok(changed)
    }

    /// Renames tag prefixes in the registry (keeping `collapsed`) and in notes. Returns
    /// `(notes changed, registry changed)`. Anki `rename_tag_inner` / `reparent_tags_inner`,
    /// except that registry-only tags are renamed too (Anki skips them when no note matches).
    pub(crate) fn rename_tag_prefixes(&mut self, renames: &PrefixRenames) -> Result<(u32, bool)> {
        if renames.is_empty() {
            return Ok((0, false));
        }
        // 1. Registry: drop the old rows first so a case-only rename is not resolved back to
        //    the old spelling, then re-add them (parents before children: `all_tags` order).
        let mut moved = Vec::new();
        for tag in self.storage.all_tags()? {
            if renames.apply(&tag.name).is_some() {
                self.storage.remove_tag(&tag.name)?;
                moved.push((tag.name, tag.collapsed));
            }
        }
        let mut registry_changed = !moved.is_empty();
        // 2. Canonical spellings of the new prefixes (existing tags' case wins).
        let mut rules = Vec::with_capacity(renames.0.len());
        for (old, new) in &renames.0 {
            let canonical = match self.canonical_tag_name(new)? {
                Some((canonical, _)) => canonical,
                None => new.clone(),
            };
            rules.push((old.clone(), canonical));
        }
        let renames = PrefixRenames::new(rules);
        for (old_name, collapsed) in moved {
            let new_name = renames.apply(&old_name).unwrap_or(old_name);
            self.register_tag_inner(&new_name, collapsed)?;
        }
        // 3. Notes.
        let notes = self.rewrite_note_tags(
            |tag| renames.apply(tag).is_some(),
            |col, tags| {
                let mut out = Vec::with_capacity(tags.len());
                for tag in tags {
                    match renames.apply(&tag) {
                        Some(new_name) => {
                            if let Some((canonical, is_new)) =
                                col.register_tag_inner(&new_name, false)?
                            {
                                registry_changed |= is_new;
                                out.push(canonical);
                            }
                        }
                        None => out.push(tag),
                    }
                }
                Ok(out)
            },
        )?;
        Ok((notes, registry_changed))
    }

    /// Removes the given tags and their descendants from the registry and from notes.
    /// Returns `(notes changed, registry changed)`.
    pub(crate) fn remove_tags_inner(&mut self, tags: &[String]) -> Result<(u32, bool)> {
        let prefixes: Vec<String> = tags.iter().filter_map(|t| normalize_tag_name(t)).collect();
        if prefixes.is_empty() {
            return Ok((0, false));
        }
        let matches = |tag: &str| prefixes.iter().any(|p| tag_matches_prefix(tag, p));
        let mut registry_changed = false;
        for tag in self.storage.all_tags()? {
            if matches(&tag.name) {
                registry_changed |= self.storage.remove_tag(&tag.name)?;
            }
        }
        let notes = self.rewrite_note_tags(matches, |_, tags| {
            Ok(tags.into_iter().filter(|tag| !matches(tag)).collect())
        })?;
        Ok((notes, registry_changed))
    }

    /// Anki `clear_unused_tags_inner`: drops registry rows that no note uses, keeping parents
    /// of used tags. Returns the number removed.
    pub(crate) fn clear_unused_tags_inner(&mut self) -> Result<u32> {
        let in_notes = self.storage.all_tags_in_notes()?;
        let mut removed = 0u32;
        for tag in self.storage.all_tags()? {
            if !in_notes.contains(&UniCase::new(tag.name.clone()))
                && self.storage.remove_tag(&tag.name)?
            {
                removed = removed.saturating_add(1);
            }
        }
        Ok(removed)
    }

    /// Flattens every tag with too many levels, in the registry and in notes (Check Database).
    /// Returns the registry rows dropped; registering the flat names is the caller's next step.
    pub(crate) fn flatten_deep_tags(&mut self) -> Result<u32> {
        let flat = |tag: &str| flatten_levels(tag, TAG_LEVEL_SEPARATOR);
        let mut removed = 0u32;
        for tag in self.storage.all_tags()? {
            if flat(&tag.name).is_some() && self.storage.remove_tag(&tag.name)? {
                removed = removed.saturating_add(1);
            }
        }
        let flatten = |tag: String| flat(&tag).unwrap_or(tag);
        self.rewrite_note_tags(
            |tag| flat(tag).is_some(),
            |_, tags| Ok(tags.into_iter().map(flatten).collect()),
        )?;
        Ok(removed)
    }

    /// Sets `collapsed` on a registered tag. A tag that only exists as the parent of
    /// registered tags (a sidebar node) is registered with the state. Unknown tags are a
    /// no-op. True if a row changed.
    pub(crate) fn set_tag_collapsed_inner(&mut self, name: &str, collapsed: bool) -> Result<bool> {
        let Some(normalized) = normalize_tag_name(name) else {
            return Ok(false);
        };
        if let Some(mut tag) = self.storage.get_tag(&normalized)? {
            if tag.collapsed == collapsed {
                return Ok(false);
            }
            tag.collapsed = collapsed;
            tag.usn = Usn::PENDING;
            self.storage.put_tag(&tag)?;
            return Ok(true);
        }
        if !collapsed {
            // Virtual nodes are always expanded.
            return Ok(false);
        }
        // The node's spelling comes from the tags below it (as shown in the tree).
        let Some(spelling) = self.storage.preferred_tag_case(&normalized)? else {
            return Ok(false);
        };
        self.register_tag_inner(&spelling, true)?;
        Ok(true)
    }
}

/// Builds the sidebar tree, adding parents that are not registered themselves (expanded).
/// Siblings are ordered by unicase name per level (Anki `tags_to_tree`).
///
/// The tree is never deeper than [`MAX_NESTING`] (see `limits`): of a tag stored deeper, the last
/// node holds all the levels that are left, and `full_name` is the real name.
pub(crate) fn tags_to_tree(tags: Vec<Tag>) -> Vec<TagTreeNode> {
    let mut entries: Vec<(Vec<&str>, bool)> = Vec::new();
    let mut seen: HashSet<UniCase<&str>> = HashSet::new();
    for tag in &tags {
        let components: Vec<&str> = tag.name.splitn(MAX_NESTING, TAG_LEVEL_SEPARATOR).collect();
        let mut end = 0;
        for depth in 1..=components.len() {
            end += components[depth - 1].len();
            let full = &tag.name[..end];
            end += TAG_LEVEL_SEPARATOR.len();
            let is_tag = depth == components.len();
            if seen.insert(UniCase::new(full)) {
                entries.push((components[..depth].to_vec(), is_tag && tag.collapsed));
            } else if is_tag && tag.collapsed {
                // A parent that appeared before its own row (cannot happen with sorted input).
                if let Some(entry) = entries.iter_mut().find(|(c, _)| {
                    c.len() == depth && c.iter().zip(&components).all(|(a, b)| unicase_eq(a, b))
                }) {
                    entry.1 = true;
                }
            }
        }
    }
    entries.sort_by(|(a, _), (b, _)| {
        a.iter()
            .map(|c| UniCase::new(*c))
            .cmp(b.iter().map(|c| UniCase::new(*c)))
    });
    let mut roots: Vec<TagTreeNode> = Vec::new();
    for (components, collapsed) in entries {
        insert_node(&mut roots, &components, 0, collapsed);
    }
    roots
}

fn insert_node(level: &mut Vec<TagTreeNode>, components: &[&str], depth: usize, collapsed: bool) {
    let Some(&name) = components.get(depth) else {
        return;
    };
    if depth + 1 == components.len() {
        level.push(TagTreeNode {
            name: name.to_owned(),
            full_name: components.join(TAG_LEVEL_SEPARATOR),
            collapsed,
            children: Vec::new(),
        });
        return;
    }
    // Sorted input: the parent is the most recently added sibling.
    let needs_parent = !level
        .last()
        .is_some_and(|last| unicase_eq(&last.name, name));
    if needs_parent {
        level.push(TagTreeNode {
            name: name.to_owned(),
            full_name: components[..=depth].join(TAG_LEVEL_SEPARATOR),
            collapsed: false,
            children: Vec::new(),
        });
    }
    if let Some(parent) = level.last_mut() {
        insert_node(&mut parent.children, components, depth + 1, collapsed);
    }
}
