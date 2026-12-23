//! Deck tests (P01.04). ANALYSIS §2 (Deck, Graves), §3.7.

use super::*;
use crate::error::AppErrorKind;
use crate::time::{Clock, FixedClock};

const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn add(col: &mut Collection, name: &str) -> DeckId {
    col.add_deck(name).unwrap().output
}

fn names(col: &Collection) -> Vec<String> {
    col.get_all_decks()
        .unwrap()
        .into_iter()
        .map(|d| d.name)
        .collect()
}

fn native(col: &Collection, id: DeckId) -> String {
    col.storage
        .db()
        .query_row("SELECT name FROM decks WHERE id = ?1", [id.0], |r| r.get(0))
        .unwrap()
}

fn int(col: &Collection, sql: &str) -> i64 {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

/// Inserts a note with one card per deck in `decks` (raw rows; P01.07 brings typed storage).
fn add_note_with_cards(col: &Collection, nid: i64, decks: &[(i64, DeckId, DeckId)]) {
    col.storage
        .db()
        .execute(
            "INSERT INTO notes VALUES (?1, 'g', 1, 0, 0, '', 'a', 'a', 0, 0, '')",
            [nid],
        )
        .unwrap();
    for (ord, (cid, did, odid)) in decks.iter().enumerate() {
        col.storage
            .db()
            .execute(
                "INSERT INTO cards VALUES (?1, ?2, ?3, ?4, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, ?5, 0, '')",
                [*cid, nid, did.0, ord as i64, odid.0],
            )
            .unwrap();
    }
}

fn filtered_kind() -> DeckKind {
    DeckKind::Filtered(FilteredDeck {
        reschedule: true,
        search_terms: vec![FilteredSearchTerm {
            search: "is:due".into(),
            limit: 100,
            order: FilteredSearchOrder::Due,
        }],
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    })
}

/// Turns deck `id` into a filtered deck with raw SQL (filtered-deck creation is P12.01).
fn make_filtered(col: &Collection, id: DeckId) {
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&filtered_kind()).unwrap(), id.0],
        )
        .unwrap();
}

// ---- names (ANALYSIS §3.7: `::` in the API, `\x1f` in storage) ----

#[test]
fn human_names_normalise_to_native_form() {
    let n = |s: &str| NativeDeckName::from_human_name(s).unwrap().0;
    assert_eq!(n("A::B"), "A\x1fB");
    assert_eq!(n("  A  ::  B  "), "A\x1fB");
    assert_eq!(n("A::::B::"), "A\x1fB");
    assert_eq!(n("::A"), "A");
    // Control characters (incl. a raw \x1f) are removed, never treated as separators.
    assert_eq!(n("A\x1fB\tC"), "ABC");
    // NFC: a decomposed "é" is stored composed.
    assert_eq!(n("Cafe\u{301}"), "Caf\u{e9}");
    assert_eq!(n("a:b"), "a:b");
}

#[test]
fn empty_names_are_invalid_input() {
    for bad in ["", "   ", "::", " :: :: ", "\x1f"] {
        let err = NativeDeckName::from_human_name(bad).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput, "{bad:?}");
    }
    let mut col = col();
    assert_eq!(
        col.add_deck("  ").unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
    let id = add(&mut col, "X");
    assert_eq!(
        col.rename_deck(id, "::").unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
}

#[test]
fn native_name_helpers() {
    let name = NativeDeckName("A\x1fB\x1fC".into());
    assert_eq!(name.human_name(), "A::B::C");
    assert_eq!(name.leaf(), "C");
    assert_eq!(name.component_count(), 3);
    assert_eq!(name.parent(), Some(NativeDeckName("A\x1fB".into())));
    assert!(name.is_descendant_of(&NativeDeckName("a\x1fb".into())));
    assert!(!name.is_descendant_of(&name));
    assert!(!NativeDeckName("AB".into()).is_descendant_of(&NativeDeckName("A".into())));
}

// ---- add / hierarchy ----

#[test]
fn add_creates_missing_parents_and_stores_native_names() {
    let mut col = col();
    let out = col.add_deck("Japanese::Vocab::N5").unwrap();
    assert_eq!(out.op, Op::AddDeck);
    assert!(out.changes.decks && out.changes.study_queues && out.changes.mtime);
    assert_eq!(
        names(&col),
        [
            "Default",
            "Japanese",
            "Japanese::Vocab",
            "Japanese::Vocab::N5"
        ]
    );
    assert_eq!(native(&col, out.output), "Japanese\x1fVocab\x1fN5");
    let deck = col.get_deck(out.output).unwrap().unwrap();
    assert_eq!(deck.name, "Japanese::Vocab::N5");
    assert_eq!(deck.usn, Usn::PENDING);
    assert_eq!(deck.mtime, TimestampSecs(NOW));
    assert_eq!(deck.kind, DeckKind::Normal(NormalDeck::default()));
    // Parents get distinct, increasing ms-timestamp ids.
    let parent = col.get_deck_by_name("japanese").unwrap().unwrap();
    assert!(parent.id.0 >= NOW * 1000 && parent.id != out.output);
}

#[test]
fn add_adopts_the_existing_parents_spelling() {
    let mut col = col();
    add(&mut col, "Spanish");
    let id = add(&mut col, "SPANISH::Verbs");
    assert_eq!(col.get_deck(id).unwrap().unwrap().name, "Spanish::Verbs");
    let id = add(&mut col, "spanish::verbs::Irregular::Past");
    assert_eq!(
        col.get_deck(id).unwrap().unwrap().name,
        "Spanish::Verbs::Irregular::Past"
    );
    assert_eq!(names(&col).len(), 5);
}

#[test]
fn unicase_clash_appends_plus() {
    let mut col = col();
    let a = add(&mut col, "Ärger");
    let b = add(&mut col, "äRGER");
    let c = add(&mut col, "ÄRGER");
    assert_eq!(col.get_deck(a).unwrap().unwrap().name, "Ärger");
    assert_eq!(col.get_deck(b).unwrap().unwrap().name, "äRGER+");
    assert_eq!(col.get_deck(c).unwrap().unwrap().name, "ÄRGER++");
    // "default" clashes with the seeded Default deck.
    let d = add(&mut col, "default");
    assert_eq!(col.get_deck(d).unwrap().unwrap().name, "default+");
}

#[test]
fn get_by_name_is_unicase_and_tolerates_bad_names() {
    let mut col = col();
    let id = add(&mut col, "Straße::Übung");
    assert_eq!(
        col.get_deck_by_name("STRASSE :: übung")
            .unwrap()
            .unwrap()
            .id,
        id
    );
    assert_eq!(col.get_deck_by_name("nope").unwrap(), None);
    assert_eq!(col.get_deck_by_name("::").unwrap(), None);
}

#[test]
fn get_or_create_normal_deck_reuses_or_creates() {
    let mut col = col();
    let id = add(&mut col, "A::B");
    assert_eq!(col.get_or_create_normal_deck("a::b").unwrap(), id);
    let created = col.get_or_create_normal_deck("A::C::D").unwrap();
    assert_eq!(col.get_deck(created).unwrap().unwrap().name, "A::C::D");
    assert!(col.get_deck_by_name("A::C").unwrap().is_some());
    assert_eq!(
        col.get_or_create_normal_deck("Default").unwrap(),
        DeckId::DEFAULT
    );
}

#[test]
fn filtered_decks_cannot_have_children() {
    let mut col = col();
    let f = add(&mut col, "Cram");
    make_filtered(&col, f);
    let err = col.add_deck("Cram::Sub").unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    let x = add(&mut col, "X");
    assert_eq!(
        col.rename_deck(x, "cram::X").unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
    assert_eq!(
        col.reparent_decks(&[x], Some(f)).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
    // Nothing was written by the failed ops.
    assert_eq!(names(&col), ["Cram", "Default", "X"]);
}

// ---- rename ----

#[test]
fn rename_moves_children() {
    let mut col = col();
    let a = add(&mut col, "A");
    let ab = add(&mut col, "A::B");
    let abc = add(&mut col, "A::B::C");
    add(&mut col, "AB");
    let out = col.rename_deck(a, "Z::Y").unwrap();
    assert_eq!(out.op, Op::RenameDeck);
    assert!(out.changes.decks);
    assert_eq!(
        names(&col),
        ["AB", "Default", "Z", "Z::Y", "Z::Y::B", "Z::Y::B::C"]
    );
    assert_eq!(native(&col, ab), "Z\x1fY\x1fB");
    assert_eq!(native(&col, abc), "Z\x1fY\x1fB\x1fC");
    // Ids are kept; children are marked for sync.
    assert_eq!(col.get_deck(abc).unwrap().unwrap().usn, Usn::PENDING);
}

#[test]
fn rename_case_only_and_unchanged() {
    let mut col = col();
    let a = add(&mut col, "spanish");
    let child = add(&mut col, "spanish::verbs");
    col.rename_deck(a, "Spanish").unwrap();
    assert_eq!(col.get_deck(child).unwrap().unwrap().name, "Spanish::verbs");
    let out = col.rename_deck(a, "  Spanish ").unwrap();
    assert!(out.changes.is_empty());
}

#[test]
fn rename_onto_existing_name_appends_plus() {
    let mut col = col();
    add(&mut col, "A");
    let b = add(&mut col, "B");
    add(&mut col, "B::Kid");
    col.rename_deck(b, "a").unwrap();
    assert_eq!(names(&col), ["A", "a+", "a+::Kid", "Default"]);
}

#[test]
fn rename_under_own_child_recreates_the_freed_parent() {
    let mut col = col();
    let a = add(&mut col, "A");
    let c = add(&mut col, "A::C");
    col.rename_deck(a, "A::B").unwrap();
    assert_eq!(names(&col), ["A", "A::B", "A::B::C", "Default"]);
    assert_eq!(col.get_deck(c).unwrap().unwrap().name, "A::B::C");
    assert_ne!(col.get_deck_by_name("A").unwrap().unwrap().id, a);
}

#[test]
fn rename_missing_deck_is_not_found() {
    let mut col = col();
    assert_eq!(
        col.rename_deck(DeckId(99), "X").unwrap_err().kind,
        AppErrorKind::NotFound
    );
}

// ---- reparent ----

#[test]
fn reparent_moves_decks_with_children() {
    let mut col = col();
    let a = add(&mut col, "A");
    let b = add(&mut col, "B::Sub");
    let b_parent = col.get_deck_by_name("B").unwrap().unwrap().id;
    let out = col.reparent_decks(&[b], Some(a)).unwrap();
    assert_eq!((out.output, out.op.clone()), (1, Op::ReparentDecks));
    assert_eq!(names(&col), ["A", "A::Sub", "B", "Default"]);
    // Whole subtree to top level.
    col.reparent_decks(&[b_parent], Some(a)).unwrap();
    add(&mut col, "A::B::Leaf");
    let out = col.reparent_decks(&[b_parent], None).unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(names(&col), ["A", "A::Sub", "B", "B::Leaf", "Default"]);
}

#[test]
fn reparent_skips_impossible_and_no_op_moves() {
    let mut col = col();
    let a = add(&mut col, "A");
    let ab = add(&mut col, "A::B");
    let x = add(&mut col, "X");
    // Onto itself, onto a descendant, already there, top-level to top-level.
    assert_eq!(col.reparent_decks(&[a], Some(a)).unwrap().output, 0);
    assert_eq!(col.reparent_decks(&[a], Some(ab)).unwrap().output, 0);
    assert_eq!(col.reparent_decks(&[ab], Some(a)).unwrap().output, 0);
    let out = col.reparent_decks(&[x, DeckId(12345)], None).unwrap();
    assert_eq!(out.output, 0);
    assert!(out.changes.is_empty());
    // "A" onto "AB" is not "onto itself" (component-wise check, not a string prefix).
    let ab_top = add(&mut col, "AB");
    assert_eq!(col.reparent_decks(&[a], Some(ab_top)).unwrap().output, 1);
    assert_eq!(col.get_deck(ab).unwrap().unwrap().name, "AB::A::B");
    // Unknown target parent is an error, not a silent move to the top level.
    assert_eq!(
        col.reparent_decks(&[x], Some(DeckId(777)))
            .unwrap_err()
            .kind,
        AppErrorKind::NotFound
    );
}

#[test]
fn reparent_clash_appends_plus() {
    let mut col = col();
    let a = add(&mut col, "A");
    add(&mut col, "A::Kid");
    let kid = add(&mut col, "Kid");
    col.reparent_decks(&[kid], Some(a)).unwrap();
    assert_eq!(names(&col), ["A", "A::Kid", "A::Kid+", "Default"]);
}

// ---- tree ----

#[test]
fn deck_tree_is_sorted_unicase_with_levels() {
    let mut col = col();
    for name in ["b", "A::z", "A::Y", "a b", "A::Y::x", "Ä"] {
        add(&mut col, name);
    }
    let tree = col.deck_tree().unwrap();
    assert_eq!(tree.deck_id, DeckId(0));
    let top: Vec<&str> = tree.children.iter().map(|n| n.name.as_str()).collect();
    assert_eq!(top, ["A", "a b", "b", "Default", "Ä"]);
    let a = &tree.children[0];
    assert_eq!(a.level, 0);
    let kids: Vec<&str> = a.children.iter().map(|n| n.name.as_str()).collect();
    assert_eq!(kids, ["Y", "z"]);
    assert_eq!(a.children[0].level, 1);
    assert_eq!(a.children[0].children[0].name, "x");
    assert_eq!(a.children[0].children[0].level, 2);
}

#[test]
fn deck_tree_reports_collapsed_and_filtered_and_skips_orphans() {
    let mut col = col();
    let a = add(&mut col, "A");
    let f = add(&mut col, "F");
    make_filtered(&col, f);
    col.set_deck_collapsed(a, true, false).unwrap();
    // An orphan (parent missing) is left out until Check Database runs, like Anki.
    col.storage
        .db()
        .execute(
            "INSERT INTO decks VALUES (5, 'Gone\x1fOrphan', 0, 0, ?1, ?2)",
            [
                serde_json::to_string(&DeckCommon::default()).unwrap(),
                serde_json::to_string(&DeckKind::Normal(NormalDeck::default())).unwrap(),
            ],
        )
        .unwrap();
    let tree = col.deck_tree().unwrap();
    let top: Vec<(&str, bool, bool)> = tree
        .children
        .iter()
        .map(|n| (n.name.as_str(), n.collapsed, n.filtered))
        .collect();
    assert_eq!(
        top,
        [
            ("A", true, false),
            ("Default", false, false),
            ("F", false, true)
        ]
    );
}

#[test]
fn deck_and_child_ids_lists_the_subtree() {
    let mut col = col();
    let a = add(&mut col, "A");
    let b = add(&mut col, "A::B");
    let c = add(&mut col, "a::B::C");
    add(&mut col, "AB");
    add(&mut col, "A B");
    assert_eq!(col.deck_and_child_ids(a).unwrap(), [a, b, c]);
    assert_eq!(col.deck_and_child_ids(c).unwrap(), [c]);
    assert_eq!(
        col.deck_and_child_ids(DeckId(4)).unwrap_err().kind,
        AppErrorKind::NotFound
    );
}

// ---- update / collapse / current deck ----

#[test]
fn update_deck_saves_settings_and_reports_changes() {
    let mut col = col();
    let id = add(&mut col, "A");
    let mut deck = col.get_deck(id).unwrap().unwrap();
    let DeckKind::Normal(normal) = &mut deck.kind else {
        panic!("normal deck expected")
    };
    normal.description = "Hello".into();
    normal.new_limit = Some(5);
    let out = col.update_deck(deck.clone()).unwrap();
    assert_eq!(out.op, Op::UpdateDeck);
    assert!(out.changes.decks && out.changes.study_queues);
    let stored = col.get_deck(id).unwrap().unwrap();
    assert_eq!(stored.kind, deck.kind);
    // Saving the same deck again is a no-op.
    assert!(col.update_deck(stored).unwrap().changes.is_empty());
}

#[test]
fn update_deck_validates() {
    let mut col = col();
    let id = add(&mut col, "A");
    let deck = col.get_deck(id).unwrap().unwrap();
    let mut filtered = deck.clone();
    filtered.kind = filtered_kind();
    assert_eq!(
        col.update_deck(filtered).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
    let mut bad_preset = deck.clone();
    bad_preset.kind = DeckKind::Normal(NormalDeck {
        config_id: DeckConfigId(42),
        ..NormalDeck::default()
    });
    assert_eq!(
        col.update_deck(bad_preset).unwrap_err().kind,
        AppErrorKind::NotFound
    );
    let mut missing = deck;
    missing.id = DeckId(999);
    assert_eq!(
        col.update_deck(missing).unwrap_err().kind,
        AppErrorKind::NotFound
    );
}

#[test]
fn update_deck_can_rename() {
    let mut col = col();
    let id = add(&mut col, "A");
    add(&mut col, "A::kid");
    let mut deck = col.get_deck(id).unwrap().unwrap();
    deck.name = "B".into();
    col.update_deck(deck).unwrap();
    assert_eq!(names(&col), ["B", "B::kid", "Default"]);
}

/// #59: a screen that read the deck before a review, a rename and another setting's change saves
/// only its own edit (Anki rslib/src/deckconfig/update.rs:243-250 edits the deck as stored).
#[test]
fn saving_a_screens_edits_keeps_what_changed_meanwhile() {
    let mut col = col();
    let id = add(&mut col, "A");
    add(&mut col, "A::kid");
    let base = col.get_deck(id).unwrap().unwrap();

    let delta = StudiedDelta {
        new: 2,
        review: 7,
        learning: 1,
        millis: 9000,
    };
    col.transact(Op::AnswerCard, |col| {
        col.update_deck_studied_counts(id, 12, delta)
    })
    .unwrap();
    col.set_deck_collapsed(id, true, false).unwrap();
    col.rename_deck(id, "B").unwrap();
    let mut other = col.get_deck(id).unwrap().unwrap();
    if let DeckKind::Normal(normal) = &mut other.kind {
        normal.description = "Written elsewhere".into();
    }
    col.update_deck(other).unwrap();
    let common = col.get_deck(id).unwrap().unwrap().common;
    assert_eq!((common.new_studied, common.review_studied), (2, 7));

    let mut edited = base.clone();
    if let DeckKind::Normal(normal) = &mut edited.kind {
        normal.new_limit = Some(5);
        normal.desired_retention = Some(0.8);
    }
    let out = col.save_deck_edits(edited, &base).unwrap();
    assert_eq!(out.op, Op::UpdateDeck);
    let now = col.get_deck(id).unwrap().unwrap();
    assert_eq!(now.common, common, "today's counts and collapsing stay");
    assert_eq!(names(&col), ["B", "B::kid", "Default"]);
    let DeckKind::Normal(normal) = &now.kind else {
        panic!("normal deck expected")
    };
    assert_eq!(normal.description, "Written elsewhere");
    assert_eq!(
        (normal.new_limit, normal.desired_retention),
        (Some(5), Some(0.8))
    );

    // Taking a value back to "none" is an edit too; an unchanged screen writes nothing.
    let base = now.clone();
    let mut edited = now;
    if let DeckKind::Normal(normal) = &mut edited.kind {
        normal.new_limit = None;
    }
    col.save_deck_edits(edited, &base).unwrap();
    let now = col.get_deck(id).unwrap().unwrap();
    assert!(matches!(&now.kind, DeckKind::Normal(n) if n.new_limit.is_none()));
    assert!(
        col.save_deck_edits(base.clone(), &base)
            .unwrap()
            .changes
            .is_empty()
    );
}

#[test]
fn saving_edits_renames_when_the_screen_did_and_checks_the_deck() {
    let mut col = col();
    let id = add(&mut col, "A");
    let base = col.get_deck(id).unwrap().unwrap();
    let mut edited = base.clone();
    edited.name = "C".into();
    col.save_deck_edits(edited.clone(), &base).unwrap();
    assert_eq!(names(&col), ["C", "Default"]);
    edited.id = DeckId::DEFAULT;
    assert_eq!(
        col.save_deck_edits(edited, &base).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
}

#[test]
fn set_deck_collapsed_targets_study_or_browser_tree() {
    let mut col = col();
    let id = add(&mut col, "A");
    let out = col.set_deck_collapsed(id, true, true).unwrap();
    assert!(out.changes.decks && !out.changes.study_queues);
    let common = col.get_deck(id).unwrap().unwrap().common;
    assert!(common.browser_collapsed && !common.study_collapsed);
    assert!(
        col.set_deck_collapsed(id, true, true)
            .unwrap()
            .changes
            .is_empty()
    );
    col.set_deck_collapsed(id, true, false).unwrap();
    assert!(col.get_deck(id).unwrap().unwrap().common.study_collapsed);
}

#[test]
fn set_current_deck_writes_cur_deck() {
    let mut col = col();
    let id = add(&mut col, "A");
    let out = col.set_current_deck(id).unwrap();
    assert_eq!(out.op, Op::SetCurrentDeck);
    assert!(out.changes.config && out.changes.study_queues);
    assert_eq!(col.current_deck_id().unwrap(), id);
    assert!(col.set_current_deck(id).unwrap().changes.is_empty());
    assert_eq!(
        col.set_current_deck(DeckId(5)).unwrap_err().kind,
        AppErrorKind::NotFound
    );
}

// ---- daily counters (ANALYSIS §9.2: counters reset when last_day_studied != today) ----

#[test]
fn studied_counts_accumulate_and_reset_on_a_new_day() {
    let mut col = col();
    let id = add(&mut col, "A");
    col.set_deck_collapsed(id, true, false).unwrap();
    let delta = StudiedDelta {
        new: 2,
        review: 3,
        learning: 1,
        millis: 4_000,
    };
    col.update_deck_studied_counts(id, 10, delta).unwrap();
    col.update_deck_studied_counts(id, 10, delta).unwrap();
    let c = col.get_deck(id).unwrap().unwrap().common;
    assert_eq!(
        (
            c.last_day_studied,
            c.new_studied,
            c.review_studied,
            c.learning_studied
        ),
        (10, 4, 6, 2)
    );
    assert_eq!(c.milliseconds_studied, 8_000);
    // A new day: counters restart from zero, collapse state is kept.
    col.update_deck_studied_counts(
        id,
        11,
        StudiedDelta {
            new: -1,
            ..StudiedDelta::default()
        },
    )
    .unwrap();
    let c = col.get_deck(id).unwrap().unwrap().common;
    assert_eq!(
        c,
        DeckCommon {
            study_collapsed: true,
            last_day_studied: 11,
            new_studied: -1,
            ..DeckCommon::default()
        }
    );
    assert_eq!(
        col.update_deck_studied_counts(DeckId(3), 11, delta)
            .unwrap_err()
            .kind,
        AppErrorKind::NotFound
    );
}

/// CCR-2 (ANALYSIS §9.2): answering in A::B::C bumps A, A::B and A::B::C; each deck applies
/// its own new-day reset; siblings are untouched.
#[test]
fn studied_counts_also_apply_to_every_ancestor() {
    let mut col = col();
    let c = add(&mut col, "A::B::C");
    let a = col.get_deck_by_name("A").unwrap().unwrap().id;
    let b = col.get_deck_by_name("A::B").unwrap().unwrap().id;
    let sibling = add(&mut col, "A::X");
    let one_new = StudiedDelta {
        new: 1,
        millis: 1_000,
        ..StudiedDelta::default()
    };
    // Day 9: only A::B is studied (A follows, C doesn't).
    col.update_deck_studied_counts(b, 9, one_new).unwrap();
    // Day 10: A::B::C studied twice.
    col.update_deck_studied_counts(c, 10, one_new).unwrap();
    col.update_deck_studied_counts(c, 10, one_new).unwrap();
    let common = |col: &Collection, id| col.get_deck(id).unwrap().unwrap().common;
    for id in [a, b, c] {
        let got = common(&col, id);
        assert_eq!(
            (
                got.last_day_studied,
                got.new_studied,
                got.milliseconds_studied
            ),
            (10, 2, 2_000),
            "deck {id}"
        );
    }
    assert_eq!(common(&col, sibling), DeckCommon::default());
}

// ---- remove (ANALYSIS §2: Default deck can't be deleted; graves) ----

#[test]
fn remove_deletes_subtree_cards_orphaned_notes_and_writes_graves() {
    let mut col = col();
    let a = add(&mut col, "A");
    let ab = add(&mut col, "A::B");
    let other = add(&mut col, "Other");
    // Note 1: both cards in the removed subtree. Note 2: one card survives elsewhere.
    add_note_with_cards(&col, 1, &[(11, a, DeckId(0)), (12, ab, DeckId(0))]);
    add_note_with_cards(&col, 2, &[(21, ab, DeckId(0)), (22, other, DeckId(0))]);
    let out = col.remove_decks(&[a], RemoveDeckCards::Delete).unwrap();
    assert_eq!(out.op, Op::RemoveDecks);
    assert_eq!(out.output, 3);
    assert!(out.changes.decks && out.changes.cards && out.changes.notes);
    assert_eq!(names(&col), ["Default", "Other"]);
    assert_eq!(int(&col, "SELECT count(*) FROM cards"), 1);
    assert_eq!(int(&col, "SELECT count(*) FROM notes"), 1);
    let graves = |kind: i64| {
        let mut stmt = col
            .storage
            .db()
            .prepare("SELECT oid FROM graves WHERE type = ?1 AND usn = -1 ORDER BY oid")
            .unwrap();
        stmt.query_map([kind], |r| r.get::<_, i64>(0))
            .unwrap()
            .collect::<std::result::Result<Vec<_>, _>>()
            .unwrap()
    };
    assert_eq!(graves(0), [11, 12, 21]);
    assert_eq!(graves(1), [1]);
    let mut decks = graves(2);
    decks.sort_unstable();
    let mut expected = vec![a.0, ab.0];
    expected.sort_unstable();
    assert_eq!(decks, expected);
}

#[test]
fn remove_can_move_cards_instead() {
    let mut col = col();
    let a = add(&mut col, "A");
    let ab = add(&mut col, "A::B");
    let keep = add(&mut col, "Keep");
    let cram = add(&mut col, "Cram");
    make_filtered(&col, cram);
    // Card 13 is borrowed by a filtered deck from A::B: its home deck follows the move.
    add_note_with_cards(
        &col,
        1,
        &[(11, a, DeckId(0)), (12, ab, DeckId(0)), (13, cram, ab)],
    );
    let out = col
        .remove_decks(&[a], RemoveDeckCards::MoveTo(keep))
        .unwrap();
    assert_eq!(out.output, 3);
    assert_eq!(int(&col, "SELECT count(*) FROM cards WHERE did = 0"), 0);
    assert_eq!(
        int(
            &col,
            &format!("SELECT count(*) FROM cards WHERE did = {}", keep.0)
        ),
        2
    );
    assert_eq!(int(&col, "SELECT odid FROM cards WHERE id = 13"), keep.0);
    assert_eq!(int(&col, "SELECT count(*) FROM cards WHERE usn = -1"), 3);
    assert_eq!(int(&col, "SELECT count(*) FROM notes"), 1);
    assert_eq!(int(&col, "SELECT count(*) FROM graves WHERE type != 2"), 0);
}

#[test]
fn remove_move_target_must_be_valid() {
    let mut col = col();
    let a = add(&mut col, "A");
    let ab = add(&mut col, "A::B");
    let f = add(&mut col, "F");
    make_filtered(&col, f);
    for (target, kind) in [
        (ab, AppErrorKind::InvalidInput),
        (f, AppErrorKind::InvalidInput),
        (DeckId(404), AppErrorKind::NotFound),
    ] {
        let err = col
            .remove_decks(&[a], RemoveDeckCards::MoveTo(target))
            .unwrap_err();
        assert_eq!(err.kind, kind);
    }
    assert_eq!(names(&col).len(), 4);
}

#[test]
fn default_deck_is_never_deleted_only_emptied_and_reset() {
    let mut col = col();
    col.rename_deck(DeckId::DEFAULT, "Parent::Mine").unwrap();
    let parent = col.get_deck_by_name("Parent").unwrap().unwrap().id;
    add_note_with_cards(&col, 1, &[(11, DeckId::DEFAULT, DeckId(0))]);
    let out = col
        .remove_decks(&[parent], RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(out.output, 1);
    let default = col.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    assert_eq!(default.name, "Default");
    assert_eq!(names(&col), ["Default"]);
    assert_eq!(
        int(
            &col,
            "SELECT count(*) FROM graves WHERE type = 2 AND oid = 1"
        ),
        0
    );
    // Removing Default directly keeps it too.
    let out = col
        .remove_decks(&[DeckId::DEFAULT], RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(out.output, 0);
    assert!(col.get_deck(DeckId::DEFAULT).unwrap().is_some());
}

#[test]
fn remove_resets_current_deck_and_per_deck_config() {
    let mut col = col();
    let a = add(&mut col, "A");
    col.set_current_deck(a).unwrap();
    col.set_config_json(&format!("_deck_{a}_lastNotetype"), serde_json::json!(7))
        .unwrap();
    col.set_config_json("_deck_1_lastNotetype", serde_json::json!(8))
        .unwrap();
    let out = col.remove_decks(&[a], RemoveDeckCards::Delete).unwrap();
    assert!(out.changes.config);
    assert_eq!(col.current_deck_id().unwrap(), DeckId::DEFAULT);
    assert_eq!(
        col.get_config_json(&format!("_deck_{a}_lastNotetype"))
            .unwrap(),
        None
    );
    assert!(
        col.get_config_json("_deck_1_lastNotetype")
            .unwrap()
            .is_some()
    );
}

/// DECK-DELETE-AUX: the config text of each key in `keys` (None if absent).
fn config_texts(col: &Collection, keys: &[String]) -> Vec<Option<String>> {
    keys.iter()
        .map(|k| col.storage.get_config_text(k).unwrap())
        .collect()
}

fn put_config_raw(col: &Collection, key: &str) {
    col.storage
        .set_config_text(key, "\"v\"", Usn(0), crate::time::TimestampSecs(0))
        .unwrap();
}

#[test]
fn remove_clears_aux_config_of_every_removed_deck() {
    // DECK-DELETE-AUX: Anki's `remove_single_deck` runs `clear_aux_config_for_deck` for each
    // removed deck, children and filtered ones included (rslib/src/decks/remove.rs:27-50, :35).
    let mut col = col();
    let a = add(&mut col, "A");
    let child = add(&mut col, "A::Child");
    let cram = add(&mut col, "A::Cram");
    make_filtered(&col, cram);
    let other = add(&mut col, "Other");
    let keys = |id: DeckId| {
        vec![
            format!("_deck_{}_lastNotetype", id.0),
            format!("athena.interop.other.deck.{}", id.0),
        ]
    };
    let own: Vec<String> = [a, child, cram].into_iter().flat_map(keys).collect();
    for key in own.iter().chain(&keys(other)) {
        put_config_raw(&col, key);
    }
    let out = col.remove_decks(&[a], RemoveDeckCards::Delete).unwrap();
    assert!(out.changes.config);
    assert_eq!(config_texts(&col, &own), vec![None; own.len()]);
    assert_eq!(
        config_texts(&col, &keys(other)),
        vec![Some("\"v\"".to_owned()); 2]
    );
}

#[test]
fn removing_default_clears_its_aux_keys_but_keeps_its_addon_blob() {
    // DECK-DELETE-AUX: Default is reset, not deleted. Anki clears its `_deck_1_` keys
    // (remove.rs:35) but keeps the add-on data, which lives in the deck row it clones
    // (remove.rs:39; decks.proto:70 `bytes other = 255`).
    let mut col = col();
    let cleared = "_deck_1_lastNotetype".to_owned();
    let kept = vec![
        "_deck_1_".to_owned(),
        "athena.interop.other.deck.1".to_owned(),
    ];
    for key in kept.iter().chain([&cleared]) {
        put_config_raw(&col, key);
    }
    let out = col
        .remove_decks(&[DeckId::DEFAULT], RemoveDeckCards::Delete)
        .unwrap();
    assert!(out.changes.config);
    assert_eq!(col.storage.get_config_text(&cleared).unwrap(), None);
    assert_eq!(config_texts(&col, &kept), vec![Some("\"v\"".to_owned()); 2]);
}

#[test]
fn remove_empties_filtered_decks_holding_cards() {
    // ANALYSIS §18 (P12.01): removing a filtered deck first returns its cards home.
    let mut col = col();
    let home = add(&mut col, "Home");
    let cram = add(&mut col, "Cram");
    make_filtered(&col, cram);
    add_note_with_cards(&col, 1, &[(11, cram, home)]);
    let out = col.remove_decks(&[cram], RemoveDeckCards::Delete).unwrap();
    assert_eq!(out.output, 0, "returned cards are not counted as removed");
    assert_eq!(col.get_deck(cram).unwrap(), None);
    assert_eq!(int(&col, "SELECT did FROM cards WHERE id = 11"), home.0);
    assert_eq!(int(&col, "SELECT odid FROM cards WHERE id = 11"), 0);
    col.undo().unwrap();
    assert!(col.get_deck(cram).unwrap().is_some());
    assert_eq!(int(&col, "SELECT did FROM cards WHERE id = 11"), cram.0);
    // An empty filtered deck can be removed.
    col.storage.db().execute("DELETE FROM cards", []).unwrap();
    assert_eq!(
        col.remove_decks(&[cram], RemoveDeckCards::Delete)
            .unwrap()
            .output,
        0
    );
    assert_eq!(col.get_deck(cram).unwrap(), None);
}

#[test]
fn remove_unknown_ids_is_a_no_op() {
    let mut col = col();
    let out = col
        .remove_decks(&[DeckId(5), DeckId(6)], RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(out.output, 0);
    assert!(out.changes.is_empty());
}

#[test]
fn failed_op_rolls_back_every_write() {
    let mut col = col();
    let a = add(&mut col, "A");
    add_note_with_cards(&col, 1, &[(11, a, DeckId(0))]);
    let cram = add(&mut col, "Cram");
    make_filtered(&col, cram);
    add_note_with_cards(&col, 2, &[(21, cram, a)]);
    let before = col.modified().unwrap();
    let dump = |col: &Collection, table: &str| -> Vec<String> {
        let mut stmt = col
            .storage
            .db()
            .prepare(&format!("SELECT * FROM {table} ORDER BY 1"))
            .unwrap();
        let n = stmt.column_count();
        stmt.query_map([], |r| {
            Ok((0..n)
                .map(|i| format!("{:?}", r.get_ref(i).unwrap()))
                .collect::<Vec<_>>()
                .join("|"))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
    };
    let tables = ["cards", "decks", "graves"].map(|t| dump(&col, t));
    // Saving Cram with a search that matches nothing first writes (the deck row, then every
    // card returned home by the rebuild's empty step) and only then fails: "no cards matched".
    let mut update = col.get_or_create_filtered_deck(cram).unwrap();
    update.name = "Renamed".into();
    update.config.search_terms[0].search = "deck:NoSuchDeck".into();
    let err = col.add_or_update_filtered_deck(update).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(["cards", "decks", "graves"].map(|t| dump(&col, t)), tables);
    assert_eq!(int(&col, "SELECT did FROM cards WHERE id = 21"), cram.0);
    assert_eq!(col.modified().unwrap(), before);
}

#[test]
fn ops_bump_collection_mtime() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    clock.advance_secs(5);
    add(&mut col, "A");
    assert_eq!(col.modified().unwrap(), clock.now_millis());
}
