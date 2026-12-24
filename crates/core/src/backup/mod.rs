//! Automatic backups as `.colpkg` with Anki's thinning policy (ADR-0008, ANALYSIS §21).
//!
//! Files are named `backup-YYYY-MM-DD-HH.MM.SS.colpkg` (Anki's pattern; the stamp is UTC here,
//! so listing needs no time zone). A backup is made when forced, or when at least the saved
//! minimum interval has passed since the newest one *and* the collection changed after it; one
//! that was due then thins the old ones to the saved counts ([`BackupLimits`], Settings › Backups,
//! the `backups` config key as Anki stores it). Restoring a backup is
//! [`crate::import_export::import_colpkg`].
//!
//! [`Collection::maybe_backup`] is synchronous. The periodic backup uses
//! [`Collection::start_backup`] instead: it only snapshots under the collection lock and returns
//! a [`BackupJob`] to run on another thread (`job.rs`, PERF-BACKUP).
//!
//! Owner: interop-parity (P08.05). Contract: master. `job.rs`: core-storage (PERF-BACKUP).

use std::fs::Metadata;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
pub use crate::config::BackupLimits;
use crate::error::Result;
#[cfg(test)]
use crate::progress::JobContext;
use crate::time::TimestampSecs;

mod job;
mod raw_copy;
pub use job::BackupJob;
pub(crate) use job::LastBackup;
pub use raw_copy::keep_closed_copy;
pub(crate) use raw_copy::{has_content_beside, is_raw_copy, same_bytes};

#[cfg(test)]
mod data_safety;
#[cfg(test)]
mod perf_bench;
#[cfg(test)]
mod raw_copy_tests;
#[cfg(test)]
mod restore_tests;
#[cfg(test)]
mod tests;

/// The default minimum time between periodic backups (30 minutes, as Anki's).
#[cfg(test)]
const MINIMUM_BACKUP_INTERVAL_SECS: i64 = 30 * 60;

const DAY: i64 = 86_400;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    pub created: TimestampSecs,
    pub size_bytes: u64,
}

impl Collection {
    /// Creates a backup in `backup_folder` if forced or ≥ the minimum interval has passed since
    /// the last one and the collection changed, both by the saved settings. Returns the new file.
    ///
    /// Only a backup that was due thins the old ones. A forced one deletes nothing: it is made for
    /// safety (before a restore, an import, a full download) or because the user asked, and the
    /// file about to be restored may be one that thinning would take.
    pub fn maybe_backup(&mut self, backup_folder: &Path, force: bool) -> Result<Option<PathBuf>> {
        let limits = self.backup_limits()?;
        self.backup_now(backup_folder, force, limits, !force)
    }

    /// [`Collection::maybe_backup`] with custom limits, thinning a forced backup's folder too.
    /// Media is not included (ADR-0008).
    pub fn maybe_backup_with(
        &mut self,
        backup_folder: &Path,
        force: bool,
        limits: BackupLimits,
    ) -> Result<Option<PathBuf>> {
        // Synchronous: waits for a backup in flight, then builds the new one inline (the
        // on-close and pre-restore backups need the file when this returns). The periodic
        // backup uses `start_backup` instead (PERF-BACKUP).
        self.backup_now(backup_folder, force, limits, true)
    }
}

/// Backups in a folder, newest first. A missing folder has none. One that can't be read now doesn't
/// hide the others; if nothing can be read, that is an error: not the same as no backups.
pub fn list_backups(backup_folder: &Path) -> Result<Vec<BackupInfo>> {
    readable(scan(backup_folder)?)
}

/// [`list_backups`] for deciding what to delete: an error if any backup is missing from the list.
fn list_all_backups(backup_folder: &Path) -> Result<Vec<BackupInfo>> {
    complete(scan(backup_folder)?)
}

/// The backups that could be read, newest first, and why others could not.
type Scan = (Vec<BackupInfo>, Option<std::io::Error>);

fn readable((backups, missed): Scan) -> Result<Vec<BackupInfo>> {
    match missed {
        Some(err) if backups.is_empty() => Err(err.into()),
        _ => Ok(backups),
    }
}

fn complete((backups, missed): Scan) -> Result<Vec<BackupInfo>> {
    match missed {
        Some(err) => Err(err.into()),
        None => Ok(backups),
    }
}

fn scan(backup_folder: &Path) -> Result<Scan> {
    match std::fs::read_dir(backup_folder) {
        Ok(entries) => {
            Ok(collect_backups(entries.map(|entry| {
                entry.map(|entry| (entry.path(), entry.metadata()))
            })))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok((Vec::new(), None)),
        Err(e) => Err(e.into()),
    }
}

/// A backup deleted meanwhile is none.
fn collect_backups(
    entries: impl Iterator<Item = std::io::Result<(PathBuf, std::io::Result<Metadata>)>>,
) -> Scan {
    let mut out = Vec::new();
    let mut failed = None;
    for entry in entries {
        let (path, meta) = match entry {
            Ok(entry) => entry,
            // The listing broke off.
            Err(err) => {
                failed = Some(err);
                break;
            }
        };
        let name = path.file_name().and_then(|name| name.to_str());
        let Some(created) = name.and_then(parse_backup_name) else {
            continue;
        };
        let meta = match meta {
            Ok(meta) => meta,
            Err(err) => {
                if err.kind() != std::io::ErrorKind::NotFound {
                    failed = Some(err);
                }
                continue;
            }
        };
        if !meta.is_file() {
            continue;
        }
        out.push(BackupInfo {
            path: path.to_string_lossy().into_owned(),
            created,
            size_bytes: meta.len(),
        });
    }
    out.sort_by_key(|b| std::cmp::Reverse(b.created));
    (out, failed)
}

/// Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m as u32, d as u32)
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m = i64::from(m);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + i64::from(d) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub(crate) fn backup_file_name(stamp: TimestampSecs) -> String {
    format!("backup-{}.colpkg", file_stamp(stamp))
}

pub(crate) fn parse_backup_name(name: &str) -> Option<TimestampSecs> {
    parse_file_stamp(name.strip_prefix("backup-")?.strip_suffix(".colpkg")?)
}

/// `YYYY-MM-DD-HH.MM.SS` (UTC).
fn file_stamp(stamp: TimestampSecs) -> String {
    let days = stamp.0.div_euclid(DAY);
    let secs = stamp.0.rem_euclid(DAY);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}-{:02}.{:02}.{:02}",
        secs / 3600,
        (secs / 60) % 60,
        secs % 60
    )
}

fn parse_file_stamp(stem: &str) -> Option<TimestampSecs> {
    let (date, time) = stem.rsplit_once('-')?;
    let mut date = date.splitn(3, '-');
    let y: i64 = date.next()?.parse().ok()?;
    let m: u32 = date.next()?.parse().ok()?;
    let d: u32 = date.next()?.parse().ok()?;
    let mut time = time.splitn(3, '.');
    let hh: i64 = time.next()?.parse().ok()?;
    let mm: i64 = time.next()?.parse().ok()?;
    let ss: i64 = time.next()?.parse().ok()?;
    // A planted year must not overflow below, and the UI can't show a later one.
    if !(0..=9999).contains(&y)
        || !(1..=12).contains(&m)
        || !(1..=31).contains(&d)
        || hh > 23
        || mm > 59
        || ss > 59
    {
        return None;
    }
    Some(TimestampSecs(
        days_from_civil(y, m, d) * DAY + hh * 3600 + mm * 60 + ss,
    ))
}

/// Anki's thinning: every backup from today and yesterday is kept; then, going back in time, the
/// newest backup of each earlier day (up to `daily`), then of each week (up to `weekly`), then of
/// each month (up to `monthly`). A period already represented by a kept backup is not counted
/// again. `backups` must be newest first. Returns the backups to delete.
pub(crate) fn backups_to_delete(
    backups: &[BackupInfo],
    now: TimestampSecs,
    limits: BackupLimits,
) -> Vec<BackupInfo> {
    let yesterday = now.0.div_euclid(DAY) - 1;
    // Weeks start on Monday; 1970-01-01 was a Thursday.
    let week_of = |day: i64| (day + 3).div_euclid(7);
    let month_of = |day: i64| {
        let (y, m, _) = civil_from_days(day);
        y * 12 + i64::from(m)
    };
    let (mut days, mut weeks, mut months) = (Vec::new(), 0u32, 0u32);
    // Periods already represented by a kept backup.
    let (mut covered_weeks, mut covered_months) = (Vec::new(), Vec::new());
    let mut delete = Vec::new();
    for backup in backups {
        let day = backup.created.0.div_euclid(DAY);
        let (week, month) = (week_of(day), month_of(day));
        let keep = if day >= yesterday {
            true
        } else if days.len() < limits.daily as usize {
            let new_day = !days.contains(&day);
            if new_day {
                days.push(day);
            }
            new_day
        } else if weeks < limits.weekly {
            let new_week = !covered_weeks.contains(&week);
            if new_week {
                weeks += 1;
            }
            new_week
        } else if months < limits.monthly {
            let new_month = !covered_months.contains(&month);
            if new_month {
                months += 1;
            }
            new_month
        } else {
            false
        };
        if keep {
            covered_weeks.push(week);
            covered_months.push(month);
        }
        if !keep {
            delete.push(backup.clone());
        }
    }
    delete
}
