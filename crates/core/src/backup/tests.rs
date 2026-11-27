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
fn thinning_keeps_today_then_12_daily_10_weekly_9_monthly() {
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
    let (today_kept, older): (Vec<i64>, Vec<i64>) =
        kept.iter().partition(|c| c.div_euclid(DAY) >= today);
    // 12:00, 06:00 and 00:00 today.
    assert_eq!(today_kept.len(), 3);
    assert_eq!(older.len(), 12 + 10 + 9);
    // The 12 daily backups are the newest of each of the 12 previous days.
    for (i, c) in older.iter().take(12).enumerate() {
        assert_eq!(c.div_euclid(DAY), today - 1 - i as i64);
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
    };
    let deleted = backups_to_delete(&all, TimestampSecs(NOW), tight);
    // Today's and yesterday's stay.
    assert_eq!(deleted.len(), 3);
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
    assert_eq!(restored, 1);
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
    col.close(false).unwrap();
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
