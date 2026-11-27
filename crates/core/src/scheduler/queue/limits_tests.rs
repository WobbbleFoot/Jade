//! Limit tree tests (ANALYSIS §9.2 RULE).

use std::collections::HashMap;

use super::*;
use crate::config::BoolKey;
use crate::deckconfig::DeckConfigInner;
use crate::decks::{DayLimit, DeckCommon, FilteredDeck};
use crate::ids::Usn;
use crate::scheduler::filtered::CustomStudyRequest;
use crate::time::FixedClock;
use crate::time::TimestampSecs;

const TODAY: u32 = 100;

fn preset(id: i64, new: u32, review: u32) -> DeckConfig {
    DeckConfig {
        id: DeckConfigId(id),
        name: format!("p{id}"),
        mtime: TimestampSecs(0),
        usn: Usn(0),
        inner: DeckConfigInner {
            new_per_day: new,
            reviews_per_day: review,
            ..DeckConfigInner::default()
        },
    }
}

fn presets(list: &[DeckConfig]) -> HashMap<DeckConfigId, DeckConfig> {
    list.iter().map(|c| (c.id, c.clone())).collect()
}

fn deck(id: i64, name: &str, config: i64) -> Deck {
    Deck {
        id: DeckId(id),
        name: name.into(),
        mtime: TimestampSecs(0),
        usn: Usn(0),
        common: DeckCommon::default(),
        kind: DeckKind::Normal(NormalDeck {
            config_id: DeckConfigId(config),
            ..NormalDeck::default()
        }),
    }
}

fn studied(mut d: Deck, day: u32, new: i32, review: i32) -> Deck {
    d.common.last_day_studied = day;
    d.common.new_studied = new;
    d.common.review_studied = review;
    d
}

fn normal(d: &mut Deck) -> &mut NormalDeck {
    match &mut d.kind {
        DeckKind::Normal(n) => n,
        DeckKind::Filtered(_) => unreachable!(),
    }
}

fn build(
    selected: i64,
    decks: &[Deck],
    p: &[DeckConfig],
    ignore: bool,
    all_parents: bool,
) -> LimitTreeMap {
    LimitTreeMap::build(
        DeckId(selected),
        decks,
        &presets(p),
        TODAY,
        ignore,
        all_parents,
    )
    .unwrap()
}

#[test]
fn preset_limits_minus_studied_today() {
    let decks = [studied(deck(1, "A", 1), TODAY, 3, 10)];
    let t = build(1, &decks, &[preset(1, 20, 200)], true, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 17);
    assert_eq!(t.remaining(DeckId(1), LimitKind::Review), 190);
}

#[test]
fn counters_from_another_day_are_ignored() {
    let decks = [studied(deck(1, "A", 1), TODAY - 1, 20, 200)];
    let t = build(1, &decks, &[preset(1, 20, 200)], true, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 20);
    assert_eq!(t.remaining(DeckId(1), LimitKind::Review), 200);
}

#[test]
fn negative_counters_from_custom_study_raise_limits() {
    let decks = [studied(deck(1, "A", 1), TODAY, -15, 5)];
    let t = build(1, &decks, &[preset(1, 20, 200)], true, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 35);
    assert_eq!(t.remaining(DeckId(1), LimitKind::Review), 195);
}

#[test]
fn overrides_today_only_then_deck_then_preset() {
    let mut d = deck(1, "A", 1);
    normal(&mut d).new_limit = Some(5);
    normal(&mut d).review_limit = Some(50);
    let t = build(1, &[d.clone()], &[preset(1, 20, 200)], true, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 5);
    assert_eq!(t.remaining(DeckId(1), LimitKind::Review), 50);

    normal(&mut d).new_limit_today = Some(DayLimit {
        limit: 7,
        today: TODAY,
    });
    normal(&mut d).review_limit_today = Some(DayLimit {
        limit: 70,
        today: TODAY,
    });
    let t = build(1, &[d.clone()], &[preset(1, 20, 200)], true, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 7);
    assert_eq!(t.remaining(DeckId(1), LimitKind::Review), 70);

    // A stale today-only override falls back to the deck override.
    normal(&mut d).new_limit_today = Some(DayLimit {
        limit: 7,
        today: TODAY - 1,
    });
    let t = build(1, &[d], &[preset(1, 20, 200)], true, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 5);
}

#[test]
fn review_limit_caps_new_unless_ignored() {
    let decks = [studied(deck(1, "A", 1), TODAY, 2, 5)];
    // review = 10 - 5 - 2 (new count against reviews) = 3; new = min(20 - 2, 3) = 3
    let t = build(1, &decks, &[preset(1, 20, 10)], false, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::Review), 3);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 3);
    let t = build(1, &decks, &[preset(1, 20, 10)], true, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::Review), 5);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 18);
}

#[test]
fn taking_a_new_card_consumes_review_limit_when_capped() {
    let decks = [deck(1, "A", 1)];
    let mut t = build(1, &decks, &[preset(1, 5, 3)], false, false);
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 3);
    t.decrement_deck_and_parent_limits(DeckId(1), LimitKind::New);
    assert_eq!(t.remaining(DeckId(1), LimitKind::Review), 2);
    t.decrement_deck_and_parent_limits(DeckId(1), LimitKind::Review);
    t.decrement_deck_and_parent_limits(DeckId(1), LimitKind::Review);
    assert!(t.root_limit_reached(LimitKind::Review));
    assert!(t.root_limit_reached(LimitKind::New));

    let mut t = build(1, &decks, &[preset(1, 5, 3)], true, false);
    for _ in 0..3 {
        t.decrement_deck_and_parent_limits(DeckId(1), LimitKind::Review);
    }
    assert!(t.root_limit_reached(LimitKind::Review));
    assert_eq!(t.remaining(DeckId(1), LimitKind::New), 5);
}

#[test]
fn subdeck_limited_by_selected_deck_and_decrements_ancestors() {
    let decks = [
        deck(1, "P", 1),
        deck(2, "P::A", 2),
        deck(3, "P::B", 2),
        deck(4, "P::A::X", 2),
    ];
    let mut t = build(
        1,
        &decks,
        &[preset(1, 3, 100), preset(2, 2, 100)],
        true,
        false,
    );
    assert_eq!(t.remaining(DeckId(4), LimitKind::New), 2);
    t.decrement_deck_and_parent_limits(DeckId(4), LimitKind::New);
    assert_eq!(t.own_limits(DeckId(2)).unwrap().new, 1);
    assert_eq!(t.own_limits(DeckId(1)).unwrap().new, 2);
    t.decrement_deck_and_parent_limits(DeckId(2), LimitKind::New);
    assert!(t.limit_reached(DeckId(4), LimitKind::New));
    assert!(t.limit_reached(DeckId(2), LimitKind::New));
    assert!(!t.limit_reached(DeckId(3), LimitKind::New));
    t.decrement_deck_and_parent_limits(DeckId(3), LimitKind::New);
    // Parent exhausted: sibling B still has its own room but can't take more.
    assert_eq!(t.own_limits(DeckId(3)).unwrap().new, 1);
    assert!(t.limit_reached(DeckId(3), LimitKind::New));
    assert!(t.root_limit_reached(LimitKind::New));
}

#[test]
fn parents_of_selected_deck_only_with_option() {
    let decks = [deck(1, "P", 1), deck(2, "P::C", 2), deck(3, "Q", 1)];
    let p = [preset(1, 1, 5), preset(2, 20, 200)];
    let t = build(2, &decks, &p, true, false);
    assert_eq!(t.root(), DeckId(2));
    assert!(!t.contains(DeckId(1)) && !t.contains(DeckId(3)));
    assert_eq!(t.remaining(DeckId(2), LimitKind::New), 20);
    let t = build(2, &decks, &p, true, true);
    assert_eq!(t.remaining(DeckId(2), LimitKind::New), 1);
    assert_eq!(t.remaining(DeckId(2), LimitKind::Review), 5);
}

#[test]
fn filtered_decks_and_unknown_decks() {
    let f = Deck {
        kind: DeckKind::Filtered(FilteredDeck {
            reschedule: true,
            search_terms: vec![],
            preview_again_secs: 0,
            preview_hard_secs: 0,
            preview_good_secs: 0,
        }),
        ..deck(9, "F", 1)
    };
    let t = build(9, &[f], &[preset(1, 1, 1)], false, false);
    assert_eq!(t.remaining(DeckId(9), LimitKind::New), UNLIMITED);
    assert!(t.limit_reached(DeckId(42), LimitKind::New));
    assert!(LimitTreeMap::build(DeckId(42), &[], &HashMap::new(), TODAY, false, false).is_err());
}

#[test]
fn collection_tree_respects_custom_study_bumps_and_prefs() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(1_710_084_600)).unwrap();
    let child = col.add_deck("P::C").unwrap().output;
    let parent = col.get_deck_by_name("P").unwrap().unwrap().id;
    col.custom_study(parent, CustomStudyRequest::NewLimitDelta(15))
        .unwrap();
    // Default preset: 20 new / 200 reviews; the +15 bump changes P only (Anki 26.09.4, P15.07):
    // C keeps its own 20 and is capped by its parent's 35.
    col.set_bool(BoolKey::NewCardsIgnoreReviewLimit, true)
        .unwrap();
    let t = col.limit_tree(child).unwrap();
    assert_eq!(t.remaining(child, LimitKind::New), 20);
    col.set_bool(BoolKey::NewCardsIgnoreReviewLimit, false)
        .unwrap();
    let t = col.limit_tree(parent).unwrap();
    // Reviews: 200 - (-15 new) = 215 when new cards count against reviews.
    assert_eq!(t.remaining(parent, LimitKind::Review), 215);
    assert_eq!(t.remaining(parent, LimitKind::New), 35);
    assert_eq!(t.remaining(child, LimitKind::New), 20);
}
