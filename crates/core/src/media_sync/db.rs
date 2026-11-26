//! `media.db`: the client's media tracking database (SYNC_PROTOCOL §5).
//!
//! A small SQLite file beside the collection, separate from it so media scans never touch the
//! collection's transaction, undo or usn state.

use std::collections::HashMap;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Transaction, params};

use crate::error::{AppError, Result};

/// Schema version stored in `PRAGMA user_version`.
const SCHEMA_VERSION: i64 = 1;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS media (
  fname TEXT PRIMARY KEY NOT NULL,
  -- NULL when the file was deleted locally (a pending deletion while dirty).
  sha1  TEXT,
  -- File modification time in ms since the epoch, and size in bytes, from the last scan;
  -- an unchanged (mtime, size) pair skips hashing.
  mtime INTEGER NOT NULL,
  size  INTEGER NOT NULL,
  -- 1 = changed locally since the last media sync.
  dirty INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS media_dirty ON media(dirty) WHERE dirty = 1;
CREATE TABLE IF NOT EXISTS meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_media_usn INTEGER NOT NULL
);
INSERT OR IGNORE INTO meta (id, last_media_usn) VALUES (1, 0);
";

/// One tracked file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MediaEntry {
    pub fname: String,
    pub sha1: Option<String>,
    pub mtime: i64,
    pub size: i64,
    pub dirty: bool,
}

/// An open `media.db`.
#[derive(Debug)]
pub(crate) struct MediaDb {
    conn: Connection,
}

impl MediaDb {
    /// Opens (creating and migrating if needed) the database at `path`.
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version > SCHEMA_VERSION {
            return Err(AppError::db(format!(
                "media.db schema {version} is newer than this app ({SCHEMA_VERSION})"
            )));
        }
        conn.execute_batch(&format!(
            "BEGIN; {SCHEMA} PRAGMA user_version = {SCHEMA_VERSION}; COMMIT;"
        ))?;
        Ok(Self { conn })
    }

    pub fn transaction(&mut self) -> Result<Transaction<'_>> {
        Ok(self.conn.transaction()?)
    }

    /// Every tracked entry, keyed by name.
    pub fn all_entries(&self) -> Result<HashMap<String, MediaEntry>> {
        let mut stmt = self
            .conn
            .prepare("SELECT fname, sha1, mtime, size, dirty FROM media")?;
        let rows = stmt.query_map([], row_to_entry)?;
        let mut out = HashMap::new();
        for row in rows {
            let entry = row?;
            out.insert(entry.fname.clone(), entry);
        }
        Ok(out)
    }

    pub fn entry(&self, fname: &str) -> Result<Option<MediaEntry>> {
        Ok(self
            .conn
            .query_row(
                "SELECT fname, sha1, mtime, size, dirty FROM media WHERE fname = ?1",
                [fname],
                row_to_entry,
            )
            .optional()?)
    }

    /// Entries awaiting upload (additions, changes and deletions), by name.
    pub fn dirty_entries(&self) -> Result<Vec<MediaEntry>> {
        let mut stmt = self.conn.prepare(
            "SELECT fname, sha1, mtime, size, dirty FROM media WHERE dirty = 1 ORDER BY fname",
        )?;
        let rows = stmt.query_map([], row_to_entry)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn dirty_count(&self) -> Result<u32> {
        Ok(self
            .conn
            .query_row("SELECT count(*) FROM media WHERE dirty = 1", [], |r| {
                r.get(0)
            })?)
    }

    /// After an upload: clean entries are kept, uploaded deletions are forgotten.
    pub fn mark_clean(&mut self, fnames: &[String]) -> Result<()> {
        let tx = self.conn.transaction()?;
        for fname in fnames {
            tx.execute(
                "DELETE FROM media WHERE fname = ?1 AND sha1 IS NULL",
                [fname],
            )?;
            tx.execute("UPDATE media SET dirty = 0 WHERE fname = ?1", [fname])?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Inserts or replaces one entry.
    pub fn put(&self, e: &MediaEntry) -> Result<()> {
        self.conn
            .prepare_cached(
                "INSERT OR REPLACE INTO media (fname, sha1, mtime, size, dirty) VALUES (?1, ?2, ?3, ?4, ?5)",
            )?
            .execute(params![e.fname, e.sha1, e.mtime, e.size, e.dirty])?;
        Ok(())
    }

    /// Forgets an entry.
    pub fn remove(&self, fname: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM media WHERE fname = ?1", [fname])?;
        Ok(())
    }

    /// Marks every present file dirty (after a media sanity mismatch: re-offer everything).
    pub fn mark_all_present_dirty(&self) -> Result<()> {
        self.conn
            .execute("UPDATE media SET dirty = 1 WHERE sha1 IS NOT NULL", [])?;
        Ok(())
    }

    /// Number of files present locally.
    pub fn present_count(&self) -> Result<u64> {
        let n: i64 = self.conn.query_row(
            "SELECT count(*) FROM media WHERE sha1 IS NOT NULL",
            [],
            |r| r.get(0),
        )?;
        Ok(u64::try_from(n).unwrap_or(0))
    }

    pub fn last_media_usn(&self) -> Result<i32> {
        Ok(self
            .conn
            .query_row("SELECT last_media_usn FROM meta WHERE id = 1", [], |r| {
                r.get(0)
            })?)
    }

    pub fn set_last_media_usn(&self, usn: i32) -> Result<()> {
        self.conn
            .execute("UPDATE meta SET last_media_usn = ?1 WHERE id = 1", [usn])?;
        Ok(())
    }
}

/// Inserts or replaces an entry inside a scan transaction.
pub(crate) fn upsert(tx: &Transaction<'_>, e: &MediaEntry) -> Result<()> {
    tx.prepare_cached(
        "INSERT OR REPLACE INTO media (fname, sha1, mtime, size, dirty) VALUES (?1, ?2, ?3, ?4, ?5)",
    )?
    .execute(params![e.fname, e.sha1, e.mtime, e.size, e.dirty])?;
    Ok(())
}

fn row_to_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<MediaEntry> {
    Ok(MediaEntry {
        fname: row.get(0)?,
        sha1: row.get(1)?,
        mtime: row.get(2)?,
        size: row.get(3)?,
        dirty: row.get(4)?,
    })
}
