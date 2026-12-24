//! When the app starts (BRAND-JADE-b2): decides whether there is anything to move, and lets only
//! one start do it.
//!
//! The lock is a file next to the new folder. It is there only while a move runs. After a killed
//! one it stays, which tells the next start to look at every folder again, not only at the one
//! with the profiles.

use std::fs::{self, File, OpenOptions};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use jade_core::AppError;
use jade_core::time::Clock;

use super::{
    BaseDirs, Hooks, MARKER_FILE, Move, Os, Report, Root, RootKind, holds_profiles, io_err,
    migrate_roots, plan, present, roots, with_context,
};
use crate::profile::store::create_private_dir;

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
    if !waits(data)? && !present(&lock_path) {
        return Ok(Report::default());
    }
    let _lock = StartLock::take(&lock_path).map_err(|e| with_context(e, data, "start-lock"))?;
    let _running = roots
        .iter()
        .any(|root| matches!(plan(root), Ok(Move::Yes { .. })))
        .then(begin);
    migrate_roots(&roots, clock, hooks)
}

fn waits(data: &Root) -> Result<bool, AppError> {
    let plan = plan(data).map_err(|e| with_context(e, data, "look"))?;
    Ok(matches!(plan, Move::Yes { .. }))
}

fn lock_path(new: &Path) -> PathBuf {
    let mut path = new.as_os_str().to_os_string();
    path.push(LOCK_SUFFIX);
    PathBuf::from(path)
}

/// What the user hears once, over the running app ([`settle`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum News {
    /// The profiles were moved. The old folder is still there, and nothing here ever deletes it.
    Moved(Root),
    /// This version has profiles of its own that did not come from the old ones, so those were
    /// left alone.
    LeftAlone(Root),
}

/// What the user has not heard yet. Kept in the marker, so a start that is cut off says it again.
pub fn news(os: Os, base: &BaseDirs, new_id: &str) -> Option<News> {
    let mut roots = roots(os, base, new_id).into_iter();
    let data = roots.find(|root| root.kind == RootKind::Data)?;
    if !present(&data.old) {
        return None;
    }
    match read_marker(&data.new) {
        Ok(marker) => (marker["told"] == false).then_some(News::Moved(data)),
        Err(err) if err.kind() == ErrorKind::NotFound => {
            let both = holds_profiles(&data.new).unwrap_or(false)
                && holds_profiles(&data.old).unwrap_or(false);
            both.then_some(News::LeftAlone(data))
        }
        // Better silent than wrong.
        Err(_) => None,
    }
}

fn read_marker(new: &Path) -> std::io::Result<serde_json::Value> {
    Ok(serde_json::from_slice(&fs::read(new.join(MARKER_FILE))?)?)
}

/// The user has heard it: don't say it again.
pub fn settle(news: &News) -> Result<(), AppError> {
    let (new, mut marker) = match news {
        News::Moved(data) => (&data.new, read_marker(&data.new)?),
        News::LeftAlone(data) => (
            &data.new,
            serde_json::json!({ "version": 1, "leftAlone": data.old.display().to_string() }),
        ),
    };
    marker["told"] = true.into();
    let path = new.join(MARKER_FILE);
    fs::write(&path, serde_json::to_vec_pretty(&marker)?)
        .map_err(|e| io_err("could not write", &path, e))
}

/// Held by the one start that moves the data. Taking it waits for the start that holds it.
pub(super) struct StartLock {
    file: File,
    path: PathBuf,
}

impl StartLock {
    pub(super) fn take(path: &Path) -> Result<Self, AppError> {
        // An error names the folder, which the user can find.
        let dir = path.parent().unwrap_or(path);
        create_private_dir(dir).map_err(|e| io_err("could not create", dir, e))?;
        loop {
            let file = OpenOptions::new()
                .create(true)
                .truncate(false)
                .write(true)
                .open(path)
                .map_err(|e| io_err("could not create a file in", dir, e))?;
            file.lock().map_err(|e| io_err("could not lock", path, e))?;
            // The one before removed the file when it was done. A lock on a removed file keeps
            // nobody out.
            if is_at(&file, path) {
                return Ok(Self {
                    file,
                    path: path.to_owned(),
                });
            }
        }
    }

    /// As when another process ends whose file is already removed.
    #[cfg(all(test, unix))]
    pub(super) fn release_only(self) {
        let _ = self.file.unlock();
        std::mem::forget(self);
    }
}

impl Drop for StartLock {
    fn drop(&mut self) {
        // Removed while still locked, so that whoever waits for it sees that it is gone.
        let _ = fs::remove_file(&self.path);
        let _ = self.file.unlock();
    }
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

/// The standard library can't compare two files here: it is there or it isn't.
#[cfg(not(unix))]
fn is_at(_: &File, path: &Path) -> bool {
    present(path)
}
