//! Deck options preset tests (P01.05). ANALYSIS §3.6.

use super::*;
use crate::decks::{DeckKind, FilteredDeck};
use crate::error::AppErrorKind;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn add_preset(col: &mut Collection, name: &str) -> DeckConfigId {
    col.add_deck_config(name, None).unwrap().output
}

/// Links deck `id` to preset `config`.
fn link(col: &mut Collection, id: DeckId, config: DeckConfigId) {
    let mut deck = col.get_deck(id).unwrap().unwrap();
    match &mut deck.kind {
        DeckKind::Normal(normal) => normal.config_id = config,
        DeckKind::Filtered(_) => panic!("filtered"),
    }
    col.update_deck(deck).unwrap();
}

fn linked_preset(col: &Collection, id: DeckId) -> DeckConfigId {
    match col.get_deck(id).unwrap().unwrap().kind {
        DeckKind::Normal(normal) => normal.config_id,
        DeckKind::Filtered(_) => panic!("filtered"),
    }
}

fn use_counts(col: &Collection) -> Vec<(String, u32)> {
    col.get_deck_configs()
        .unwrap()
        .into_iter()
        .map(|c| (c.config.name, c.use_count))
        .collect()
}

// ---- defaults (ANALYSIS §3.6) ----

/// Every field, by exhaustive destructuring: a new field fails to compile until listed here.
#[test]
fn defaults_match_analysis_3_6() {
    let DeckConfigInner {
        learn_steps,
        relearn_steps,
        new_per_day,
        reviews_per_day,
        new_per_day_minimum,
        initial_ease,
        easy_multiplier,
        hard_multiplier,
        lapse_multiplier,
        interval_multiplier,
        maximum_review_interval,
        minimum_lapse_interval,
        graduating_interval_good,
        graduating_interval_easy,
        new_card_insert_order,
        new_card_gather_priority,
        new_card_sort_order,
        review_order,
        new_mix,
        interday_learning_mix,
        leech_action,
        leech_threshold,
        cap_answer_time_to_secs,
        show_timer,
        stop_timer_on_answer,
        seconds_to_show_question,
        seconds_to_show_answer,
        question_action,
        answer_action,
        disable_autoplay,
        wait_for_audio,
        skip_question_when_replaying_answer,
        bury_new,
        bury_reviews,
        bury_interday_learning,
        desired_retention,
        fsrs_params_4,
        fsrs_params_5,
        fsrs_params_6,
        historical_retention,
        ignore_revlogs_before_date,
        param_search,
        easy_days_percentages,
    } = DeckConfigInner::default();
    assert_eq!(learn_steps, vec![1.0, 10.0]);
    assert_eq!(relearn_steps, vec![10.0]);
    assert_eq!(new_per_day, 20);
    assert_eq!(reviews_per_day, 200);
    assert_eq!(new_per_day_minimum, 0);
    assert_eq!(initial_ease, 2.5);
    assert_eq!(easy_multiplier, 1.3);
    assert_eq!(hard_multiplier, 1.2);
    assert_eq!(lapse_multiplier, 0.0);
    assert_eq!(interval_multiplier, 1.0);
    assert_eq!(maximum_review_interval, 36_500);
    assert_eq!(minimum_lapse_interval, 1);
    assert_eq!(graduating_interval_good, 1);
    assert_eq!(graduating_interval_easy, 4);
    assert_eq!(new_card_insert_order, NewCardInsertOrder::Due);
    assert_eq!(new_card_gather_priority, NewCardGatherPriority::Deck);
    assert_eq!(new_card_sort_order, NewCardSortOrder::Template);
    assert_eq!(review_order, ReviewCardOrder::Day);
    assert_eq!(new_mix, ReviewMix::MixWithReviews);
    assert_eq!(interday_learning_mix, ReviewMix::MixWithReviews);
    assert_eq!(leech_action, LeechAction::TagOnly);
    assert_eq!(leech_threshold, 8);
    assert_eq!(cap_answer_time_to_secs, 60);
    assert!(!show_timer);
    assert!(!stop_timer_on_answer);
    assert_eq!(seconds_to_show_question, 0.0);
    assert_eq!(seconds_to_show_answer, 0.0);
    assert_eq!(question_action, QuestionAction::ShowAnswer);
    assert_eq!(answer_action, AnswerAction::BuryCard);
    assert!(!disable_autoplay);
    assert!(wait_for_audio);
    assert!(!skip_question_when_replaying_answer);
    assert!(!bury_new);
    assert!(!bury_reviews);
    assert!(!bury_interday_learning);
    assert_eq!(desired_retention, 0.9);
    assert!(fsrs_params_4.is_empty());
    assert!(fsrs_params_5.is_empty());
    assert!(fsrs_params_6.is_empty());
    assert_eq!(historical_retention, 0.9);
    assert_eq!(ignore_revlogs_before_date, "");
    assert_eq!(param_search, "");
    assert_eq!(easy_days_percentages, vec![1.0; 7]);
}

#[test]
fn new_collection_has_the_default_preset_used_by_the_default_deck() {
    let col = col();
    let preset = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    assert_eq!(preset.name, "Default");
    assert_eq!(preset.inner, DeckConfigInner::default());
    assert_eq!((preset.mtime, preset.usn), (TimestampSecs(0), Usn(0)));
    assert_eq!(use_counts(&col), vec![("Default".to_owned(), 1)]);
    assert_eq!(col.get_deck_config(DeckConfigId(42)).unwrap(), None);
}

// ---- add / update ----

#[test]
fn added_preset_round_trips_and_is_a_local_change() {
    let mut col = col();
    let inner = DeckConfigInner {
        learn_steps: vec![0.5, 15.0, 1440.0],
        new_per_day: 7,
        review_order: ReviewCardOrder::RetrievabilityAscending,
        fsrs_params_6: vec![0.25; 21],
        easy_days_percentages: vec![1.0, 1.0, 1.0, 1.0, 1.0, 0.5, 0.0],
        ignore_revlogs_before_date: "2024-01-31".into(),
        ..DeckConfigInner::default()
    };
    let out = col
        .add_deck_config("  Japanese  ", Some(inner.clone()))
        .unwrap();
    assert_eq!(out.op, Op::AddDeckConfig);
    assert!(out.changes.deck_config && out.changes.mtime);
    assert!(
        !out.changes.study_queues,
        "an unused preset changes no queue"
    );
    let got = col.get_deck_config(out.output).unwrap().unwrap();
    assert_eq!(
        got,
        DeckConfig {
            id: out.output,
            name: "Japanese".into(),
            mtime: TimestampSecs(NOW),
            usn: Usn::PENDING,
            inner,
        }
    );
    // `None` = §3.6 defaults; ids are unique.
    let second = add_preset(&mut col, "Other");
    assert_ne!(second, out.output);
    assert_eq!(
        col.get_deck_config(second).unwrap().unwrap().inner,
        DeckConfigInner::default()
    );
}

#[test]
fn preset_names_must_not_be_empty_and_numbers_must_be_finite() {
    let mut col = col();
    let err = col.add_deck_config(" \t", None).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    let nan = DeckConfigInner {
        learn_steps: vec![1.0, f32::NAN],
        ..DeckConfigInner::default()
    };
    let err = col.add_deck_config("Bad", Some(nan.clone())).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    let mut preset = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    preset.inner = nan;
    let err = col.update_deck_config(preset).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(col.get_deck_configs().unwrap().len(), 1);
}

#[test]
fn update_saves_name_and_options_and_stamps_mtime_usn() {
    let mut col = col();
    let mut preset = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    preset.name = "Everything".into();
    preset.inner.new_per_day = 50;
    preset.inner.leech_action = LeechAction::Suspend;
    let out = col.update_deck_config(preset.clone()).unwrap();
    assert_eq!(out.op, Op::UpdateDeckConfig);
    assert!(out.changes.deck_config && out.changes.study_queues && out.changes.mtime);
    let got = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    assert_eq!(
        got,
        DeckConfig {
            mtime: TimestampSecs(NOW),
            usn: Usn::PENDING,
            ..preset
        }
    );
}

#[test]
fn unchanged_update_is_a_no_op() {
    let mut col = col();
    let preset = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    let modified = col.modified().unwrap();
    let out = col.update_deck_config(preset.clone()).unwrap();
    assert!(out.changes.is_empty());
    assert_eq!(col.modified().unwrap(), modified);
    // Not even mtime/usn are touched (synced versions keep winning).
    assert_eq!(
        col.get_deck_config(DeckConfigId::DEFAULT).unwrap(),
        Some(preset)
    );
}

#[test]
fn update_of_a_missing_preset_is_not_found() {
    let mut col = col();
    let mut preset = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    preset.id = DeckConfigId(99);
    let err = col.update_deck_config(preset).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(col.get_deck_config(DeckConfigId(99)).unwrap(), None);
}

// ---- saving a screen's edits (CCR-SAVE-BASE) ----

fn default_preset(col: &Collection) -> DeckConfig {
    col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap()
}

#[test]
fn saving_a_screens_edits_keeps_an_option_undone_meanwhile() {
    let mut col = col();
    let mut edited = default_preset(&col);
    edited.inner.new_per_day = 50;
    col.update_deck_config(edited).unwrap();
    let base = default_preset(&col);
    col.undo().unwrap();

    let mut edited = base.clone();
    edited.inner.leech_threshold = 5;
    let out = col.save_deck_config_edits(edited, &base).unwrap();
    assert_eq!(out.op, Op::UpdateDeckConfig);
    let now = default_preset(&col).inner;
    assert_eq!((now.new_per_day, now.leech_threshold), (20, 5));
}

#[test]
fn saving_a_screens_edits_keeps_a_name_and_fsrs_values_from_elsewhere() {
    let mut col = col();
    let base = default_preset(&col);
    let mut other = base.clone();
    other.name = "Synced".into();
    other.inner.fsrs_params_6 = vec![0.5; 21];
    other.inner.desired_retention = 0.85;
    col.update_deck_config(other.clone()).unwrap();

    let mut edited = base.clone();
    edited.inner.learn_steps = vec![5.0];
    col.save_deck_config_edits(edited.clone(), &base).unwrap();
    let now = default_preset(&col);
    assert_eq!(now.name, "Synced");
    assert_eq!(
        now.inner,
        DeckConfigInner {
            learn_steps: vec![5.0],
            ..other.inner
        }
    );

    // The screen's own rename is an edit; a screen without edits writes nothing.
    edited.name = "Mine".into();
    col.save_deck_config_edits(edited, &base).unwrap();
    assert_eq!(default_preset(&col).name, "Mine");
    let out = col.save_deck_config_edits(base.clone(), &base).unwrap();
    assert!(out.changes.is_empty());
}

#[test]
fn saving_a_screens_edits_checks_the_preset_and_its_values() {
    let mut col = col();
    let base = default_preset(&col);
    let mut other = base.clone();
    other.id = DeckConfigId(99);
    let err = col
        .save_deck_config_edits(other.clone(), &base)
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    let err = col
        .save_deck_config_edits(other.clone(), &other)
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    let mut nan = base.clone();
    nan.inner.interval_multiplier = f32::NAN;
    let err = col.save_deck_config_edits(nan, &base).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
}

// ---- parameters tuned in an older Anki (GAP-SCHED G7; Anki rslib/src/deckconfig/update.rs:96-106,
// 186-192) ----

/// Preset 1 with only `params` stored as the FSRS-5 set.
fn col_with_fsrs5_params(params: &[f32]) -> Collection {
    let mut col = col();
    let mut preset = default_preset(&col);
    preset.inner.fsrs_params_5 = params.to_vec();
    col.update_deck_config(preset).unwrap();
    col
}

#[test]
fn the_screen_shows_the_older_parameters_scheduling_uses() {
    let mut preset = default_preset(&col());
    assert!(preset.clone().shown().inner.fsrs_params_6.is_empty());
    preset.inner.fsrs_params_4 = vec![0.4; 17];
    assert_eq!(preset.clone().shown().inner.fsrs_params_6, [0.4; 17]);
    preset.inner.fsrs_params_5 = vec![0.5; 19];
    assert_eq!(preset.clone().shown().inner.fsrs_params_6, [0.5; 19]);
    // Scheduling passes over a damaged set, so the screen does too.
    preset.inner.fsrs_params_6 = vec![1.0; 5];
    assert_eq!(preset.clone().shown().inner.fsrs_params_6, [0.5; 19]);
    preset.inner.fsrs_params_6 = vec![0.6; 21];
    assert_eq!(preset.shown().inner.fsrs_params_6, [0.6; 21]);
}

#[test]
fn saving_another_option_keeps_the_older_parameters_as_they_are() {
    let mut col = col_with_fsrs5_params(&[0.5; 19]);
    let base = default_preset(&col).shown();
    let mut edited = base.clone();
    edited.inner.new_per_day = 50;
    col.save_deck_config_edits(edited, &base).unwrap();
    let now = default_preset(&col).inner;
    assert_eq!(now.new_per_day, 50);
    assert_eq!(now.fsrs_params_5, [0.5; 19]);
    assert!(now.fsrs_params_6.is_empty());
}

#[test]
fn emptying_the_parameters_goes_back_to_the_defaults() {
    let mut col = col_with_fsrs5_params(&[0.5; 19]);
    let base = default_preset(&col).shown();
    let mut edited = base.clone();
    edited.inner.fsrs_params_6.clear();
    col.save_deck_config_edits(edited.clone(), &base).unwrap();
    let now = default_preset(&col);
    assert!(now.inner.fsrs_params_5.is_empty());
    assert!(now.shown().inner.fsrs_params_6.is_empty());
    col.undo().unwrap();
    assert_eq!(default_preset(&col).inner.fsrs_params_5, [0.5; 19]);

    // Clone writes the screen's options, emptied field included, onto a new preset.
    let id = add_preset(&mut col, "Copy");
    let base = col.get_deck_config(id).unwrap().unwrap().shown();
    let copy = DeckConfig {
        inner: edited.inner,
        ..base.clone()
    };
    col.save_deck_config_edits(copy, &base).unwrap();
    let copy = col.get_deck_config(id).unwrap().unwrap();
    assert!(copy.shown().inner.fsrs_params_6.is_empty());
}

// ---- values out of range (Anki rslib/src/deckconfig/mod.rs:227-327) ----

fn stored_config(col: &Collection) -> serde_json::Value {
    let text: String = col
        .storage
        .db()
        .query_row("SELECT config FROM deck_config WHERE id = 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    serde_json::from_str(&text).unwrap()
}

/// Writes `value` for option `key` of preset 1, past every check.
fn store_option(col: &Collection, key: &str, value: f64) {
    let mut config = stored_config(col);
    assert!(config.get(key).is_some(), "{key}");
    config[key] = if value.fract() == 0.0 && config[key].is_u64() {
        serde_json::json!(value as u64)
    } else {
        serde_json::json!(value)
    };
    col.storage
        .db()
        .execute(
            "UPDATE deck_config SET config = ?1 WHERE id = 1",
            [config.to_string()],
        )
        .unwrap();
}

/// Each option with Anki's lowest and highest value: those are kept, one step beyond reads as
/// the default, or for the daily limits as the highest.
#[test]
fn presets_are_repaired_when_read() {
    let col = col();
    let defaults = serde_json::to_value(DeckConfigInner::default()).unwrap();
    let read = |key: &str| {
        let one = serde_json::to_value(default_preset(&col).inner).unwrap()[key].clone();
        let all = col.storage.get_all_deck_configs().unwrap().remove(0).inner;
        assert_eq!(serde_json::to_value(all).unwrap()[key], one, "{key}");
        one.as_f64().unwrap()
    };
    let near = |a: f64, b: f64| (a - b).abs() < 1e-6;
    for (key, low, high) in [
        ("newPerDay", 0.0, 9999.0),
        ("reviewsPerDay", 0.0, 9999.0),
        ("newPerDayMinimum", 0.0, 9999.0),
        ("initialEase", 1.31, 5.0),
        ("easyMultiplier", 1.0, 5.0),
        ("hardMultiplier", 0.5, 1.3),
        ("lapseMultiplier", 0.0, 1.0),
        ("intervalMultiplier", 0.5, 2.0),
        ("maximumReviewInterval", 1.0, 36_500.0),
        ("minimumLapseInterval", 1.0, 36_500.0),
        ("graduatingIntervalGood", 1.0, 36_500.0),
        ("graduatingIntervalEasy", 1.0, 36_500.0),
        ("leechThreshold", 1.0, 9999.0),
        ("capAnswerTimeToSecs", 1.0, 9999.0),
        ("desiredRetention", 0.7, 0.99),
        ("historicalRetention", 0.7, 0.97),
    ] {
        let default = defaults[key].as_f64().unwrap();
        let step = if defaults[key].is_u64() { 1.0 } else { 0.01 };
        for value in [low, high] {
            store_option(&col, key, value);
            assert!(near(read(key), value), "{key} {value}: {}", read(key));
        }
        for value in [low - step, high + step] {
            if value < 0.0 && step == 1.0 {
                continue;
            }
            // A daily limit above the highest is a wish for more, not a damaged number.
            let limit = ["newPerDay", "reviewsPerDay"].contains(&key) && value > high;
            let expected = if limit { high } else { default };
            store_option(&col, key, value);
            assert!(near(read(key), expected), "{key} {value}: {}", read(key));
        }
        store_option(&col, key, default);
    }
    // What the options screen offered before.
    store_option(&col, "reviewsPerDay", 99_999.0);
    assert!(near(read("reviewsPerDay"), 9999.0));
}

#[test]
fn a_repaired_preset_is_stored_only_when_it_is_saved() {
    let mut col = col();
    store_option(&col, "maximumReviewInterval", 0.0);
    let shown = default_preset(&col);
    assert_eq!(shown.inner.maximum_review_interval, 36_500);
    col.get_queued_cards(10, false).unwrap();
    let out = col.save_deck_config_edits(shown.clone(), &shown).unwrap();
    assert!(out.changes.is_empty());
    assert_eq!(stored_config(&col)["maximumReviewInterval"], 0);

    let mut edited = shown.clone();
    edited.inner.new_per_day = 21;
    col.save_deck_config_edits(edited, &shown).unwrap();
    assert_eq!(stored_config(&col)["maximumReviewInterval"], 36_500);
}

// ---- remove (preset 1 undeletable; decks fall back to preset 1) ----

#[test]
fn default_preset_cannot_be_removed() {
    let mut col = col();
    let err = col.remove_deck_config(DeckConfigId::DEFAULT).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert!(
        col.get_deck_config(DeckConfigId::DEFAULT)
            .unwrap()
            .is_some()
    );
    let err = col.remove_deck_config(DeckConfigId(99)).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}

#[test]
fn removing_a_preset_moves_its_decks_to_the_default_preset() {
    let mut col = col();
    let japanese = add_preset(&mut col, "Japanese");
    let other = add_preset(&mut col, "Other");
    let a = col.add_deck("A").unwrap().output;
    let b = col.add_deck("A::B").unwrap().output;
    let c = col.add_deck("C").unwrap().output;
    link(&mut col, a, japanese);
    link(&mut col, b, japanese);
    link(&mut col, c, other);
    assert_eq!(
        use_counts(&col),
        vec![
            ("Default".to_owned(), 1),
            ("Japanese".to_owned(), 2),
            ("Other".to_owned(), 1),
        ]
    );
    col.storage
        .db()
        .execute("UPDATE col SET scm = 0", [])
        .unwrap();

    let out = col.remove_deck_config(japanese).unwrap();
    assert_eq!(out.op, Op::RemoveDeckConfig);
    assert!(out.changes.deck_config && out.changes.decks && out.changes.study_queues);
    assert_eq!(col.get_deck_config(japanese).unwrap(), None);
    assert_eq!(linked_preset(&col, a), DeckConfigId::DEFAULT);
    assert_eq!(linked_preset(&col, b), DeckConfigId::DEFAULT);
    assert_eq!(linked_preset(&col, c), other);
    let moved = col.get_deck(a).unwrap().unwrap();
    assert_eq!((moved.mtime, moved.usn), (TimestampSecs(NOW), Usn::PENDING));
    assert_eq!(
        use_counts(&col),
        vec![("Default".to_owned(), 3), ("Other".to_owned(), 1)]
    );
    // Like Anki: no preset graves exist, so removal forces a full sync.
    assert_eq!(col.schema_modified().unwrap(), col.now_millis());
}

#[test]
fn removing_an_unused_preset_leaves_decks_and_queues_alone() {
    let mut col = col();
    let unused = add_preset(&mut col, "Unused");
    let out = col.remove_deck_config(unused).unwrap();
    assert!(out.changes.deck_config);
    assert!(!out.changes.decks && !out.changes.study_queues);
    assert_eq!(use_counts(&col), vec![("Default".to_owned(), 1)]);
}

// ---- config_for_deck ----

#[test]
fn config_for_deck_follows_the_link_and_falls_back_to_default() {
    let mut col = col();
    let japanese = add_preset(&mut col, "Japanese");
    let a = col.add_deck("A").unwrap().output;
    assert_eq!(col.config_for_deck(a).unwrap().id, DeckConfigId::DEFAULT);
    link(&mut col, a, japanese);
    assert_eq!(col.config_for_deck(a).unwrap().name, "Japanese");

    // A dangling link (e.g. from an import) resolves to Default.
    let dangling = DeckKind::Normal(crate::decks::NormalDeck {
        config_id: DeckConfigId(777),
        ..Default::default()
    });
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&dangling).unwrap(), a.0],
        )
        .unwrap();
    assert_eq!(col.config_for_deck(a).unwrap().id, DeckConfigId::DEFAULT);

    // Missing Default row: the §3.6 defaults, as preset 1.
    col.storage
        .db()
        .execute("DELETE FROM deck_config WHERE id = 1", [])
        .unwrap();
    let fallback = col.config_for_deck(a).unwrap();
    assert_eq!(
        (fallback.id, fallback.name.as_str(), fallback.inner),
        (DeckConfigId::DEFAULT, "Default", DeckConfigInner::default())
    );

    let err = col.config_for_deck(DeckId(12_345)).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}

/// Filtered decks have no preset: Default is returned (callers pass the home deck instead).
#[test]
fn config_for_a_filtered_deck_is_the_default_preset() {
    let mut col = col();
    let japanese = add_preset(&mut col, "Japanese");
    let home = col.add_deck("Home").unwrap().output;
    link(&mut col, home, japanese);
    let filtered = col.add_deck("Filtered").unwrap().output;
    let kind = DeckKind::Filtered(FilteredDeck {
        reschedule: true,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    });
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&kind).unwrap(), filtered.0],
        )
        .unwrap();
    assert_eq!(
        col.config_for_deck(filtered).unwrap().id,
        DeckConfigId::DEFAULT
    );
    assert_eq!(col.config_for_deck(home).unwrap().id, japanese);
    // Filtered decks don't count as users of a preset.
    assert_eq!(
        use_counts(&col),
        vec![("Default".to_owned(), 1), ("Japanese".to_owned(), 1)]
    );
}

// ---- storage (ADR-0002: JSON text) ----

#[test]
fn presets_are_stored_as_json_and_missing_keys_take_defaults() {
    let col = col();
    let raw: String = col
        .storage
        .db()
        .query_row("SELECT config FROM deck_config WHERE id = 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    let json: serde_json::Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(json["newPerDay"], 20);
    assert_eq!(json["learnSteps"], serde_json::json!([1.0, 10.0]));

    // An older/partial preset: only the stored keys override the defaults.
    col.storage
        .db()
        .execute(
            "UPDATE deck_config SET config = '{\"newPerDay\": 5}' WHERE id = 1",
            [],
        )
        .unwrap();
    let preset = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    assert_eq!(
        preset.inner,
        DeckConfigInner {
            new_per_day: 5,
            ..DeckConfigInner::default()
        }
    );

    // A wrong type is an error, never a silent reset.
    col.storage
        .db()
        .execute(
            "UPDATE deck_config SET config = '{\"newPerDay\": \"many\"}' WHERE id = 1",
            [],
        )
        .unwrap();
    let err = col.get_deck_config(DeckConfigId::DEFAULT).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Db);
}

#[test]
fn a_failed_op_rolls_back() {
    let mut col = col();
    let japanese = add_preset(&mut col, "Japanese");
    let a = col.add_deck("A").unwrap().output;
    link(&mut col, a, japanese);
    // Make the delete step fail after the decks were re-pointed.
    col.storage
        .db()
        .execute_batch(
            "CREATE TRIGGER no_delete BEFORE DELETE ON deck_config \
             BEGIN SELECT RAISE(ABORT, 'nope'); END;",
        )
        .unwrap();
    assert!(col.remove_deck_config(japanese).is_err());
    assert_eq!(linked_preset(&col, a), japanese);
    assert!(col.get_deck_config(japanese).unwrap().is_some());
}
