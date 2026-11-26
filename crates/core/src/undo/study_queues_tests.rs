//! WIRE-SQ: every edit that changes what is due or the limits sets `OpChanges::study_queues`
//! (the session engine, P05.04, rebuilds its cached queues on that flag).

use crate::collection::Collection;
use crate::config::{BoolKey, ConfigKey};
use crate::decks::{DayLimit, DeckKind, NormalDeck, StudiedDelta};
use crate::ids::{DeckConfigId, DeckId};
use crate::ops::Op;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

/// Applies `edit` to deck 1 through `update_deck`; returns `study_queues`.
fn edit_default_deck(col: &mut Collection, edit: impl FnOnce(&mut NormalDeck)) -> bool {
    let mut deck = col.get_deck(DeckId(1)).unwrap().unwrap();
    match &mut deck.kind {
        DeckKind::Normal(normal) => edit(normal),
        DeckKind::Filtered(_) => panic!("filtered"),
    }
    let out = col.update_deck(deck).unwrap();
    assert!(out.changes.decks);
    out.changes.study_queues
}

#[test]
fn scheduling_config_set_inside_an_op_flags_queues() {
    let mut col = col();
    let out = col
        .transact(Op::UpdateConfig, |col| {
            col.set_config(ConfigKey::Rollover, &5u8)
        })
        .unwrap();
    assert!(out.changes.config && out.changes.study_queues);
    assert!(col.undo().unwrap().changes.study_queues);
}

#[test]
fn non_scheduling_config_does_not_flag_queues() {
    let mut col = col();
    let out = col
        .set_config_json("savedSearches", serde_json::json!({}))
        .unwrap();
    assert!(out.changes.config && !out.changes.study_queues);
}

#[test]
fn scheduling_bool_flags_queues() {
    let mut col = col();
    let current = col.get_bool(BoolKey::NewCardsIgnoreReviewLimit).unwrap();
    let out = col
        .set_bool(BoolKey::NewCardsIgnoreReviewLimit, !current)
        .unwrap();
    assert!(out.changes.study_queues);
}

#[test]
fn preferences_rollover_and_learn_ahead_flag_queues() {
    let mut col = col();
    let mut prefs = col.get_preferences().unwrap();
    prefs.rollover = (prefs.rollover + 1) % 24;
    assert!(
        col.set_preferences(prefs.clone())
            .unwrap()
            .changes
            .study_queues
    );
    prefs.learn_ahead_mins += 5;
    assert!(col.set_preferences(prefs).unwrap().changes.study_queues);
}

#[test]
fn preset_update_and_remove_flag_queues_add_does_not() {
    let mut col = col();
    let added = col.add_deck_config("Other", None).unwrap();
    assert!(!added.changes.study_queues);
    let mut config = col.get_deck_config(DeckConfigId(1)).unwrap().unwrap();
    config.inner.new_per_day += 1;
    let out = col.update_deck_config(config).unwrap();
    assert!(out.changes.deck_config && out.changes.study_queues);
    assert!(col.undo().unwrap().changes.study_queues);
    // Removing a preset in use moves its decks to Default (unused: see deckconfig tests).
    assert!(edit_default_deck(&mut col, |n| n.config_id = added.output));
    let removed = col.remove_deck_config(added.output).unwrap();
    assert!(removed.changes.study_queues);
}

#[test]
fn deck_limit_overrides_flag_queues() {
    let mut col = col();
    assert!(edit_default_deck(&mut col, |n| n.review_limit = Some(50)));
    assert!(edit_default_deck(&mut col, |n| n.new_limit = Some(5)));
    assert!(edit_default_deck(&mut col, |n| {
        n.review_limit_today = Some(DayLimit { limit: 7, today: 3 });
    }));
    assert!(edit_default_deck(&mut col, |n| {
        n.new_limit_today = Some(DayLimit { limit: 2, today: 3 });
    }));
    assert!(col.undo().unwrap().changes.study_queues);
}

#[test]
fn custom_study_bump_flags_queues_but_answering_does_not() {
    let mut col = col();
    let bump = StudiedDelta {
        new: -10,
        ..StudiedDelta::default()
    };
    // Custom study "increase today's new limit" (P12.01) runs as its own op.
    let out = col
        .transact(Op::Custom("ops.customStudy".into()), |col| {
            col.update_deck_studied_counts(DeckId(1), 3, bump)
        })
        .unwrap();
    assert!(out.changes.decks && out.changes.study_queues);

    // Answering bumps the same counters but updates its queue in place.
    let one = StudiedDelta {
        new: 1,
        ..StudiedDelta::default()
    };
    let out = col
        .transact(Op::AnswerCard, |col| {
            col.update_deck_studied_counts(DeckId(1), 3, one)
        })
        .unwrap();
    assert!(out.changes.decks && !out.changes.study_queues);
}

#[test]
fn collapsing_a_deck_does_not_flag_queues() {
    let mut col = col();
    for browser in [false, true] {
        let out = col.set_deck_collapsed(DeckId(1), true, browser).unwrap();
        assert!(out.changes.decks && !out.changes.study_queues);
    }
}
