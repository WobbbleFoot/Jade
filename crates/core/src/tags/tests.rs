//! Tag registry tests (P01.08, ANALYSIS §2 "Tags", §3 `tags`): unicase matching, `::`
//! hierarchy, rename/reparent/remove updating notes, clear unused, collapse and the tree.

use super::*;
use crate::error::AppErrorKind;
use crate::ids::{NoteId, NotetypeId};
use crate::notes::Note;
use crate::time::{FixedClock, TimestampSecs};

// 2024-03-10T15:30:00Z
const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn strings(tags: &[&str]) -> Vec<String> {
    tags.iter().map(|t| (*t).to_owned()).collect()
}

fn register(col: &mut Collection, tags: &[&str]) -> Vec<String> {
    col.storage.begin_trx().unwrap();
    let out = col.register_tags(&strings(tags)).unwrap();
    col.storage.commit_trx().unwrap();
    out
}

/// Writes a note row with `tags` (stored as given) and registers the tags.
fn note_with_tags(col: &mut Collection, id: i64, tags: &[&str]) {
    col.storage
        .put_note(&Note {
            id: NoteId(id),
            guid: format!("guid{id}"),
            notetype_id: NotetypeId(1),
            mtime: TimestampSecs(100),
            usn: Usn(5),
            tags: strings(tags),
            fields: vec!["front".into()],
            sort_field: Some("front".into()),
            checksum: Some(7),
        })
        .unwrap();
    register(col, tags);
}

fn note(col: &Collection, id: i64) -> Note {
    col.storage.get_note(NoteId(id)).unwrap().unwrap()
}

fn names(col: &Collection) -> Vec<String> {
    col.all_tags()
        .unwrap()
        .into_iter()
        .map(|t| t.name)
        .collect()
}

#[test]
fn register_tags_existing_case_wins_and_output_is_canonical() {
    let mut col = col();
    assert_eq!(
        register(&mut col, &["Lang::DE", "marked"]),
        ["Lang::DE", "marked"]
    );
    // Case-insensitive match, duplicates collapsed, unicase sorted, whitespace splits.
    assert_eq!(
        register(&mut col, &["zeta lang::de", "LANG::de", "MARKED", "alpha"]),
        ["alpha", "Lang::DE", "marked", "zeta"]
    );
    // A new child adopts its existing parent's case.
    assert_eq!(register(&mut col, &["lang::en"]), ["Lang::en"]);
    assert_eq!(
        register(&mut col, &["LANG::DE::verbs"]),
        ["Lang::DE::verbs"]
    );
    assert_eq!(
        names(&col),
        [
            "alpha",
            "Lang::DE",
            "Lang::DE::verbs",
            "Lang::en",
            "marked",
            "zeta"
        ]
    );
    let tag = col.storage.get_tag("ALPHA").unwrap().unwrap();
    assert_eq!(
        tag,
        Tag {
            name: "alpha".into(),
            usn: Usn::PENDING,
            collapsed: false
        }
    );
}

#[test]
fn matching_is_unicode_case_insensitive() {
    let mut col = col();
    register(&mut col, &["Ärger::Öl"]);
    assert_eq!(register(&mut col, &["ÄRGER::öL"]), ["Ärger::Öl"]);
    assert_eq!(register(&mut col, &["ärger::straße"]), ["Ärger::straße"]);
    // Unicase order compares folded code points (`s` < `ö`).
    assert_eq!(names(&col), ["Ärger::straße", "Ärger::Öl"]);
    assert!(col.storage.get_tag("ärger::öl").unwrap().is_some());
}

#[test]
fn names_are_normalized_like_anki() {
    let mut col = col();
    // `:` trimmed per component, empty components become `blank`, NFC applied.
    assert_eq!(
        register(&mut col, &[":a:::b:", "x::", "e\u{301}"]),
        ["a::b", "x::blank", "é"]
    );
    assert_eq!(register(&mut col, &["", "   "]), Vec::<String>::new());
}

#[test]
fn marked_and_leech_are_ordinary_tags() {
    let mut col = col();
    note_with_tags(&mut col, 1, &[MARKED_TAG, LEECH_TAG]);
    assert_eq!(names(&col), ["leech", "marked"]);
    let out = col.remove_tags(&strings(&["Marked"])).unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(note(&col, 1).tags, ["leech"]);
}

#[test]
fn renaming_a_parent_renames_children_in_notes_and_registry() {
    let mut col = col();
    note_with_tags(&mut col, 1, &["lang::de", "other"]);
    note_with_tags(&mut col, 2, &["Lang::DE::verbs"]);
    note_with_tags(&mut col, 3, &["language", "langx::y"]);
    col.set_tag_collapsed("lang::de", true).unwrap();

    let out = col.rename_tag("LANG", "Sprache").unwrap();
    assert_eq!(out.output, 2);
    assert_eq!(out.op, Op::RenameTag);
    assert!(out.changes.tags && out.changes.notes && out.changes.browser_table);
    assert!(out.changes.note_text && out.changes.mtime && !out.changes.study_queues);

    let n1 = note(&col, 1);
    assert_eq!(n1.tags, ["Sprache::de", "other"]);
    assert_eq!((n1.mtime, n1.usn), (TimestampSecs(NOW), Usn::PENDING));
    assert_eq!(note(&col, 2).tags, ["Sprache::de::verbs"]);
    // Not children: `language` and `langx::y` are untouched, as is the note row.
    let n3 = note(&col, 3);
    assert_eq!(n3.tags, ["language", "langx::y"]);
    assert_eq!((n3.mtime, n3.usn), (TimestampSecs(100), Usn(5)));

    assert_eq!(
        names(&col),
        [
            "language",
            "langx::y",
            "other",
            "Sprache::de",
            "Sprache::de::verbs"
        ]
    );
    // The collapsed state follows the rename.
    assert!(
        col.storage
            .get_tag("sprache::de")
            .unwrap()
            .unwrap()
            .collapsed
    );
}

#[test]
fn rename_can_change_case_and_adopts_existing_target_case() {
    let mut col = col();
    note_with_tags(&mut col, 1, &["Foo::bar"]);
    assert_eq!(col.rename_tag("foo", "FOO").unwrap().output, 1);
    assert_eq!(note(&col, 1).tags, ["FOO::bar"]);
    assert_eq!(names(&col), ["FOO::bar"]);

    // Merging into an existing tag keeps that tag's spelling and dedupes the note.
    note_with_tags(&mut col, 2, &["Target", "src"]);
    col.rename_tag("src", "target").unwrap();
    assert_eq!(note(&col, 2).tags, ["Target"]);
    assert_eq!(names(&col), ["FOO::bar", "Target"]);
}

#[test]
fn rename_of_an_unused_tag_and_invalid_names() {
    let mut col = col();
    register(&mut col, &["empty::child"]);
    let out = col.rename_tag("empty", "full").unwrap();
    assert_eq!(out.output, 0);
    assert!(out.changes.tags && !out.changes.notes);
    assert_eq!(names(&col), ["full::child"]);

    let err = col.rename_tag("full", " ").unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(names(&col), ["full::child"]);
    // Unknown tag: nothing changes.
    assert!(col.rename_tag("nope", "other").unwrap().changes.is_empty());
}

#[test]
fn reparent_moves_tags_and_children() {
    let mut col = col();
    note_with_tags(&mut col, 1, &["a::b::c", "d"]);
    let out = col
        .reparent_tags(&strings(&["a::b", "d"]), Some("X".into()))
        .unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(out.op, Op::ReparentTags);
    assert_eq!(note(&col, 1).tags, ["X::b::c", "X::d"]);

    // To the top level.
    col.reparent_tags(&strings(&["x::b"]), None).unwrap();
    assert_eq!(note(&col, 1).tags, ["b::c", "X::d"]);
    assert_eq!(names(&col), ["b::c", "X::d"]);

    // Onto itself or its own descendant, or top level → top level: no-op.
    for parent in [Some("b"), Some("B::c")] {
        let out = col
            .reparent_tags(&strings(&["b"]), parent.map(str::to_owned))
            .unwrap();
        assert!(out.changes.is_empty());
    }
    assert!(
        col.reparent_tags(&strings(&["B"]), None)
            .unwrap()
            .changes
            .is_empty()
    );
    assert_eq!(note(&col, 1).tags, ["b::c", "X::d"]);
}

#[test]
fn remove_tags_removes_children_from_notes_and_registry() {
    let mut col = col();
    note_with_tags(&mut col, 1, &["a", "a::b", "ab", "keep"]);
    note_with_tags(&mut col, 2, &["keep"]);
    register(&mut col, &["A::unused"]);
    let out = col.remove_tags(&strings(&["A"])).unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(out.op, Op::RemoveTags);
    assert!(out.changes.notes && out.changes.tags);
    let n1 = note(&col, 1);
    assert_eq!(n1.tags, ["ab", "keep"]);
    assert_eq!(n1.usn, Usn::PENDING);
    assert_eq!(note(&col, 2).usn, Usn(5));
    assert_eq!(names(&col), ["ab", "keep"]);
}

#[test]
fn clear_unused_tags_keeps_parents_of_used_tags() {
    let mut col = col();
    register(&mut col, &["parent", "parent::unused", "stale", "Used"]);
    note_with_tags(&mut col, 1, &["parent::child", "used"]);
    let out = col.clear_unused_tags().unwrap();
    assert_eq!(out.output, 2);
    assert_eq!(out.op, Op::ClearUnusedTags);
    assert!(out.changes.tags && !out.changes.notes);
    assert_eq!(names(&col), ["parent", "parent::child", "Used"]);
    // Nothing left to clear: no change at all.
    let again = col.clear_unused_tags().unwrap();
    assert_eq!(again.output, 0);
    assert!(again.changes.is_empty());
}

#[test]
fn set_tag_collapsed_updates_registered_and_virtual_parents() {
    let mut col = col();
    register(&mut col, &["a::b"]);
    let out = col.set_tag_collapsed("A::B", true).unwrap();
    assert_eq!(out.op, Op::SetTagCollapsed);
    assert!(out.changes.tags && !out.changes.notes);
    assert!(col.storage.get_tag("a::b").unwrap().unwrap().collapsed);
    // Same state again: no change.
    assert!(
        col.set_tag_collapsed("a::b", true)
            .unwrap()
            .changes
            .is_empty()
    );
    // `a` is only a sidebar node: collapsing registers it.
    col.set_tag_collapsed("A", true).unwrap();
    assert_eq!(names(&col), ["a", "a::b"]);
    assert!(col.storage.get_tag("a").unwrap().unwrap().collapsed);
    // Unknown tag: no-op.
    assert!(
        col.set_tag_collapsed("zzz", true)
            .unwrap()
            .changes
            .is_empty()
    );
    assert_eq!(names(&col), ["a", "a::b"]);
}

#[test]
fn tag_tree_adds_missing_parents_and_sorts_per_level() {
    let mut col = col();
    register(&mut col, &["b::y", "B::x", "a-z", "a::c", "Alpha"]);
    col.set_tag_collapsed("b::y", true).unwrap();
    let node = |name: &str, full: &str, collapsed: bool, children: Vec<TagTreeNode>| TagTreeNode {
        name: name.into(),
        full_name: full.into(),
        collapsed,
        children,
    };
    assert_eq!(
        col.tag_tree().unwrap(),
        vec![
            node("a", "a", false, vec![node("c", "a::c", false, vec![])]),
            node("a-z", "a-z", false, vec![]),
            node("Alpha", "Alpha", false, vec![]),
            node(
                "b",
                "b",
                false,
                vec![
                    node("x", "b::x", false, vec![]),
                    node("y", "b::y", true, vec![]),
                ]
            ),
        ]
    );
}

#[test]
fn failing_op_rolls_back_registry_and_notes() {
    let mut col = col();
    note_with_tags(&mut col, 1, &["a"]);
    let result: Result<OpOutput<()>> = col.transact_reporting(Op::RenameTag, |col| {
        col.rename_tag_prefixes(&registry::PrefixRenames::new(vec![(
            "a".into(),
            "b".into(),
        )]))?;
        Err(AppError::invalid_input("boom"))
    });
    assert!(result.is_err());
    assert_eq!(note(&col, 1).tags, ["a"]);
    assert_eq!(names(&col), ["a"]);
}

/// The tag tree as it was built before NAME-CAP, with a copied prefix list per level.
mod tree_by_copied_prefixes {
    use std::collections::HashSet;

    use unicase::UniCase;

    use super::registry::{TAG_LEVEL_SEPARATOR, unicase_eq};
    use super::{Tag, TagTreeNode};
    use crate::limits::MAX_NESTING;

    pub(super) fn tags_to_tree(tags: &[Tag]) -> Vec<TagTreeNode> {
        let mut entries: Vec<(Vec<&str>, bool)> = Vec::new();
        let mut seen: HashSet<UniCase<&str>> = HashSet::new();
        for tag in tags {
            let components: Vec<&str> = tag.name.splitn(MAX_NESTING, TAG_LEVEL_SEPARATOR).collect();
            let mut end = 0;
            for depth in 1..=components.len() {
                end += components[depth - 1].len();
                let full = &tag.name[..end];
                end += TAG_LEVEL_SEPARATOR.len();
                let is_tag = depth == components.len();
                if seen.insert(UniCase::new(full)) {
                    entries.push((components[..depth].to_vec(), is_tag && tag.collapsed));
                } else if is_tag
                    && tag.collapsed
                    && let Some(entry) = entries.iter_mut().find(|(c, _)| {
                        c.len() == depth && c.iter().zip(&components).all(|(a, b)| unicase_eq(a, b))
                    })
                {
                    entry.1 = true;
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

    fn insert_node(level: &mut Vec<TagTreeNode>, parts: &[&str], depth: usize, collapsed: bool) {
        let Some(&name) = parts.get(depth) else {
            return;
        };
        if depth + 1 == parts.len() {
            level.push(TagTreeNode {
                name: name.to_owned(),
                full_name: parts.join(TAG_LEVEL_SEPARATOR),
                collapsed,
                children: Vec::new(),
            });
        } else if let Some(parent) = level.last_mut().filter(|last| unicase_eq(&last.name, name)) {
            insert_node(&mut parent.children, parts, depth + 1, collapsed);
        } else {
            panic!("a parent comes before its children");
        }
    }
}

/// N2: the same tree as before, whatever the order, case and depth of the tags.
#[test]
fn the_tag_tree_is_the_same_without_copied_prefixes() {
    use rand::{Rng, SeedableRng, rngs::StdRng, seq::SliceRandom};
    let parts = [
        "a", "A", "b", "B-", "é", "É", "ß", "SS", "a:b", "z!", "", "ab",
    ];
    for seed in 0..300 {
        let mut rng = StdRng::seed_from_u64(seed);
        let deepest = if seed % 50 == 0 { 130 } else { 6 };
        let mut tags: Vec<Tag> = (0..rng.random_range(0..60))
            .map(|_| {
                let levels = rng.random_range(1..=deepest);
                let name: Vec<&str> = (0..levels)
                    .map(|_| parts[rng.random_range(0..parts.len())])
                    .collect();
                Tag {
                    name: name.join("::"),
                    usn: Usn(0),
                    collapsed: rng.random_bool(0.3),
                }
            })
            .collect();
        tags.shuffle(&mut rng);
        let before = tree_by_copied_prefixes::tags_to_tree(&tags);
        assert_eq!(registry::tags_to_tree(tags), before, "seed {seed}");
    }
}

/// Every node of `tree`: how many there are, and the bytes of their names.
fn measure(tree: &[TagTreeNode]) -> (usize, usize) {
    let mut total = (tree.len(), 0);
    for node in tree {
        let (nodes, bytes) = measure(&node.children);
        total.0 += nodes;
        total.1 += bytes + node.name.len() + node.full_name.len();
    }
    total
}

/// The full names, and that each is its parent's with the node's own name below it.
fn full_names(tree: &[TagTreeNode], parent: &str, out: &mut Vec<String>) {
    for node in tree {
        let joined = format!("{parent}{}", node.name);
        assert!(unicase_eq(&node.full_name, &joined), "{joined}");
        out.push(node.full_name.clone());
        full_names(&node.children, &format!("{}::", node.full_name), out);
    }
}

fn plain_tag(name: String) -> Tag {
    Tag {
        name,
        usn: Usn(0),
        collapsed: false,
    }
}

/// T1: a small package of very deep tags can't make the tree huge.
#[test]
fn many_very_deep_tags_stay_within_the_tree_budget() {
    let below = "::a".repeat(crate::limits::MAX_NESTING - 1);
    let tags = |n: usize| -> Vec<Tag> {
        (0..n)
            .map(|i| plain_tag(format!("{i:06}{below}")))
            .collect()
    };
    for n in [10_000, 100_000] {
        let tree = registry::tags_to_tree(tags(n));
        let (nodes, bytes) = measure(&tree);
        assert!(bytes <= registry::MAX_TREE_BYTES, "{n} tags: {bytes} bytes");
        assert!(nodes >= n);
        // The first ones have all their levels, the last one a single node.
        assert_eq!(measure(&tree[..1]).0, crate::limits::MAX_NESTING);
        assert_eq!(tree[n - 1].full_name, format!("{:06}{below}", n - 1));
        assert!(tree[n - 1].children.is_empty());
    }
}

/// With any budget every tag is there once, under a node its name starts with.
#[test]
fn a_tree_with_fewer_levels_still_holds_every_tag() {
    let names = [
        "a::b::c",
        "a::b::c::d",
        "a::b::x",
        "a::b",
        "b::c::d",
        "B::c::e",
    ];
    let tags: Vec<Tag> = names.map(|n| plain_tag(n.to_owned())).into();
    let mut sizes = Vec::new();
    for budget in 0..200 {
        let tree = registry::tags_to_tree_within(&tags, budget);
        let mut found = Vec::new();
        for root in &tree {
            full_names(std::slice::from_ref(root), "", &mut found);
        }
        for name in names {
            let times = found.iter().filter(|f| unicase_eq(f, name)).count();
            assert_eq!(times, 1, "{name} with {budget}: {found:?}");
        }
        sizes.push(found.len());
    }
    assert_eq!(sizes[0], names.len());
    assert_eq!(sizes[199], names.len() + 3, "a, b and b::c are added");
    let whole = tree_by_copied_prefixes::tags_to_tree(&tags);
    assert_eq!(registry::tags_to_tree_within(&tags, 199), whole);
}

#[test]
fn a_large_real_tag_list_keeps_its_whole_tree() {
    let tags: Vec<Tag> = (0..20_000)
        .map(|i| {
            plain_tag(format!(
                "#AK_Step{}_v12::#B&B::{:02}_Cardiovascular::{:02}_Heart_Failure::{i:05}_Extra",
                i % 3 + 1,
                i % 40,
                i % 17
            ))
        })
        .collect();
    let before = tree_by_copied_prefixes::tags_to_tree(&tags);
    assert!(measure(&before).1 < registry::MAX_TREE_BYTES / 8);
    assert_eq!(registry::tags_to_tree(tags), before);
}
