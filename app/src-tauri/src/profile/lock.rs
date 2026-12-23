//! Cross-process collection lock (P09.01).
//!
//! Uses an advisory OS lock (`flock`/`LockFileEx` via `File::try_lock`) on
//! `<profile>/collection.lock`. The OS drops the lock when the process dies, so a crash never
//! leaves a stale lock behind. The file itself stays in place; it carries the holder's pid for
//! diagnostics only.

use std::fs::{File, OpenOptions, TryLockError};
use std::io::Write;
use std::path::{Path, PathBuf};

use jade_core::AppError;

/// File name of the lock inside a profile folder.
pub const LOCK_FILE: &str = "collection.lock";

/// Holds the lock until dropped.
#[derive(Debug)]
pub struct CollectionLock {
    file: File,
    path: PathBuf,
}

impl CollectionLock {
    /// Takes the exclusive lock for the profile folder `dir`, or fails with `Conflict` if another
    /// process (or another handle in this process) holds it.
    pub fn acquire(dir: &Path) -> Result<Self, AppError> {
        let path = dir.join(LOCK_FILE);
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(&path)?;
        match file.try_lock() {
            Ok(()) => {}
            Err(TryLockError::WouldBlock) => {
                return Err(
                    AppError::conflict("this profile is already open in another process")
                        .with_details(serde_json::json!({
                            "reason": "inUse",
                            "lock": path.display().to_string(),
                        })),
                );
            }
            Err(TryLockError::Error(err)) => return Err(err.into()),
        }
        file.set_len(0)?;
        write!(file, "{}", std::process::id())?;
        file.flush()?;
        Ok(Self { file, path })
    }

    /// Where the lock file lives.
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for CollectionLock {
    fn drop(&mut self) {
        // Closing the handle releases it anyway; unlocking explicitly makes it immediate.
        let _ = self.file.unlock();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::store::tests::TempDir;
    use std::io::{Read, Seek, SeekFrom};

    #[test]
    fn second_lock_conflicts_until_first_dropped() {
        let dir = TempDir::new("lock");
        let first = CollectionLock::acquire(dir.path()).unwrap();
        let err = CollectionLock::acquire(dir.path()).unwrap_err();
        assert_eq!(err.kind, jade_core::AppErrorKind::Conflict);
        assert!(first.path().ends_with(LOCK_FILE));
        drop(first);
        let again = CollectionLock::acquire(dir.path()).unwrap();
        // Read through the held handle: on Windows the lock is mandatory, so a second handle
        // cannot read the locked region (the pid is for human diagnostics only).
        let mut pid = String::new();
        let mut held = &again.file;
        held.seek(SeekFrom::Start(0)).unwrap();
        held.read_to_string(&mut pid).unwrap();
        assert_eq!(pid, std::process::id().to_string());
    }
}
