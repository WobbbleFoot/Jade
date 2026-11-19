//! A uniquely named file that is deleted (with any SQLite `-wal`/`-shm`/`-journal` siblings)
//! when dropped. `athena-core` has no `tempfile` dependency; this is all the reader needs.

use std::fs::{File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

use crate::error::Result;

const ATTEMPTS: usize = 16;

#[derive(Debug)]
pub(crate) struct TempFile {
    path: PathBuf,
}

impl TempFile {
    /// Creates a new empty file in `dir` (`create_new`, so an existing file or planted symlink is
    /// never reused) and returns it opened for writing.
    pub(crate) fn create_in(dir: &Path, suffix: &str) -> Result<(Self, File)> {
        let mut last_err = None;
        for _ in 0..ATTEMPTS {
            let name = format!(".athena-import-{:016x}{suffix}", rand::random::<u64>());
            let path = dir.join(name);
            match OpenOptions::new().write(true).create_new(true).open(&path) {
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
}

impl Drop for TempFile {
    fn drop(&mut self) {
        // Best effort: a leftover temp file is harmless and Drop cannot report errors.
        let _ = std::fs::remove_file(&self.path);
        for sibling in ["-wal", "-shm", "-journal"] {
            let mut name = self.path.clone().into_os_string();
            name.push(sibling);
            let _ = std::fs::remove_file(PathBuf::from(name));
        }
    }
}
