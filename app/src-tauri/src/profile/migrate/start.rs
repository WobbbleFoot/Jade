//! When the app starts (BRAND-JADE-b2): decides whether there is anything to move, and lets only
//! one start do it.
//!
//! The lock is a file next to the new folder. It is there only while a move runs. After a killed
//! one it stays, which tells the next start to look at every folder again, not only at the one
//! with the profiles.

use std::fs::{self, File, OpenOptions};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use jade_core::AppError;
use jade_core::brand::APP_NAME;
use jade_core::time::Clock;

use super::{
    BaseDirs, Hooks, MARKER_FILE, Move, Os, Report, Root, RootKind, WINDOWS_TRIES, holds_profiles,
    in_use, io_err, migrate_roots, patiently, plan, present, reason, refused, roots, used_path,
    with_context, write_new,
};
use crate::profile::store::{COLLECTION_FILE, PROFILES_DIR, create_private_dir};

/// End of the lock file's name.
pub const LOCK_SUFFIX: &str = ".moving.lock";

/// Moves what the previous version left, if this is the first start of this one. Must run before
/// anything can create the new folders. `begin` is called when a move starts; what it returns is
/// dropped when it ends.
///
/// `Err`: the profiles were not moved, the old ones are as they were, and the app must not start.
pub fn at_start<T>(
    os: Os,
    base: &BaseDirs,
    new_id: &str,
    clock: &dyn Clock,
    hooks: &Hooks<'_>,
    begin: impl FnOnce() -> T,
) -> Result<Report, AppError> {
    let roots = roots(os, base, new_id);
    let Some(data) = roots.iter().find(|root| root.kind == RootKind::Data) else {
        return Ok(Report::default());
    };
    let lock_path = lock_path(&data.new);
    // The folders first, then the lock: a move that ends in between has finished both.
    let waits = matches!(plan(data)?, Move::Yes { .. });
    if !waits && !present(&lock_path)? {
        remember(data);
        return Ok(Report::default());
    }
    let _lock = StartLock::take(&lock_path).map_err(|e| with_context(e, data, "start-lock"))?;
    let _running = roots
        .iter()
        .any(|root| matches!(plan(root), Ok(Move::Yes { .. })))
        .then(begin);
    let report = migrate_roots(&roots, clock, hooks)?;
    remember(data);
    Ok(report)
}

/// Leaves the file next to the new folder that says it was in use ([`used_path`]), while there is an
/// old one that could take its place.
fn remember(data: &Root) {
    let path = used_path(&data.new);
    let needed = matches!((present(&data.old), present(&path)), (Ok(true), Ok(false)));
    if !needed || !in_use(&data.new) {
        return;
    }
    let name = |path: &Path| path.file_name().unwrap_or_default().display().to_string();
    // Whoever cleans up here reads this: it must be clear which folder holds the cards.
    let (new, old) = (name(&data.new), name(&data.old));
    let note = format!(
        "Your cards are in the folder {new}. Don’t delete that one.\n\nThe folder {old} is from an \
         older version. While it’s still here, this file keeps {APP_NAME} from copying it a second \
         time. You can delete {old} and this file together.\n",
    );
    if let Err(err) = write_new(&path, note.as_bytes()) {
        // The marker in the folder still says it, as long as the folder can be read.
        eprintln!("{}", err.message);
    }
}

fn lock_path(new: &Path) -> PathBuf {
    let mut path = new.as_os_str().to_os_string();
    path.push(LOCK_SUFFIX);
    PathBuf::from(path)
}

/// What the user hears once, over the running app ([`settle`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum News {
    /// The profiles were moved. The old folders are still there, and nothing here ever deletes them.
    Moved(Moved),
    /// The new folder had been in use and was gone, so the old profiles came in again.
    BroughtBack(Root),
    /// This version has profiles of its own that did not come from the old ones, so those were
    /// left alone.
    LeftAlone(Root),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Moved {
    pub data: Root,
    /// The other old folders that exist: window sizes, the web view's own.
    pub others: Vec<PathBuf>,
    /// Used profiles that were not in the old folder. Their disk may have been away.
    pub not_found: Vec<String>,
    /// Only backups came along: no word of cards.
    pub no_cards: bool,
    /// A folder in the old one is a link to a place that both versions use.
    pub shares_folders: bool,
}

/// What the user has not heard yet. Kept in the marker, so a start that is cut off says it again.
pub fn news(os: Os, base: &BaseDirs, new_id: &str) -> Option<News> {
    let mut roots = roots(os, base, new_id);
    let data = roots.iter().position(|root| root.kind == RootKind::Data)?;
    let data = roots.remove(data);
    if !present(&data.old).unwrap_or(false) {
        return None;
    }
    let holds = |folder| holds_profiles(folder).unwrap_or(false);
    let marker = match read_marker(&data.new) {
        Ok(marker) => Some(marker),
        Err(err) if err.kind() == ErrorKind::NotFound => None,
        // Better silent than wrong.
        Err(_) => return None,
    };
    // Told before, or there are no cards to speak of.
    if marker.as_ref().is_some_and(|m| m["told"] != false) || !holds(&data.new) || !holds(&data.old)
    {
        return None;
    }
    let no_cards = |m: &serde_json::Value| m["collections"].as_u64().is_none_or(|n| n == 0);
    if marker
        .as_ref()
        .is_some_and(|m| m["again"] == true && !no_cards(m))
    {
        return Some(News::BroughtBack(data));
    }
    // "You can delete it" is only true of a copy that has the cards, and that nobody has worked with
    // since. Without any, the move must at least know whose are missing.
    let Some(marker) = marker.filter(|m| {
        let moved = m["migratedAt"].as_i64();
        let unfound = m["notFound"]
            .as_array()
            .is_some_and(|names| !names.is_empty());
        (unfound || !no_cards(m)) && moved.is_some_and(|at| !changed_since(&data.old, at))
    }) else {
        return Some(News::LeftAlone(data));
    };
    let names = marker["notFound"].as_array().into_iter().flatten();
    Some(News::Moved(Moved {
        others: roots.iter().filter_map(old_folder).collect(),
        not_found: names
            .filter_map(|n| n.as_str().map(str::to_owned))
            .collect(),
        no_cards: no_cards(&marker),
        shares_folders: marker["sharesFolders"] == true,
        data,
    }))
}

/// The folder of a root that has the old id in its name, if it exists.
fn old_folder(root: &Root) -> Option<PathBuf> {
    let old = match root.kind {
        RootKind::WebKitStore => root.old.parent()?,
        _ => &root.old,
    };
    present(old).unwrap_or(false).then(|| old.to_owned())
}

/// Whether the previous version has written in a collection since `secs` (Unix time). Whole seconds:
/// what it wrote when it was closed just before the move is not later.
fn changed_since(old: &Path, secs: i64) -> bool {
    let since = u64::try_from(secs).map(|secs| UNIX_EPOCH + Duration::from_secs(secs + 1));
    let profiles = fs::read_dir(old.join(PROFILES_DIR));
    profiles.into_iter().flatten().flatten().any(|profile| {
        [COLLECTION_FILE, "collection.db-wal"].iter().any(|file| {
            let written = fs::metadata(profile.path().join(file)).and_then(|meta| meta.modified());
            matches!((written, &since), (Ok(written), Ok(since)) if written > *since)
        })
    })
}

fn read_marker(new: &Path) -> std::io::Result<serde_json::Value> {
    Ok(serde_json::from_slice(&fs::read(new.join(MARKER_FILE))?)?)
}

/// The user has heard it: don't say it again.
pub fn settle(news: &News) -> Result<(), AppError> {
    let (News::Moved(Moved { data, .. }) | News::BroughtBack(data) | News::LeftAlone(data)) = news;
    let mut marker = read_marker(&data.new).unwrap_or_else(
        |_| serde_json::json!({ "version": 1, "leftAlone": data.old.display().to_string() }),
    );
    marker["told"] = true.into();
    // A new file in its place: whole or not at all, and never through a link.
    let path = data.new.join(MARKER_FILE);
    let next = data.new.join(format!("{MARKER_FILE}.tmp"));
    let _ = fs::remove_file(&next);
    write_new(&next, &serde_json::to_vec_pretty(&marker)?)?;
    fs::rename(&next, &path).map_err(|e| io_err("could not write", &path, e))
}

/// Held by the one start that moves the data. Taking it waits for the start that holds it. Only the
/// holder may touch a half-made folder.
pub(super) struct StartLock {
    /// `None` only while it is dropped.
    file: Option<File>,
    path: PathBuf,
}

impl StartLock {
    pub(super) fn take(path: &Path) -> Result<Self, AppError> {
        // An error names the folder, which the user can find.
        let dir = path.parent().unwrap_or(path);
        create_private_dir(dir).map_err(|e| io_err("could not create", dir, e))?;
        loop {
            // Through a link, this would lock (and make) a file somewhere else.
            if fs::symlink_metadata(path).is_ok_and(|meta| meta.is_symlink()) {
                return Err(refused(reason::STRAY_LINK, path, "is a link"));
            }
            let file = patiently(WINDOWS_TRIES, || open_lock(path))
                .map_err(|e| io_err("could not create a file in", dir, e))?;
            file.lock().map_err(|e| io_err("could not lock", path, e))?;
            // The one before removed the file when it was done. A lock on a removed file keeps
            // nobody out.
            if is_at(&file, path) {
                return Ok(Self {
                    file: Some(file),
                    path: path.to_owned(),
                });
            }
        }
    }

    /// As when another process ends whose file is already removed.
    #[cfg(all(test, unix))]
    pub(super) fn release_only(mut self) {
        drop(self.file.take());
        std::mem::forget(self);
    }
}

impl Drop for StartLock {
    fn drop(&mut self) {
        // Removed while still locked, so that whoever waits for it sees that it is gone.
        #[cfg(unix)]
        let _ = fs::remove_file(&self.path);
        drop(self.file.take());
        // Refused while any other start has it open: the last one removes it.
        #[cfg(not(unix))]
        let _ = fs::remove_file(&self.path);
    }
}

fn open_lock(path: &Path) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.create(true).truncate(false).write(true);
    // Shared for reading and writing, not for deleting: nobody can remove or replace the file while
    // a start has it open, so the path always names it (`is_at`).
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut options, 0x1 | 0x2);
    options.open(path)
}

/// Whether `path` still names the open `file`.
#[cfg(unix)]
fn is_at(file: &File, path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let id = |meta: fs::Metadata| (meta.dev(), meta.ino());
    match (file.metadata(), fs::symlink_metadata(path)) {
        (Ok(open), Ok(named)) => id(open) == id(named),
        _ => false,
    }
}

/// It does as long as `file` is open ([`open_lock`]).
#[cfg(not(unix))]
fn is_at(_: &File, _: &Path) -> bool {
    true
}
