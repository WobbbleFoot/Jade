//! P08.05 tests: naming, thinning on synthetic dates, backup triggers, restore round trip.

use std::sync::Arc;

use super::*;
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ImportAnkiPackageOptions, import_colpkg};
use crate::time::{FixedClock, TimestampSecs};

const DAY: i64 = 86_400;
/// 2026-11-26 12:00:00 UTC.
const NOW: i64 = 1_795_694_400;

fn info(created: i64) -> BackupInfo {
    BackupInfo {
        path: format!("b{created}"),
        created: TimestampSecs(created),
        size_bytes: 0,
    }
}

#[test]
fn file_names_round_trip() {
    let stamp = TimestampSecs(NOW + 3723);
    let name = backup_file_name(stamp);
    assert_eq!(name, "backup-2026-11-26-13.02.03.colpkg");
    assert_eq!(parse_backup_name(&name), Some(stamp));
    assert_eq!(
        parse_backup_name("backup-1970-01-01-00.00.00.colpkg"),
        Some(TimestampSecs(0))
    );
    for bad in [
        "backup-2026-13-01-00.00.00.colpkg",
        "backup-2026-11-26-24.00.00.colpkg",
        "notes.colpkg",
        "backup-2026-11-26-13.02.03.apkg",
    ] {
        assert_eq!(parse_backup_name(bad), None, "{bad}");
    }
}

/// One backup every 6 hours for 2 years, newest first.
fn synthetic() -> Vec<BackupInfo> {
    (0..(2 * 365 * 4))
        .map(|i| info(NOW - i * 6 * 3600))
        .collect()
}

#[test]
fn thinning_keeps_today_and_yesterday_then_12_daily_10_weekly_9_monthly() {
    let all = synthetic();
    let now = TimestampSecs(NOW);
    let deleted = backups_to_delete(&all, now, BackupLimits::default());
    let deleted: std::collections::HashSet<i64> = deleted.iter().map(|b| b.created.0).collect();
    let kept: Vec<i64> = all
        .iter()
        .map(|b| b.created.0)
        .filter(|c| !deleted.contains(c))
        .collect();
    let today = NOW.div_euclid(DAY);
    let (recent, older): (Vec<i64>, Vec<i64>) =
        kept.iter().partition(|c| c.div_euclid(DAY) >= today - 1);
    // 12:00, 06:00 and 00:00 today, and yesterday's four.
    assert_eq!(recent.len(), 3 + 4);
    assert_eq!(older.len(), 12 + 10 + 9);
    // The 12 daily backups are the newest of each of the 12 days before those.
    for (i, c) in older.iter().take(12).enumerate() {
        assert_eq!(c.div_euclid(DAY), today - 2 - i as i64);
        assert_eq!(c.rem_euclid(DAY), 18 * 3600, "newest of the day");
    }
    // Weekly ones are in distinct weeks; monthly ones in distinct months.
    let weeks: std::collections::HashSet<i64> = older[12..22]
        .iter()
        .map(|c| (c.div_euclid(DAY) + 3).div_euclid(7))
        .collect();
    assert_eq!(weeks.len(), 10);
    let months: std::collections::HashSet<(i64, u32)> = older[22..]
        .iter()
        .map(|c| {
            let (y, m, _) = civil_from_days(c.div_euclid(DAY));
            (y, m)
        })
        .collect();
    assert_eq!(months.len(), 9);
    // Everything kept is newer than everything deleted beyond the monthly window.
    let oldest_kept = *kept.last().unwrap();
    assert!(deleted.iter().filter(|&&d| d < oldest_kept).count() > 0);
}

#[test]
fn thinning_with_few_backups_deletes_nothing() {
    let all: Vec<BackupInfo> = (0..5).map(|i| info(NOW - i * DAY)).collect();
    assert!(backups_to_delete(&all, TimestampSecs(NOW), BackupLimits::default()).is_empty());
    let tight = BackupLimits {
        daily: 1,
        weekly: 0,
        monthly: 0,
        ..BackupLimits::default()
    };
    let deleted = backups_to_delete(&all, TimestampSecs(NOW), tight);
    // Today's and yesterday's stay, and the day before as the one daily backup.
    assert_eq!(deleted.len(), 2);
}

/// Anki's own table, `thinning_manual` (rslib/src/collection/backup.rs:293-343), as it is.
#[test]
fn thinning_matches_ankis_manual_table() {
    let at = |y: i64, m: u32, d: u32, hour: i64| days_from_civil(y, m, d) * DAY + hour * 3600;
    // Newest first; true: thinned.
    let table = [
        // Grace period: today and yesterday.
        (at(2022, 2, 22, 0), false),
        (at(2022, 2, 22, 0), false),
        (at(2022, 2, 21, 0), false),
        // Daily.
        (at(2022, 2, 20, 18), false),
        (at(2022, 2, 20, 6), true),
        (at(2022, 2, 10, 0), false),
        (at(2022, 2, 9, 0), false),
        // Weekly.
        (at(2022, 2, 7, 0), true), // Monday, week already backed up
        (at(2022, 2, 6, 2), false),
        (at(2022, 2, 6, 1), true),
        (at(2022, 1, 6, 0), false),
        // Monthly.
        (at(2022, 1, 5, 0), true),
        (at(2021, 12, 24, 0), false),
        (at(2021, 12, 1, 0), true),
        (at(2021, 11, 1, 0), true),
    ];
    let limits = BackupLimits {
        daily: 3,
        weekly: 2,
        monthly: 1,
        ..BackupLimits::default()
    };
    let all: Vec<BackupInfo> = table.iter().map(|(created, _)| info(*created)).collect();
    let deleted: Vec<i64> = backups_to_delete(&all, TimestampSecs(at(2022, 2, 22, 0)), limits)
        .iter()
        .map(|b| b.created.0)
        .collect();
    let expected: Vec<i64> = table
        .iter()
        .filter(|(_, gone)| *gone)
        .map(|b| b.0)
        .collect();
    assert_eq!(deleted, expected);
}

fn col_at(dir: &TestDir, clock: Arc<FixedClock>) -> Collection {
    CollectionBuilder::new(dir.file("col.anki2"))
        .clock(clock)
        .build()
        .unwrap()
}

fn fixture() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/latest.apkg")
}

/// Saves `backups` the way Settings does.
fn save_limits(col: &mut Collection, backups: BackupLimits) {
    let prefs = crate::config::Preferences {
        backups,
        ..col.get_preferences().unwrap()
    };
    col.set_preferences(prefs).unwrap();
}

// BACKUP-SETTINGS: Settings › Backups › "Minimum time between backups" decides when one is due,
// for the synchronous backup and for the periodic one.
#[test]
fn the_saved_interval_decides_when_a_backup_is_due() {
    for (mins, too_early) in [(60, 59), (5, 4)] {
        let dir = TestDir::new();
        let folder = dir.file("backups");
        let clock = Arc::new(FixedClock::at_secs(NOW));
        let mut col = col_at(&dir, clock.clone());
        save_limits(
            &mut col,
            BackupLimits {
                minimum_interval_mins: mins,
                ..BackupLimits::default()
            },
        );
        col.maybe_backup(&folder, false).unwrap().unwrap();
        clock.advance_secs(too_early * 60);
        col.add_deck("Changed").unwrap();
        assert!(
            col.start_backup(&folder, false).unwrap().is_none(),
            "{mins}"
        );
        assert!(
            col.maybe_backup(&folder, false).unwrap().is_none(),
            "{mins}"
        );
        clock.advance_secs(60);
        assert!(
            col.start_backup(&folder, false).unwrap().is_some(),
            "{mins}"
        );
        assert!(
            col.maybe_backup(&folder, false).unwrap().is_some(),
            "{mins}"
        );
    }
}

/// One forced backup a day for `days` days up to today, kept whole by generous counts.
fn daily_backups(col: &mut Collection, clock: &FixedClock, folder: &Path, days: i64) {
    let all = BackupLimits {
        daily: 100,
        ..BackupLimits::default()
    };
    for ago in (0..days).rev() {
        clock.set(TimestampSecs(NOW - ago * DAY).as_millis());
        col.maybe_backup_with(folder, true, all).unwrap().unwrap();
    }
    assert_eq!(list_backups(folder).unwrap().len(), days as usize);
}

// BACKUP-SETTINGS: the counts under Settings › Backups › Keep decide what a backup that was due
// thins. A forced one deletes nothing: before a restore, the file to restore may be among them.
#[test]
fn the_saved_counts_decide_what_is_thinned() {
    for periodic in [false, true] {
        for (daily, kept_days) in [(1, 3), (0, 2)] {
            let dir = TestDir::new();
            let folder = dir.file("backups");
            let clock = Arc::new(FixedClock::at_secs(NOW));
            let mut col = col_at(&dir, clock.clone());
            daily_backups(&mut col, &clock, &folder, 10);
            save_limits(
                &mut col,
                BackupLimits {
                    daily,
                    weekly: 0,
                    monthly: 0,
                    ..BackupLimits::default()
                },
            );
            // The automatic one needs a change since the forced one.
            let mut run = |force: bool| {
                if !force {
                    col.add_deck("Changed").unwrap();
                }
                if periodic {
                    let job = col.start_backup(&folder, force).unwrap().unwrap();
                    job.run(&JobContext::none()).unwrap()
                } else {
                    col.maybe_backup(&folder, force).unwrap().unwrap()
                }
            };
            assert!(run(true).exists());
            assert_eq!(list_backups(&folder).unwrap().len(), 11, "forced: all stay");
            clock.advance_secs(3600);
            assert!(run(false).exists());
            let kept: Vec<i64> = list_backups(&folder)
                .unwrap()
                .iter()
                .map(|b| b.created.0)
                .collect();
            let mut expected = vec![NOW + 3600, NOW + 1];
            expected.extend((0..kept_days).map(|ago| NOW - ago * DAY));
            assert_eq!(kept, expected, "daily {daily}, periodic {periodic}");
        }
    }
}

// The clock was a year ahead, the user edited and closed, then set it right. The collection's
// stamp stays in the future until the next edit: that is no change since the last backup.
#[test]
fn a_collection_stamped_in_the_future_is_backed_up_once() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = Arc::new(FixedClock::at_secs(NOW + 365 * DAY));
    let mut col = col_at(&dir, clock.clone());
    col.add_deck("From the future").unwrap();
    col.maybe_backup(&folder, false).unwrap().unwrap();
    col.close().unwrap();
    clock.set(TimestampSecs(NOW).as_millis());
    let mut col = col_at(&dir, clock.clone());
    assert!(col.maybe_backup(&folder, false).unwrap().is_some());
    for _ in 0..5 {
        clock.advance_secs(MINIMUM_BACKUP_INTERVAL_SECS);
        assert!(col.maybe_backup(&folder, false).unwrap().is_none());
        assert!(col.start_backup(&folder, false).unwrap().is_none());
    }
    col.add_deck("Now").unwrap();
    assert!(col.maybe_backup(&folder, false).unwrap().is_some());
}

// The clock was ten minutes ahead at the backup and is right again: an edit stamped before that
// backup is still a change.
#[test]
fn an_edit_stamped_before_the_last_backup_is_a_change() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = Arc::new(FixedClock::at_secs(NOW + 600));
    let mut col = col_at(&dir, clock.clone());
    col.maybe_backup(&folder, false).unwrap().unwrap();
    clock.set(TimestampSecs(NOW).as_millis());
    col.add_deck("Edited at noon").unwrap();
    clock.advance_secs(600 + MINIMUM_BACKUP_INTERVAL_SECS);
    assert!(col.maybe_backup(&folder, false).unwrap().is_some());
}

// A started job that never publishes (a crash, a full disk) is no backup: the next check is due.
#[test]
fn a_backup_that_was_never_published_does_not_count() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = col_at(&dir, clock.clone());
    col.maybe_backup(&folder, false).unwrap().unwrap();
    clock.advance_secs(3600);
    col.add_deck("Changed").unwrap();
    drop(col.start_backup(&folder, false).unwrap().expect("due"));
    clock.advance_secs(300);
    assert!(col.maybe_backup(&folder, false).unwrap().is_some());
}

// A backup made while the clock was ahead must not stop the automatic ones until that date
// (Anki skips files from the future too, `has_recent_backup`). It is not thinned either.
#[test]
fn a_backup_from_the_future_does_not_stop_the_next_one() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = Arc::new(FixedClock::at_secs(NOW + 3650 * DAY));
    let mut col = col_at(&dir, clock.clone());
    let ahead = col.maybe_backup(&folder, false).unwrap().unwrap();
    clock.set(TimestampSecs(NOW).as_millis());
    col.add_deck("Changed").unwrap();
    assert!(col.start_backup(&folder, false).unwrap().is_some());
    let made = col.maybe_backup(&folder, false).unwrap().expect("due");
    assert!(made.exists() && ahead.exists());
    // From here on the one just made counts, as always: too soon, then due.
    clock.advance_secs(MINIMUM_BACKUP_INTERVAL_SECS - 1);
    col.add_deck("Changed again").unwrap();
    assert!(col.maybe_backup(&folder, false).unwrap().is_none());
    clock.advance_secs(1);
    assert!(col.maybe_backup(&folder, false).unwrap().is_some());
}

// A value that can't be read never stops a backup: the defaults apply.
#[test]
fn a_damaged_backup_setting_reads_as_the_defaults() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = col_at(&dir, clock.clone());
    col.set_config_json("backups", serde_json::json!({ "daily": "many" }))
        .unwrap();
    col.maybe_backup(&folder, false).unwrap().unwrap();
    clock.advance_secs(MINIMUM_BACKUP_INTERVAL_SECS - 1);
    col.add_deck("Changed").unwrap();
    assert!(col.maybe_backup(&folder, false).unwrap().is_none());
    clock.advance_secs(1);
    assert!(col.maybe_backup(&folder, false).unwrap().is_some());
}

#[test]
fn backups_respect_interval_and_changes() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = col_at(&dir, clock.clone());
    // First backup (e.g. on close, P09.01): there is none yet, so one is made.
    let first = col.maybe_backup(&folder, false).unwrap().unwrap();
    assert!(first.exists());
    // Too soon.
    clock.advance_secs(60);
    col.add_deck("Changed").unwrap();
    assert!(col.maybe_backup(&folder, false).unwrap().is_none());
    // Interval passed and something changed.
    clock.advance_secs(MINIMUM_BACKUP_INTERVAL_SECS);
    assert!(col.maybe_backup(&folder, false).unwrap().is_some());
    // Interval passed but nothing changed since.
    clock.advance_secs(MINIMUM_BACKUP_INTERVAL_SECS + 1);
    assert!(col.maybe_backup(&folder, false).unwrap().is_none());
    // Forced, twice in the same second: two files.
    col.maybe_backup(&folder, true).unwrap().unwrap();
    col.maybe_backup(&folder, true).unwrap().unwrap();
    let listed = list_backups(&folder).unwrap();
    assert_eq!(listed.len(), 4);
    assert!(listed.windows(2).all(|w| w[0].created > w[1].created));
    assert!(listed.iter().all(|b| b.size_bytes > 0));
}

#[test]
fn restore_round_trip() {
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = col_at(&dir, clock);
    col.import_apkg(
        &fixture(),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    let count = |col: &Collection, table: &str| -> i64 {
        col.storage
            .db()
            .query_row(&format!("SELECT count() FROM {table}"), [], |r| r.get(0))
            .unwrap()
    };
    let before: Vec<i64> = [
        "notes",
        "cards",
        "revlog",
        "notetypes",
        "decks",
        "deck_config",
    ]
    .iter()
    .map(|t| count(&col, t))
    .collect();
    let crt = col.creation_stamp().unwrap();
    let pkg = dir.file("full.colpkg");
    col.export_colpkg(&pkg, true, false, &JobContext::none())
        .unwrap();
    drop(col);

    let target = dir.file("restored.anki2");
    let media = dir.file("restored.media");
    let restored = import_colpkg(
        &pkg,
        &target,
        &media,
        &dir.file("none"),
        TimestampSecs(0),
        &JobContext::none(),
    )
    .unwrap();
    // An intact backup: nothing to repair.
    let intact = crate::import_export::RestoredPackage {
        media_files: 1,
        ..Default::default()
    };
    assert_eq!(restored, intact);
    assert!(media.join("fixture.png").exists());
    let back = CollectionBuilder::new(&target).build().unwrap();
    let after: Vec<i64> = [
        "notes",
        "cards",
        "revlog",
        "notetypes",
        "decks",
        "deck_config",
    ]
    .iter()
    .map(|t| count(&back, t))
    .collect();
    assert_eq!(after, before);
    assert_eq!(back.creation_stamp().unwrap(), crt);
    let cram = back.get_deck_by_name("Cram").unwrap().unwrap();
    assert!(cram.is_filtered());
}

#[test]
fn restore_replaces_an_existing_collection() {
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = col_at(&dir, clock.clone());
    col.import_apkg(
        &fixture(),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    let folder = dir.file("backups");
    let backup = col.maybe_backup(&folder, true).unwrap().unwrap();
    // Changes after the backup are lost by restoring it.
    col.add_deck("After").unwrap();
    col.close().unwrap();
    import_colpkg(
        &backup,
        &dir.file("col.anki2"),
        &dir.file("col.media"),
        &backup,
        TimestampSecs(0),
        &JobContext::none(),
    )
    .unwrap();
    let back = col_at(&dir, clock);
    assert!(back.get_deck_by_name("After").unwrap().is_none());
    assert!(back.get_deck_by_name("Cram").unwrap().is_some());
}

/// One backup that can't be read must not hide the others, nor pass for an empty folder.
#[test]
fn a_backup_that_cannot_be_read_does_not_hide_the_others() {
    use std::io::{Error, ErrorKind};
    let dir = TestDir::new();
    let name = |day: u32| dir.file(&format!("backup-2026-01-{day:02}-00.00.00.colpkg"));
    std::fs::write(name(1), "x").unwrap();
    let readable = || Ok((name(1), std::fs::metadata(name(1))));
    let failed = |kind: ErrorKind| Ok((name(2), Err(Error::from(kind))));
    let count = |entries: Vec<std::io::Result<_>>| {
        super::readable(super::collect_backups(entries.into_iter())).map(|backups| backups.len())
    };
    let denied = ErrorKind::PermissionDenied;
    assert_eq!(count(vec![failed(denied), readable()]).unwrap(), 1);
    // Deleted between listing and looking.
    assert_eq!(
        count(vec![failed(ErrorKind::NotFound), readable()]).unwrap(),
        1
    );
    assert_eq!(count(vec![failed(ErrorKind::NotFound)]).unwrap(), 0);
    // The listing itself broke off.
    assert_eq!(count(vec![readable(), Err(denied.into())]).unwrap(), 1);
    // Nothing could be read: that is not "no backups".
    count(vec![failed(denied)]).unwrap_err();
    count(vec![Err(denied.into())]).unwrap_err();
}

/// The page can't show a later year, and a huge one overflows.
#[test]
fn a_year_past_9999_is_no_backup_name() {
    let stamp = |year: &str| parse_backup_name(&format!("backup-{year}-01-02-03.04.05.colpkg"));
    assert!(stamp("2026").is_some() && stamp("9999").is_some());
    for year in ["10000", "999999", "9223372036854775807"] {
        assert_eq!(stamp(year), None, "{year}");
    }
}
