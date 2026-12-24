//! A uniquely named file that is deleted (with any SQLite `-wal`/`-shm`/`-journal` siblings)
//! when dropped. `jade-core` has no `tempfile` dependency; this is all the reader needs.

use std::fs::{File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

use crate::error::Result;

const ATTEMPTS: usize = 16;

/// Every temp file name starts with this, then 16 lower-case hex digits, then the suffix. The
/// legacy spelling is kept: media check and the backup job's stale sweep key on it (JADE-RENAME
/// owns the rename).
pub(crate) const TEMP_PREFIX: &str = ".athena-import-";

/// The suffix of a media file being restored. Media check skips `*.athena-tmp` names.
pub(crate) const MEDIA_TEMP_SUFFIX: &str = ".athena-tmp";

/// Whether `name` is exactly a temp name `TempFile::create_in(_, MEDIA_TEMP_SUFFIX)` makes:
/// `.athena-import-` + 16 lower-case hex digits + `.athena-tmp`.
pub(crate) fn is_restore_media_temp(name: &str) -> bool {
    name.strip_prefix(TEMP_PREFIX)
        .and_then(|rest| rest.strip_suffix(MEDIA_TEMP_SUFFIX))
        .is_some_and(|hex| {
            hex.len() == 16 && hex.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        })
}

#[derive(Debug)]
pub(crate) struct TempFile {
    path: PathBuf,
}

impl TempFile {
    /// Creates a new empty file in `dir` (`create_new`, so an existing file or planted symlink is
    /// never reused) and returns it opened for writing.
    pub(crate) fn create_in(dir: &Path, suffix: &str) -> Result<(Self, File)> {
        Self::create_with(dir, suffix, &OpenOptions::new())
    }

    /// Like [`Self::create_in`], readable and writable by the user only (mode 0600 on Unix, as
    /// Anki's `NamedTempFile`), for a file holding the user's collection (SEC-IMPORT-HARDEN).
    pub(crate) fn create_private_in(dir: &Path, suffix: &str) -> Result<(Self, File)> {
        let mut options = OpenOptions::new();
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        Self::create_with(dir, suffix, &options)
    }

    fn create_with(dir: &Path, suffix: &str, options: &OpenOptions) -> Result<(Self, File)> {
        let mut last_err = None;
        for _ in 0..ATTEMPTS {
            let name = format!("{TEMP_PREFIX}{:016x}{suffix}", rand::random::<u64>());
            let path = dir.join(name);
            match options.clone().write(true).create_new(true).open(&path) {
                Ok(file) => return Ok((Self { path }, file)),
                Err(err) if err.kind() == io::ErrorKind::AlreadyExists => last_err = Some(err),
                Err(err) => return Err(err.into()),
            }
        }
        Err(last_err
            .unwrap_or_else(|| io::Error::other("could not create a temporary file"))
            .into())
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    /// Leaves the file where it is.
    pub(crate) fn keep(mut self) {
        // Drop removes nothing then.
        self.path = PathBuf::new();
    }

    /// Renames the temp file over `target` (replacing it), so `target` holds either its old
    /// bytes or the complete new ones, never a partial file (Anki's `atomic_rename`, anki-ref
    /// `rslib/io/src/lib.rs:255-284`). Every handle to the file must be closed first (Windows
    /// cannot rename an open file). With `sync`, the data is flushed to disk before the rename.
    /// On error the temp file is removed and `target` is untouched.
    pub(crate) fn persist(mut self, target: &Path, sync: bool) -> Result<()> {
        if sync {
            OpenOptions::new()
                .write(true)
                .open(&self.path)?
                .sync_all()?;
        }
        std::fs::rename(&self.path, target)?;
        // Renamed away: Drop must not remove anything under the old name.
        self.path = PathBuf::new();
        Ok(())
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        if self.path.as_os_str().is_empty() {
            return;
        }
        // Best effort: a leftover temp file is harmless and Drop cannot report errors.
        let _ = std::fs::remove_file(&self.path);
        for sibling in ["-wal", "-shm", "-journal"] {
            let mut name = self.path.clone().into_os_string();
            name.push(sibling);
            let _ = std::fs::remove_file(PathBuf::from(name));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import_export::package::test_writer::TestDir;

    #[test]
    fn a_restore_media_temp_name_is_recognised_exactly() {
        let dir = TestDir::new();
        let (temp, file) = TempFile::create_in(dir.path(), MEDIA_TEMP_SUFFIX).unwrap();
        drop(file);
        let name = temp.path().file_name().unwrap().to_str().unwrap();
        assert!(is_restore_media_temp(name), "{name}");
        assert!(is_restore_media_temp(
            ".athena-import-0123456789abcdef.athena-tmp"
        ));
        for other in [
            ".athena-import-0123456789ABCDEF.athena-tmp",
            ".athena-import-0123456789abcde.athena-tmp",
            ".athena-import-0123456789abcdef0.athena-tmp",
            "athena-import-0123456789abcdef.athena-tmp", // jade-rename: legacy
            ".athena-import-0123456789abcdef.restore.anki2",
            ".athena-import-0123456789abcdef.athena-tmpx", // jade-rename: legacy
            ".athena-import-.athena-tmp",
            "a.png.athena-tmp",
        ] {
            assert!(!is_restore_media_temp(other), "{other}");
        }
    }

    #[test]
    fn persist_replaces_the_target_and_leaves_no_temp() {
        let dir = TestDir::new();
        let target = dir.file("t.bin");
        for sync in [false, true] {
            std::fs::write(&target, b"old").unwrap();
            let (temp, mut file) = TempFile::create_in(dir.path(), MEDIA_TEMP_SUFFIX).unwrap();
            std::io::Write::write_all(&mut file, b"new").unwrap();
            drop(file);
            temp.persist(&target, sync).unwrap();
            assert_eq!(std::fs::read(&target).unwrap(), b"new");
            assert_eq!(dir.entries(), 1);
        }
    }

    #[test]
    fn a_failed_persist_removes_the_temp_and_keeps_the_target() {
        let dir = TestDir::new();
        // Renaming a file over a non-empty directory fails on every platform.
        let target = dir.file("taken");
        std::fs::create_dir(&target).unwrap();
        std::fs::write(target.join("inside"), b"x").unwrap();
        let (temp, file) = TempFile::create_in(dir.path(), MEDIA_TEMP_SUFFIX).unwrap();
        drop(file);
        temp.persist(&target, false).unwrap_err();
        assert_eq!(dir.entries(), 1);
        assert!(target.join("inside").is_file());
    }
}
