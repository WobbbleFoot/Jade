//! Config store tests (ANALYSIS §3.5).

use super::*;
use crate::error::AppErrorKind;
use crate::time::{Clock, FixedClock, TimestampSecs};

// 2023-11-14T22:13:20Z
const NOW: i64 = 1_700_000_000;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn col_with_clock() -> (Collection, FixedClock) {
    let clock = FixedClock::at_secs(NOW);
    (Collection::new_in_memory(clock.clone()).unwrap(), clock)
}

/// Writes raw text under `key`, bypassing JSON encoding (simulates corrupt or foreign values).
fn put_raw(col: &Collection, key: &str, text: &str) {
    col.storage
        .set_config_text(key, text, Usn(0), TimestampSecs(0))
        .unwrap();
}

fn delete(col: &Collection, key: &str) {
    col.storage.remove_config_key(key).unwrap();
}

fn usn_and_mtime(col: &Collection, key: &str) -> (i64, i64) {
    col.storage
        .db()
        .query_row(
            "SELECT usn, mtime_secs FROM config WHERE KEY = ?1",
            [key],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap()
}

const ALL_BOOL_KEYS: [BoolKey; 14] = [
    BoolKey::Fsrs,
    BoolKey::Sched2021,
    BoolKey::AddToCurrentDeck,
    BoolKey::NewCardsIgnoreReviewLimit,
    BoolKey::ApplyAllParentLimits,
    BoolKey::LoadBalancerEnabled,
    BoolKey::FsrsShortTermWithStepsEnabled,
    BoolKey::FsrsHealthCheck,
    BoolKey::BrowserNotesMode,
    BoolKey::HideAudioPlayButtons,
    BoolKey::InterruptAudioWhenAnswering,
    BoolKey::PasteImagesAsPng,
    BoolKey::PasteStripsFormatting,
    BoolKey::IgnoreAccentsInSearch,
];

#[test]
fn new_collection_reads_seeded_values() {
    // ANALYSIS §3.5 defaults, as seeded by P01.02.
    let col = col();
    assert_eq!(col.rollover_hour().unwrap(), 4);
    assert_eq!(col.learn_ahead_secs().unwrap(), 1200);
    assert_eq!(col.current_deck_id().unwrap(), DeckId::DEFAULT);
    assert_eq!(col.current_notetype_id().unwrap(), None);
    assert_eq!(col.backup_limits().unwrap(), BackupLimits::default());
    assert_eq!(
        col.get_config::<i32>(ConfigKey::NewSpread).unwrap(),
        Some(0)
    );
    assert_eq!(
        col.get_config::<u8>(ConfigKey::SchedulerVersion).unwrap(),
        Some(2)
    );
    assert_eq!(
        col.get_config::<String>(ConfigKey::BrowserSortColumn)
            .unwrap()
            .as_deref(),
        Some("noteFld")
    );
    assert!(
        col.get_bool(BoolKey::Fsrs).unwrap(),
        "Q10: FSRS on for new collections"
    );
    assert!(col.get_bool(BoolKey::Sched2021).unwrap());
    assert!(col.get_bool(BoolKey::AddToCurrentDeck).unwrap());
}

#[test]
fn missing_keys_yield_documented_defaults() {
    // ANALYSIS §3.5: defaults apply when a key is absent (e.g. an imported collection).
    let mut col = col();
    for key in [
        ConfigKey::Rollover,
        ConfigKey::LearnAheadSecs,
        ConfigKey::CurrentDeckId,
        ConfigKey::NextNewCardPosition,
        ConfigKey::Backups,
        ConfigKey::AnswerTimeLimitSecs,
    ] {
        delete(&col, key.as_str());
    }
    for key in ALL_BOOL_KEYS {
        delete(&col, key.as_str());
    }
    assert_eq!(col.get_config::<u8>(ConfigKey::Rollover).unwrap(), None);
    assert_eq!(col.rollover_hour().unwrap(), 4);
    assert_eq!(col.learn_ahead_secs().unwrap(), 1200);
    assert_eq!(col.current_deck_id().unwrap(), DeckId(1));
    assert_eq!(
        col.backup_limits().unwrap(),
        BackupLimits {
            daily: 12,
            weekly: 10,
            monthly: 9,
            minimum_interval_mins: 30
        }
    );
    assert_eq!(col.next_new_card_position().unwrap(), 1);
    let expected_true = [
        BoolKey::Fsrs,
        BoolKey::Sched2021,
        BoolKey::AddToCurrentDeck,
        BoolKey::FsrsHealthCheck,
        BoolKey::InterruptAudioWhenAnswering,
        // A-Q14: Anki 26.09.4 reads a missing key as true.
        BoolKey::LoadBalancerEnabled,
    ];
    for key in ALL_BOOL_KEYS {
        assert_eq!(
            col.get_bool(key).unwrap(),
            expected_true.contains(&key),
            "{}",
            key.as_str()
        );
    }
}

#[test]
fn invalid_json_falls_back_to_defaults() {
    let col = col();
    for key in [
        ConfigKey::Rollover,
        ConfigKey::LearnAheadSecs,
        ConfigKey::CurrentDeckId,
        ConfigKey::CurrentNotetypeId,
        ConfigKey::Backups,
    ] {
        put_raw(&col, key.as_str(), "{not json");
    }
    put_raw(&col, BoolKey::Fsrs.as_str(), "tru");
    put_raw(&col, BoolKey::LoadBalancerEnabled.as_str(), "\"yes\"");
    assert_eq!(col.get_config_json("rollover").unwrap(), None);
    assert_eq!(col.rollover_hour().unwrap(), 4);
    assert_eq!(col.learn_ahead_secs().unwrap(), 1200);
    assert_eq!(col.current_deck_id().unwrap(), DeckId::DEFAULT);
    assert_eq!(col.current_notetype_id().unwrap(), None);
    assert_eq!(col.backup_limits().unwrap(), BackupLimits::default());
    assert!(col.get_bool(BoolKey::Fsrs).unwrap());
    // A-Q14: an invalid value falls back to the default, which is on.
    assert!(col.get_bool(BoolKey::LoadBalancerEnabled).unwrap());
}

#[test]
fn wrong_typed_values_fall_back_and_rollover_clamps() {
    let col = col();
    for (raw, expected) in [
        ("30", 23),
        ("23", 23),
        ("0", 0),
        ("-1", 4),
        ("4.5", 4),
        ("\"5\"", 4),
        ("null", 4),
        ("300", 4), // not a u8
    ] {
        put_raw(&col, "rollover", raw);
        assert_eq!(col.rollover_hour().unwrap(), expected, "rollover {raw}");
    }
    put_raw(&col, "collapseTime", "-5");
    assert_eq!(col.learn_ahead_secs().unwrap(), 1200);
    // A partial backups object is invalid as a whole.
    put_raw(&col, "backups", r#"{"daily":3}"#);
    assert_eq!(col.backup_limits().unwrap(), BackupLimits::default());
}

#[test]
fn set_config_marks_usn_pending_and_mtime_from_clock() {
    let (mut col, clock) = col_with_clock();
    clock.advance_secs(100);
    col.set_config(ConfigKey::CurrentNotetypeId, &NotetypeId(1234))
        .unwrap();
    assert_eq!(col.current_notetype_id().unwrap(), Some(NotetypeId(1234)));
    assert_eq!(usn_and_mtime(&col, "curModel"), (-1, NOW + 100));
    // The value is stored as JSON text.
    let stored = col.storage.get_config_text("curModel").unwrap();
    assert_eq!(stored.as_deref(), Some("1234"));
}

#[test]
fn backup_limits_use_camel_case_json() {
    let mut col = col();
    let limits = BackupLimits {
        daily: 1,
        weekly: 2,
        monthly: 3,
        minimum_interval_mins: 4,
    };
    col.set_config(ConfigKey::Backups, &limits).unwrap();
    assert_eq!(
        col.get_config_json("backups").unwrap(),
        Some(serde_json::json!({"daily":1,"weekly":2,"monthly":3,"minimumIntervalMins":4}))
    );
    assert_eq!(col.backup_limits().unwrap(), limits);
}

/// Settings stores the limits as Anki does and Anki's own value is read (both checked with the
/// 26.09.4 package); so is what Jade wrote before.
#[test]
fn backup_limits_are_stored_as_anki_stores_them() {
    let mut col = col();
    // Anki 26.09.4, daily 30 and five minutes in its preferences.
    put_raw(
        &col,
        "backups",
        r#"{"daily": 30, "minimum_interval_mins": 5, "monthly": 9, "weekly": 10}"#,
    );
    let anki = BackupLimits {
        daily: 30,
        minimum_interval_mins: 5,
        ..BackupLimits::default()
    };
    assert_eq!(col.backup_limits().unwrap(), anki);
    let mut prefs = col.get_preferences().unwrap();
    assert_eq!(prefs.backups, anki);
    prefs.backups.monthly = 1;
    col.set_preferences(prefs).unwrap();
    assert_eq!(
        col.get_config_json("backups").unwrap(),
        Some(serde_json::json!({
            "daily": 30, "weekly": 10, "monthly": 1, "minimum_interval_mins": 5
        }))
    );
    put_raw(
        &col,
        "backups",
        r#"{"daily":3,"weekly":2,"monthly":1,"minimumIntervalMins":7}"#,
    );
    assert_eq!(
        col.backup_limits().unwrap(),
        BackupLimits {
            daily: 3,
            weekly: 2,
            monthly: 1,
            minimum_interval_mins: 7
        }
    );
}

#[test]
fn next_new_card_position_returns_and_increments() {
    let mut col = col();
    assert_eq!(col.next_new_card_position().unwrap(), 1);
    assert_eq!(col.next_new_card_position().unwrap(), 2);
    assert_eq!(
        col.get_config::<u32>(ConfigKey::NextNewCardPosition)
            .unwrap(),
        Some(3)
    );
    assert_eq!(usn_and_mtime(&col, "nextPos").0, -1);
}

#[test]
fn set_bool_round_trip_reports_changes_and_bumps_col_mod() {
    let (mut col, clock) = col_with_clock();
    clock.advance_secs(60);
    let out = col.set_bool(BoolKey::Fsrs, false).unwrap();
    assert!(!col.get_bool(BoolKey::Fsrs).unwrap());
    assert_eq!(out.op, Op::UpdateConfig);
    assert!(out.changes.config && out.changes.study_queues && out.changes.mtime);
    assert!(!out.changes.cards && !out.changes.decks);
    assert_eq!(col.modified().unwrap(), clock.now_millis());
    assert_eq!(usn_and_mtime(&col, "fsrs"), (-1, NOW + 60));

    // A UI-only key changes config but not the study queues.
    let out = col.set_bool(BoolKey::BrowserNotesMode, true).unwrap();
    assert!(out.changes.config && !out.changes.study_queues);
    assert!(col.get_bool(BoolKey::BrowserNotesMode).unwrap());
}

#[test]
fn setting_an_unchanged_value_is_a_no_op() {
    let (mut col, clock) = col_with_clock();
    let modified = col.modified().unwrap();
    clock.advance_secs(60);
    // `fsrs` is seeded true with usn 0.
    let out = col.set_bool(BoolKey::Fsrs, true).unwrap();
    assert!(out.changes.is_empty());
    assert_eq!(usn_and_mtime(&col, "fsrs").0, 0, "sync state untouched");
    assert_eq!(col.modified().unwrap(), modified);
}

#[test]
fn set_and_remove_raw_json_keys() {
    let mut col = col();
    let searches = serde_json::json!({"Due today": "prop:due=0"});
    let out = col
        .set_config_json("savedSearches", searches.clone())
        .unwrap();
    assert!(out.changes.config && !out.changes.study_queues);
    assert_eq!(
        col.get_config_json("savedSearches").unwrap(),
        Some(searches)
    );
    assert_eq!(usn_and_mtime(&col, "savedSearches").0, -1);

    let out = col.remove_config("savedSearches").unwrap();
    assert!(out.changes.config && out.changes.mtime);
    assert_eq!(col.get_config_json("savedSearches").unwrap(), None);
    // Removing a missing key changes nothing.
    assert!(
        col.remove_config("savedSearches")
            .unwrap()
            .changes
            .is_empty()
    );

    // Scheduling keys rebuild the queues.
    let out = col
        .set_config_json("rollover", serde_json::json!(6))
        .unwrap();
    assert!(out.changes.study_queues);
    assert_eq!(col.rollover_hour().unwrap(), 6);

    let err = col.set_config_json("", serde_json::json!(1)).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
}

#[test]
fn preferences_round_trip() {
    let mut col = col();
    let defaults = col.get_preferences().unwrap();
    assert_eq!(
        defaults,
        Preferences {
            rollover: 4,
            learn_ahead_mins: 20,
            time_limit_mins: 0,
            add_to_current_deck: true,
            new_cards_ignore_review_limit: false,
            apply_all_parent_limits: false,
            fsrs: true,
            load_balancer: true,
            backups: BackupLimits::default(),
        }
    );
    // Saving unchanged preferences is a no-op.
    assert!(
        col.set_preferences(defaults.clone())
            .unwrap()
            .changes
            .is_empty()
    );

    let prefs = Preferences {
        rollover: 2,
        learn_ahead_mins: 5,
        time_limit_mins: 30,
        add_to_current_deck: false,
        new_cards_ignore_review_limit: true,
        apply_all_parent_limits: true,
        fsrs: false,
        load_balancer: false,
        backups: BackupLimits {
            daily: 1,
            weekly: 1,
            monthly: 1,
            minimum_interval_mins: 5,
        },
    };
    let out = col.set_preferences(prefs.clone()).unwrap();
    assert_eq!(out.op, Op::UpdateConfig);
    assert!(out.changes.config && out.changes.study_queues && out.changes.mtime);
    assert_eq!(col.get_preferences().unwrap(), prefs);
    assert_eq!(col.learn_ahead_secs().unwrap(), 300);
    assert_eq!(
        col.get_config::<u32>(ConfigKey::AnswerTimeLimitSecs)
            .unwrap(),
        Some(1800)
    );
}

#[test]
fn saving_preferences_keeps_untouched_sub_minute_values() {
    // Minutes are lossy views of seconds: re-saving must not rewrite 1230 s as 1200 s.
    let mut col = col();
    put_raw(&col, "collapseTime", "1230");
    let mut prefs = col.get_preferences().unwrap();
    assert_eq!(prefs.learn_ahead_mins, 20);
    prefs.fsrs = false;
    col.set_preferences(prefs).unwrap();
    assert_eq!(col.learn_ahead_secs().unwrap(), 1230);
    assert_eq!(usn_and_mtime(&col, "collapseTime").0, 0);
}

/// #59 for preferences: a Settings window opened before another window changed something saves
/// only the setting the user touched.
#[test]
fn saving_a_windows_edits_keeps_settings_changed_meanwhile() {
    let mut col = col();
    let base = col.get_preferences().unwrap();
    col.set_bool(BoolKey::Fsrs, !base.fsrs).unwrap();
    col.set_bool(BoolKey::ApplyAllParentLimits, true).unwrap();
    let edited = Preferences {
        rollover: 6,
        ..base.clone()
    };
    col.save_preferences_edits(edited, &base).unwrap();
    assert_eq!(
        col.get_preferences().unwrap(),
        Preferences {
            rollover: 6,
            fsrs: !base.fsrs,
            apply_all_parent_limits: true,
            ..base.clone()
        }
    );
    // Untouched preferences write nothing, however old they are.
    let out = col.save_preferences_edits(base.clone(), &base).unwrap();
    assert!(out.changes.is_empty());
}

/// The four backup limits are four settings: editing one leaves another window's (or an undo's)
/// change to the others.
#[test]
fn saving_one_backup_limit_keeps_the_others_as_they_are_now() {
    let mut col = col();
    let mut base = col.get_preferences().unwrap();
    base.backups.daily = 20;
    col.set_preferences(base.clone()).unwrap();
    // Undone elsewhere: the window still shows 20.
    col.undo().unwrap();
    let now = col.get_preferences().unwrap().backups;
    assert_eq!(now.daily, 12);
    let mut edited = base.clone();
    edited.backups.weekly = 3;
    col.save_preferences_edits(edited, &base).unwrap();
    assert_eq!(
        col.get_preferences().unwrap().backups,
        BackupLimits { weekly: 3, ..now }
    );
}

#[test]
fn invalid_preferences_are_rejected_without_writing() {
    let mut col = col();
    let before = col.get_preferences().unwrap();
    for prefs in [
        Preferences {
            rollover: 24,
            fsrs: false,
            ..before.clone()
        },
        Preferences {
            learn_ahead_mins: u32::MAX,
            fsrs: false,
            ..before.clone()
        },
    ] {
        let err = col.set_preferences(prefs).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
        assert_eq!(col.get_preferences().unwrap(), before);
    }
}

#[test]
fn a_failing_config_op_rolls_back_every_write() {
    let mut col = col();
    let err = col
        .config_op(|col| {
            col.put_config_json_if_changed("rollover", &serde_json::json!(9))?;
            Err(AppError::internal("boom"))
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Internal);
    assert_eq!(col.rollover_hour().unwrap(), 4);
    // The connection is usable (no transaction left open).
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    assert!(!col.get_bool(BoolKey::Fsrs).unwrap());
}

/// P03.01 wired `timing_today` to `crt`, `creationOffset` and `rollover_hour`; with the config
/// store in place it works end-to-end on a new collection (ANALYSIS §4).
#[test]
fn timing_today_works_on_a_new_collection() {
    let (mut col, clock) = col_with_clock();
    let today = col.timing_today().unwrap();
    assert_eq!(today.now, TimestampSecs(NOW));
    assert_eq!(today.days_elapsed, 0);
    // NOW is 22:13 UTC, so the next 04:00 rollover is 5 h 46 m 40 s away.
    assert_eq!(
        today.next_day_at,
        TimestampSecs(NOW + 5 * 3600 + 46 * 60 + 40)
    );

    clock.advance_days(1);
    let tomorrow = col.timing_today().unwrap();
    assert_eq!(tomorrow.days_elapsed, 1);
    assert_eq!(
        tomorrow.next_day_at.0,
        today.next_day_at.0 + TimestampSecs::DAY
    );

    // Moving the rollover changes when the next day starts.
    col.set_config_json("rollover", serde_json::json!(0))
        .unwrap();
    let midnight = col.timing_today().unwrap();
    assert_eq!(midnight.next_day_at.0 % TimestampSecs::DAY, 0);
    assert!(midnight.next_day_at > midnight.now);
}

/// "Tweak a setting today, close the app, open it tomorrow": every kind of setting the Settings
/// window writes (typed preferences, the UI preferences' JSON entry, a boolean) is read back
/// unchanged from the collection file after it was closed and opened again.
#[test]
fn config_survives_reopen() {
    let dir = std::env::temp_dir().join(format!("jade-config-reopen-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("collection.db");
    let _ = std::fs::remove_file(&path);
    let clock = || std::sync::Arc::new(FixedClock::at_secs(NOW));

    let saved = Preferences {
        rollover: 6,
        learn_ahead_mins: 45,
        time_limit_mins: 25,
        add_to_current_deck: false,
        new_cards_ignore_review_limit: true,
        apply_all_parent_limits: true,
        fsrs: false,
        load_balancer: false,
        backups: BackupLimits {
            daily: 3,
            weekly: 2,
            monthly: 1,
            minimum_interval_mins: 90,
        },
    };
    let ui_prefs = serde_json::json!({
        "twoButtonMode": true,
        "showTimer": true,
        "cardWidth": "wide",
        "startupView": "lastDeck",
        "showSidebar": false,
        "pasteBehavior": "plainText",
        "autoSyncOnOpenClose": false,
        "syncMedia": false,
    });

    // Today.
    let mut col = Collection::open(&path, clock()).unwrap();
    assert_ne!(col.get_preferences().unwrap(), saved);
    col.set_preferences(saved.clone()).unwrap();
    col.set_config_json("athenaUiPrefs", ui_prefs.clone())
        .unwrap();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    col.close().unwrap();

    // Tomorrow.
    let col = Collection::open(&path, clock()).unwrap();
    assert_eq!(col.get_preferences().unwrap(), saved);
    assert_eq!(
        col.get_config_json("athenaUiPrefs").unwrap(),
        Some(ui_prefs)
    );
    assert!(!col.get_bool(BoolKey::Fsrs).unwrap());
    col.close().unwrap();

    let _ = std::fs::remove_dir_all(&dir);
}

// NOTETYPE-DELETE-AUX: removing a note type clears its `_nt_<id>_` config keys and its add-on
// blob, as Anki's `remove_notetype_inner` -> `clear_aux_config_for_notetype`
// (rslib/src/notetype/mod.rs:786-814, config/notetype.rs:57-59, storage/config/mod.rs:59-67).

/// A collection with an added Basic note type, its aux keys and add-on blob (`own`), plus keys
/// that must survive (`kept`): another id starting with the same digits and the exact prefix.
fn col_with_notetype_aux() -> (Collection, NotetypeId, Vec<String>, Vec<String>) {
    let mut col = col();
    let nt = col
        .stock_notetype(crate::notetype::StockNotetypeKind::Basic)
        .unwrap();
    let id = col.add_notetype(nt).unwrap().output;
    let own = vec![
        format!("_nt_{}_lastDeck", id.0),
        format!("_nt_{}_customKey", id.0),
        format!("athena.interop.other.notetype.{}", id.0),
    ];
    let kept = vec![
        // `_nt_<id>1_` never matches `_nt_<id>_`.
        format!("_nt_{}1_lastDeck", id.0),
        // The exact prefix key stays (Anki's strict lower bound).
        format!("_nt_{}_", id.0),
    ];
    for (i, key) in own.iter().chain(&kept).enumerate() {
        put_raw(&col, key, &format!("\"value{i}\""));
    }
    (col, id, own, kept)
}

fn config_values(col: &Collection, keys: &[String]) -> Vec<Option<String>> {
    keys.iter()
        .map(|k| col.storage.get_config_text(k).unwrap())
        .collect()
}

#[test]
fn removing_a_notetype_clears_its_aux_config_and_blob() {
    let (mut col, id, own, kept) = col_with_notetype_aux();
    let kept_before = config_values(&col, &kept);
    let out = col.remove_notetype(id).unwrap();
    assert_eq!(config_values(&col, &own), vec![None; own.len()]);
    assert_eq!(config_values(&col, &kept), kept_before);
    assert!(out.changes.config);
}

#[test]
fn undo_restores_a_removed_notetypes_aux_config_and_redo_clears_it() {
    let (mut col, id, own, kept) = col_with_notetype_aux();
    let all: Vec<String> = own.iter().chain(&kept).cloned().collect();
    let before = config_values(&col, &all);
    col.remove_notetype(id).unwrap();
    col.undo().unwrap();
    assert_eq!(config_values(&col, &all), before);
    col.redo().unwrap();
    assert_eq!(config_values(&col, &own), vec![None; own.len()]);
    assert_eq!(config_values(&col, &kept), before[own.len()..].to_vec());
}

// DECK-DELETE-AUX: removing a deck clears its `_deck_<id>_` config keys (strict prefix) and its
// add-on blob, as Anki's `remove_single_deck` -> `clear_aux_config_for_deck`
// (rslib/src/decks/remove.rs:35, config/deck.rs:24-26 and :43-45, storage/config/mod.rs:59-67).

/// A collection with a deck "A", its aux keys and add-on blob (`own`), plus keys that must
/// survive (`kept`): another id starting with the same digits, the exact prefix, another deck.
fn col_with_deck_aux() -> (Collection, DeckId, Vec<String>, Vec<String>) {
    let mut col = col();
    let id = col.add_deck("A").unwrap().output;
    let own = vec![
        format!("_deck_{}_lastNotetype", id.0),
        format!("_deck_{}_customKey", id.0),
        format!("athena.interop.other.deck.{}", id.0),
    ];
    let kept = vec![
        // `_deck_<id>1_` never matches `_deck_<id>_`.
        format!("_deck_{}1_lastNotetype", id.0),
        // The exact prefix key stays (Anki's strict lower bound).
        format!("_deck_{}_", id.0),
        "_deck_1_lastNotetype".to_owned(),
        "athena.interop.other.deck.1".to_owned(),
    ];
    for (i, key) in own.iter().chain(&kept).enumerate() {
        put_raw(&col, key, &format!("\"value{i}\""));
    }
    (col, id, own, kept)
}

#[test]
fn removing_a_deck_clears_only_its_strict_prefix_keys() {
    let (mut col, id, own, kept) = col_with_deck_aux();
    let kept_before = config_values(&col, &kept);
    col.remove_decks(&[id], crate::decks::RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(config_values(&col, &own[..2]), vec![None; 2]);
    assert_eq!(config_values(&col, &kept), kept_before);
}

#[test]
fn removing_a_deck_drops_its_addon_blob_and_reports_config() {
    let mut col = col();
    let id = col.add_deck("A").unwrap().output;
    let blob = format!("athena.interop.other.deck.{}", id.0);
    put_raw(&col, &blob, "\"616464\"");
    let out = col
        .remove_decks(&[id], crate::decks::RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(col.storage.get_config_text(&blob).unwrap(), None);
    assert!(out.changes.config);
}

#[test]
fn undo_restores_a_removed_decks_aux_config_and_redo_clears_it() {
    let (mut col, id, own, kept) = col_with_deck_aux();
    let all: Vec<String> = own.iter().chain(&kept).cloned().collect();
    let before = config_values(&col, &all);
    col.remove_decks(&[id], crate::decks::RemoveDeckCards::Delete)
        .unwrap();
    col.undo().unwrap();
    assert_eq!(config_values(&col, &all), before);
    col.redo().unwrap();
    assert_eq!(config_values(&col, &own), vec![None; own.len()]);
    assert_eq!(config_values(&col, &kept), before[own.len()..].to_vec());
}
