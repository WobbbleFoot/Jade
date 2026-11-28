//! Account database: users, login sessions and token hashes (SYNC_PROTOCOL §1, §3).
//!
//! SQLite through `rusqlite` (the same SQLite the collection code links). Calls are blocking;
//! handlers run them on `spawn_blocking`.

use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, OptionalExtension, params};

use crate::config::DatabaseUrl;

/// Migrations in order; `PRAGMA user_version` records how many have run.
const MIGRATIONS: &[&str] = &[include_str!("../migrations/0001_accounts.sql")];

/// Database failure. The message never contains passwords or tokens.
#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("database lock poisoned")]
    Poisoned,
    #[error("database schema is newer than this server (version {0})")]
    TooNew(usize),
    #[error("could not create database directory: {0}")]
    Io(#[from] std::io::Error),
}

/// A stored user.
#[derive(Clone, PartialEq, Eq)]
pub struct UserRow {
    pub id: i64,
    pub email: String,
    pub password_hash: String,
    pub created_at: i64,
}

/// A freshly issued token pair, as hashes with expiry times.
#[derive(Clone)]
pub struct TokenHashes {
    pub access_hash: String,
    pub access_expires_at: i64,
    pub refresh_hash: String,
    pub refresh_expires_at: i64,
}

impl std::fmt::Debug for UserRow {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UserRow")
            .field("id", &self.id)
            .field("email", &self.email)
            .field("password_hash", &"<redacted>")
            .field("created_at", &self.created_at)
            .finish()
    }
}

impl std::fmt::Debug for TokenHashes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TokenHashes")
            .field("access_hash", &"<redacted>")
            .field("access_expires_at", &self.access_expires_at)
            .field("refresh_hash", &"<redacted>")
            .field("refresh_expires_at", &self.refresh_expires_at)
            .finish()
    }
}

/// The account store.
#[derive(Debug)]
pub struct Store {
    conn: Mutex<Connection>,
}

impl Store {
    /// Opens (creating if needed) and migrates the database.
    pub fn open(url: &DatabaseUrl) -> Result<Self, DbError> {
        let conn = match url {
            DatabaseUrl::SqliteMemory => Connection::open_in_memory()?,
            DatabaseUrl::SqliteFile(path) => {
                if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
                    std::fs::create_dir_all(parent)?;
                }
                let conn = Connection::open(path)?;
                conn.pragma_update(None, "journal_mode", "WAL")?;
                conn
            }
        };
        conn.pragma_update(None, "foreign_keys", true)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        migrate(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn conn(&self) -> Result<MutexGuard<'_, Connection>, DbError> {
        self.conn.lock().map_err(|_| DbError::Poisoned)
    }

    /// The schema version (number of applied migrations).
    pub fn schema_version(&self) -> Result<usize, DbError> {
        let conn = self.conn()?;
        user_version(&conn)
    }

    /// Creates a user. `Ok(None)` if the email is taken (case-insensitively).
    pub fn create_user(
        &self,
        email: &str,
        password_hash: &str,
        now: i64,
    ) -> Result<Option<i64>, DbError> {
        let conn = self.conn()?;
        let inserted = conn.execute(
            "INSERT INTO users (email, password_hash, created_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(email) DO NOTHING",
            params![email, password_hash, now],
        )?;
        Ok((inserted == 1).then(|| conn.last_insert_rowid()))
    }

    pub fn user_by_email(&self, email: &str) -> Result<Option<UserRow>, DbError> {
        self.user_where("email = ?1", email)
    }

    pub fn user_by_id(&self, id: i64) -> Result<Option<UserRow>, DbError> {
        self.user_where("id = ?1", id)
    }

    fn user_where(
        &self,
        clause: &str,
        value: impl rusqlite::ToSql,
    ) -> Result<Option<UserRow>, DbError> {
        let sql = format!("SELECT id, email, password_hash, created_at FROM users WHERE {clause}");
        Ok(self
            .conn()?
            .query_row(&sql, [value], |row| {
                Ok(UserRow {
                    id: row.get(0)?,
                    email: row.get(1)?,
                    password_hash: row.get(2)?,
                    created_at: row.get(3)?,
                })
            })
            .optional()?)
    }

    /// Starts a login session with its first token pair.
    pub fn create_session(
        &self,
        user_id: i64,
        session_id: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> Result<(), DbError> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO sessions (id, user_id, created_at) VALUES (?1, ?2, ?3)",
            params![session_id, user_id, now],
        )?;
        insert_pair(&tx, session_id, tokens)?;
        tx.commit()?;
        Ok(())
    }

    /// The user owning an unexpired access token.
    pub fn user_for_access_token(&self, hash: &str, now: i64) -> Result<Option<i64>, DbError> {
        Ok(self
            .conn()?
            .query_row(
                "SELECT s.user_id FROM tokens t JOIN sessions s ON s.id = t.session_id
                 WHERE t.hash = ?1 AND t.kind = 'access' AND t.expires_at > ?2",
                params![hash, now],
                |row| row.get(0),
            )
            .optional()?)
    }

    /// Rotation: if `old_refresh_hash` is a live refresh token, revokes every token of its
    /// session and stores `tokens` in its place. Returns the user id, or `None` if the token is
    /// unknown, expired or already used.
    pub fn rotate_refresh(
        &self,
        old_refresh_hash: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> Result<Option<i64>, DbError> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        let found: Option<(String, i64)> = tx
            .query_row(
                "SELECT s.id, s.user_id FROM tokens t JOIN sessions s ON s.id = t.session_id
                 WHERE t.hash = ?1 AND t.kind = 'refresh' AND t.expires_at > ?2",
                params![old_refresh_hash, now],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let Some((session_id, user_id)) = found else {
            return Ok(None);
        };
        tx.execute("DELETE FROM tokens WHERE session_id = ?1", [&session_id])?;
        insert_pair(&tx, &session_id, tokens)?;
        tx.commit()?;
        Ok(Some(user_id))
    }

    /// Logout: deletes the session holding this refresh token (and so all its tokens).
    /// Returns whether a session was found.
    pub fn delete_session_by_refresh(&self, refresh_hash: &str) -> Result<bool, DbError> {
        let deleted = self.conn()?.execute(
            "DELETE FROM sessions WHERE id IN
               (SELECT session_id FROM tokens WHERE hash = ?1 AND kind = 'refresh')",
            [refresh_hash],
        )?;
        Ok(deleted > 0)
    }

    /// Deletes a user with every session and token.
    pub fn delete_user(&self, user_id: i64) -> Result<(), DbError> {
        self.conn()?
            .execute("DELETE FROM users WHERE id = ?1", [user_id])?;
        Ok(())
    }

    /// Removes expired tokens and sessions left without tokens.
    pub fn purge_expired(&self, now: i64) -> Result<(), DbError> {
        let conn = self.conn()?;
        conn.execute("DELETE FROM tokens WHERE expires_at <= ?1", [now])?;
        conn.execute(
            "DELETE FROM sessions WHERE id NOT IN (SELECT session_id FROM tokens)",
            [],
        )?;
        Ok(())
    }

    /// Number of stored tokens (tests and metrics).
    pub fn token_count(&self) -> Result<i64, DbError> {
        Ok(self
            .conn()?
            .query_row("SELECT count(*) FROM tokens", [], |row| row.get(0))?)
    }

    /// Number of users (metrics).
    pub fn user_count(&self) -> Result<i64, DbError> {
        Ok(self
            .conn()?
            .query_row("SELECT count(*) FROM users", [], |row| row.get(0))?)
    }
}

fn insert_pair(conn: &Connection, session_id: &str, t: &TokenHashes) -> Result<(), DbError> {
    let mut stmt = conn.prepare_cached(
        "INSERT INTO tokens (hash, session_id, kind, expires_at) VALUES (?1, ?2, ?3, ?4)",
    )?;
    stmt.execute(params![
        t.access_hash,
        session_id,
        "access",
        t.access_expires_at
    ])?;
    stmt.execute(params![
        t.refresh_hash,
        session_id,
        "refresh",
        t.refresh_expires_at
    ])?;
    Ok(())
}

fn user_version(conn: &Connection) -> Result<usize, DbError> {
    let v: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    Ok(usize::try_from(v).unwrap_or(0))
}

fn migrate(conn: &Connection) -> Result<(), DbError> {
    let current = user_version(conn)?;
    if current > MIGRATIONS.len() {
        return Err(DbError::TooNew(current));
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(current) {
        conn.execute_batch(&format!(
            "BEGIN; {sql}; PRAGMA user_version = {}; COMMIT;",
            index + 1
        ))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_output_redacts_hashes() {
        let user = UserRow {
            id: 1,
            email: "a@b.c".into(),
            password_hash: "$argon2id$SECRET".into(),
            created_at: 0,
        };
        let text = format!("{user:?} {:?}", pair("SECRET", 5));
        assert!(!text.contains("SECRET"), "{text}");
        assert!(text.contains("a@b.c"));
    }

    fn pair(tag: &str, exp: i64) -> TokenHashes {
        TokenHashes {
            access_hash: format!("a-{tag}"),
            access_expires_at: exp,
            refresh_hash: format!("r-{tag}"),
            refresh_expires_at: exp * 10,
        }
    }

    #[test]
    fn migrations_are_idempotent_on_a_file() {
        // Scratch files live under target/, not the system temp dir.
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/test-scratch")
            .join(format!("sync-server-db-{}", std::process::id()));
        let path = dir.join("nested/accounts.db");
        let url = DatabaseUrl::SqliteFile(path.clone());
        {
            let store = Store::open(&url).unwrap();
            assert_eq!(store.schema_version().unwrap(), MIGRATIONS.len());
            store.create_user("a@b.c", "h", 1).unwrap().unwrap();
        }
        let store = Store::open(&url).unwrap();
        assert_eq!(store.user_count().unwrap(), 1);
        drop(store); // Windows can't delete a file while the connection is open
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn emails_are_unique_case_insensitively() {
        let s = Store::open(&DatabaseUrl::SqliteMemory).unwrap();
        assert!(s.create_user("a@b.c", "h", 1).unwrap().is_some());
        assert!(s.create_user("A@B.C", "h", 1).unwrap().is_none());
        assert_eq!(s.user_by_email("A@b.C").unwrap().unwrap().email, "a@b.c");
    }

    #[test]
    fn tokens_expire_rotate_and_revoke() {
        let s = Store::open(&DatabaseUrl::SqliteMemory).unwrap();
        let uid = s.create_user("a@b.c", "h", 1).unwrap().unwrap();
        s.create_session(uid, "s1", &pair("1", 100), 1).unwrap();
        assert_eq!(s.user_for_access_token("a-1", 99).unwrap(), Some(uid));
        assert_eq!(s.user_for_access_token("a-1", 100).unwrap(), None);
        // A refresh token isn't an access token.
        assert_eq!(s.user_for_access_token("r-1", 1).unwrap(), None);

        assert_eq!(
            s.rotate_refresh("r-1", &pair("2", 200), 50).unwrap(),
            Some(uid)
        );
        assert_eq!(
            s.user_for_access_token("a-1", 50).unwrap(),
            None,
            "old access revoked"
        );
        assert_eq!(
            s.rotate_refresh("r-1", &pair("3", 200), 50).unwrap(),
            None,
            "no reuse"
        );
        assert_eq!(s.user_for_access_token("a-2", 50).unwrap(), Some(uid));

        assert!(s.delete_session_by_refresh("r-2").unwrap());
        assert_eq!(s.user_for_access_token("a-2", 50).unwrap(), None);
        assert_eq!(s.token_count().unwrap(), 0);
    }

    #[test]
    fn deleting_a_user_cascades() {
        let s = Store::open(&DatabaseUrl::SqliteMemory).unwrap();
        let uid = s.create_user("a@b.c", "h", 1).unwrap().unwrap();
        s.create_session(uid, "s1", &pair("1", 100), 1).unwrap();
        s.delete_user(uid).unwrap();
        assert_eq!(s.token_count().unwrap(), 0);
        assert!(s.user_by_id(uid).unwrap().is_none());
    }

    #[test]
    fn purge_drops_expired_tokens_and_empty_sessions() {
        let s = Store::open(&DatabaseUrl::SqliteMemory).unwrap();
        let uid = s.create_user("a@b.c", "h", 1).unwrap().unwrap();
        s.create_session(uid, "s1", &pair("1", 100), 1).unwrap();
        s.purge_expired(500).unwrap();
        assert_eq!(s.token_count().unwrap(), 1, "refresh lives to 1000");
        s.purge_expired(1000).unwrap();
        assert_eq!(s.token_count().unwrap(), 0);
        assert!(!s.delete_session_by_refresh("r-1").unwrap());
    }
}
