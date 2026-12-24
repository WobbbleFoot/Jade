//! Tag registry internals, ported from Anki's `rslib/src/tags/{register,rename,reparent,remove,
//! tree}.rs` (ANALYSIS §2 "Tags", §3 `tags` table).
//!
//! Names are matched case-insensitively with Unicode case folding (`unicase`, the same folding
//! the SQLite collation uses) and component-wise on `::`, so `a` matches `A::b` but not `ab`.
//! Every write goes through `storage` row helpers; note rewrites keep `sfld`/`csum`, stamp
//! `mtime = now`, `usn = -1`.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use unicase::UniCase;

use super::{Tag, TagTreeNode};
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{NoteId, Usn};
use crate::limits::{
    MAX_NAME_CHARS, MAX_NESTING, check_cut_mark, check_name_length, cut_name, flatten_levels,
    is_long_name, may_be_cut, shown_name,
};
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
    /// The real name behind one the user sends back from a list or tree, where a tag that is too
    /// long is shown shortened (NAME-CAP). Any other name is returned as it is.
    pub(crate) fn stored_tag_name(&self, name: &str) -> Result<String> {
        for end in level_ends(name) {
            let (shown, below) = name.split_at(end);
            if may_be_cut(shown)
                && self.storage.preferred_tag_case(shown)?.is_none()
                && let Some(real) = self.long_tag_shown_as(shown)?
            {
                return Ok(format!("{real}{below}"));
            }
        }
        Ok(name.to_owned())
    }

    /// [`check_cut_mark`] for every level of `new` that no registered tag has.
    pub(crate) fn check_tag_marks(&self, new: &str, old: &str) -> Result<()> {
        for end in level_ends(new) {
            let level = &new[..end];
            if may_be_cut(level) && self.storage.preferred_tag_case(level)?.is_none() {
                check_cut_mark(level, old)?;
            }
        }
        Ok(())
    }

    /// The registered tag, or parent of one, that `shown` is the shortened form of.
    fn long_tag_shown_as(&self, shown: &str) -> Result<Option<String>> {
        let start = shown.rsplit_once('…').map_or(shown, |(start, _)| start);
        Ok(self.storage.all_tags()?.into_iter().find_map(|tag| {
            if !is_long_name(&tag.name) || !tag.name.starts_with(start) {
                return None;
            }
            let end = level_ends(&tag.name)
                .find(|&end| cut_name(&tag.name[..end]).is_some_and(|cut| cut == shown))?;
            Some(tag.name[..end].to_owned())
        }))
    }

    /// The tags a user op puts on `note` (`None`: on others too): shortened names become the real
    /// ones, and a new tag that is too long is refused. One that is stored already may stay.
    pub(crate) fn typed_tags(&self, tags: &[String], note: Option<NoteId>) -> Result<Vec<String>> {
        let mut out = Vec::with_capacity(tags.len());
        for tag in tags.iter().flat_map(|tags| tags.split_whitespace()) {
            let tag = self.stored_tag_name(tag)?;
            let flat = flatten_levels(&tag, TAG_LEVEL_SEPARATOR);
            if is_long_name(flat.as_deref().unwrap_or(&tag))
                && self.storage.get_tag(&tag)?.is_none()
            {
                let stored = note.map(|id| self.storage.get_note(id)).transpose()?;
                if !stored.flatten().is_some_and(|n| n.tags.contains(&tag)) {
                    check_name_length(&tag, None)?;
                }
            }
            out.push(tag);
        }
        Ok(out)
    }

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
            let new_name = renames.apply(&old_name).unwrap_or_else(|| old_name.clone());
            check_tag_length(&new_name, &old_name)?;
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
                            check_tag_length(&new_name, &tag)?;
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

/// Most bytes of names (`name` and `full_name`) in the tag tree. Every node carries its full name,
/// so 10,000 tags of 99 levels, 33 KB in a package, would be 210 MB each time Browse opens.
pub(crate) const MAX_TREE_BYTES: usize = 64 * 1024 * 1024;

/// Builds the sidebar tree, adding parents that are not registered themselves (expanded).
/// Siblings are ordered by unicase name per level (Anki `tags_to_tree`).
///
/// The tree is never deeper than [`MAX_NESTING`] (see `limits`): of a tag stored deeper, the last
/// node holds all the levels that are left, and `full_name` is the real name. A name past
/// [`MAX_NAME_CHARS`] is shortened; the tag commands take that form back
/// ([`Collection::stored_tag_name`]).
pub(crate) fn tags_to_tree(tags: Vec<Tag>) -> Vec<TagTreeNode> {
    tags_to_tree_within(&tags, MAX_TREE_BYTES)
}

/// A node of the tag tree while it is built: a slice of a tag's name, because a list of the levels
/// per node would take gigabytes for many deep tags.
struct TreeEntry<'a> {
    full: &'a str,
    /// Where the node's own name starts in `full`.
    own: usize,
    parent: Option<usize>,
    collapsed: bool,
}

/// [`tags_to_tree`] with at most `budget` bytes of names. Every tag has its node, whatever that
/// takes; the rest of the budget goes to the levels above them, tag by tag. A tag whose levels
/// don't fit any more hangs from the deepest one that is there, in one node named with all the
/// levels below it, as for levels past [`MAX_NESTING`].
pub(super) fn tags_to_tree_within(tags: &[Tag], budget: usize) -> Vec<TagTreeNode> {
    // A shortened name is never longer than this.
    let bytes = |name: &str| name.len().min(4 * MAX_NAME_CHARS);
    // What the tags that are still to come need at least.
    let mut reserved: usize = tags.iter().map(|tag| 2 * bytes(&tag.name)).sum();
    let mut spent = 0;
    let mut entries: Vec<TreeEntry<'_>> = Vec::new();
    let mut seen: HashMap<UniCase<&str>, usize> = HashMap::new();
    for tag in tags {
        reserved -= 2 * bytes(&tag.name);
        let mut parent = None;
        let mut own = 0;
        let mut ends = level_ends(&tag.name).peekable();
        while let Some(&end) = ends.peek()
            && let Some(&at) = seen.get(&UniCase::new(&tag.name[..end]))
        {
            parent = Some(at);
            own = end + TAG_LEVEL_SEPARATOR.len();
            ends.next();
        }
        let mut cost = 0;
        let mut start = own;
        for end in ends.clone() {
            cost += bytes(&tag.name[start..end]) + bytes(&tag.name[..end]);
            start = end + TAG_LEVEL_SEPARATOR.len();
        }
        let fits = spent + cost + reserved <= budget;
        for end in ends {
            if !fits && end != tag.name.len() {
                continue;
            }
            let full = &tag.name[..end];
            let at = *seen.entry(UniCase::new(full)).or_insert_with(|| {
                spent += bytes(&full[own..]) + bytes(full);
                entries.push(TreeEntry {
                    full,
                    own,
                    parent,
                    collapsed: false,
                });
                entries.len() - 1
            });
            parent = Some(at);
            own = end + TAG_LEVEL_SEPARATOR.len();
        }
        // The last node is the tag itself; a parent added for another tag is expanded.
        if let Some(entry) = parent.and_then(|at| entries.get_mut(at)) {
            entry.collapsed |= tag.collapsed;
        }
    }
    drop(seen);
    assemble(&entries)
}

/// The nodes of `entries` in tree order, parents before children, siblings by unicase name.
fn assemble(entries: &[TreeEntry<'_>]) -> Vec<TagTreeNode> {
    let levels = |at: usize| {
        entries[at]
            .full
            .splitn(MAX_NESTING, TAG_LEVEL_SEPARATOR)
            .map(UniCase::new)
    };
    let mut order: Vec<usize> = (0..entries.len()).collect();
    order.sort_by(|&a, &b| levels(a).cmp(levels(b)));
    let mut children: Vec<Vec<TagTreeNode>> = entries.iter().map(|_| Vec::new()).collect();
    let mut roots = Vec::new();
    // Backwards, so every node has all its children when it moves into its parent.
    for at in order.into_iter().rev() {
        let entry = &entries[at];
        let mut own_children = std::mem::take(&mut children[at]);
        own_children.reverse();
        let node = TagTreeNode {
            name: shown_name(&entry.full[entry.own..]).into_owned(),
            full_name: shown_name(entry.full).into_owned(),
            collapsed: entry.collapsed,
            children: own_children,
        };
        match entry.parent {
            Some(parent) => children[parent].push(node),
            None => roots.push(node),
        }
    }
    roots.reverse();
    roots
}

/// Where each level of `name` ends, the last one taking what is past [`MAX_NESTING`] levels.
fn level_ends(name: &str) -> impl Iterator<Item = usize> + Clone + '_ {
    name.match_indices(TAG_LEVEL_SEPARATOR)
        .take(MAX_NESTING - 1)
        .map(|(at, _)| at)
        .chain([name.len()])
}

/// Refuses a rename that makes a tag's name too long (NAME-CAP).
fn check_tag_length(new: &str, old: &str) -> Result<()> {
    let flat = flatten_levels(new, TAG_LEVEL_SEPARATOR);
    check_name_length(flat.as_deref().unwrap_or(new), Some(old))
}
