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
