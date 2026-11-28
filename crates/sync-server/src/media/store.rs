//! Content-addressed media blobs shared by all users (SYNC_PROTOCOL §1, §5).
//!
//! Blobs are keyed by lowercase hex SHA-1. A user can only reach a blob through a row of their
//! own media table, so sharing a blob between users (dedup) never leaks it. A global reference
//! count (one reference per live `(user, fname)` row) lets the last reference delete the blob,
//! which is what account deletion relies on.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use athena_sync_types::is_valid_sha1_hex;
use rusqlite::{Connection, OptionalExtension};

/// Storage failure.
#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("media store I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("media store database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("invalid blob key")]
    BadKey,
    #[error("media store lock poisoned")]
    Poisoned,
}

/// Where blobs live. Implementations must be safe to call from blocking threads.
pub trait MediaStore: Send + Sync + std::fmt::Debug {
    /// Stores `data` under `sha1` (idempotent: an existing blob is kept).
    fn put(&self, sha1: &str, data: &[u8]) -> Result<(), StoreError>;
    /// The blob, or `None`.
    fn get(&self, sha1: &str) -> Result<Option<Vec<u8>>, StoreError>;
    /// Adds a reference to `sha1`.
    fn retain(&self, sha1: &str) -> Result<(), StoreError>;
    /// Drops a reference; the blob is deleted when none are left.
    fn release(&self, sha1: &str) -> Result<(), StoreError>;
}

/// Blobs as files under `<root>/blobs/<first two hex digits>/<sha1>`.
#[derive(Debug)]
pub struct FsStore {
    root: PathBuf,
    refs: Mutex<Connection>,
}

impl FsStore {
    pub fn open(root: &Path) -> Result<Self, StoreError> {
        fs::create_dir_all(root.join("blobs"))?;
        let refs = Connection::open(root.join("refs.db"))?;
        refs.execute_batch(
            "CREATE TABLE IF NOT EXISTS refs (sha1 TEXT PRIMARY KEY, count INTEGER NOT NULL)",
        )?;
        Ok(Self {
            root: root.to_path_buf(),
            refs: Mutex::new(refs),
        })
    }

    fn path(&self, sha1: &str) -> Result<PathBuf, StoreError> {
        // The key becomes a path, so it must be exactly 40 hex digits.
        if !is_valid_sha1_hex(sha1) {
            return Err(StoreError::BadKey);
        }
        Ok(self.root.join("blobs").join(&sha1[..2]).join(sha1))
    }

    /// Current reference count (tests).
    pub fn ref_count(&self, sha1: &str) -> Result<i64, StoreError> {
        let refs = self.refs.lock().map_err(|_| StoreError::Poisoned)?;
        Ok(refs
            .query_row("SELECT count FROM refs WHERE sha1 = ?1", [sha1], |r| {
                r.get(0)
            })
            .optional()?
            .unwrap_or(0))
    }
}

impl MediaStore for FsStore {
    fn put(&self, sha1: &str, data: &[u8]) -> Result<(), StoreError> {
        let path = self.path(sha1)?;
        if path.exists() {
            return Ok(());
        }
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension(format!("tmp{}", std::process::id()));
        {
            let mut file = fs::File::create(&tmp)?;
            file.write_all(data)?;
            file.sync_all()?;
        }
        fs::rename(&tmp, &path)?;
        Ok(())
    }

    fn get(&self, sha1: &str) -> Result<Option<Vec<u8>>, StoreError> {
        match fs::read(self.path(sha1)?) {
            Ok(data) => Ok(Some(data)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    fn retain(&self, sha1: &str) -> Result<(), StoreError> {
        self.path(sha1)?;
        let refs = self.refs.lock().map_err(|_| StoreError::Poisoned)?;
        refs.execute(
            "INSERT INTO refs (sha1, count) VALUES (?1, 1)
             ON CONFLICT(sha1) DO UPDATE SET count = count + 1",
            [sha1],
        )?;
        Ok(())
    }

    fn release(&self, sha1: &str) -> Result<(), StoreError> {
        let path = self.path(sha1)?;
        let refs = self.refs.lock().map_err(|_| StoreError::Poisoned)?;
        refs.execute("UPDATE refs SET count = count - 1 WHERE sha1 = ?1", [sha1])?;
        let left: Option<i64> = refs
            .query_row("SELECT count FROM refs WHERE sha1 = ?1", [sha1], |r| {
                r.get(0)
            })
            .optional()?;
        if left.is_none_or(|n| n <= 0) {
            refs.execute("DELETE FROM refs WHERE sha1 = ?1", [sha1])?;
            match fs::remove_file(path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                _ => {}
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: &str = "a9993e364706816aba3e25717850c26c9cd0d89d"; // sha1("abc")

    #[test]
    fn refcounted_blobs() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/test-scratch")
            .join(format!("media-store-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let s = FsStore::open(&dir).unwrap();
        s.put(H, b"abc").unwrap();
        s.put(H, b"abc").unwrap();
        s.retain(H).unwrap();
        s.retain(H).unwrap();
        assert_eq!(s.ref_count(H).unwrap(), 2);
        s.release(H).unwrap();
        assert_eq!(s.get(H).unwrap().as_deref(), Some(&b"abc"[..]));
        s.release(H).unwrap();
        assert_eq!(s.get(H).unwrap(), None);
        assert!(matches!(s.put("../etc", b"x"), Err(StoreError::BadKey)));
        drop(s); // Windows can't delete the refs db while the connection is open
        fs::remove_dir_all(dir).unwrap();
    }
}
