//! SQLite account store through `rusqlite` (the same SQLite the collection code links).
//!
//! The inherent methods are blocking; the [`AccountStore`] impl runs them on `spawn_blocking`.

use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, OptionalExtension, params};

use std::path::Path;
use std::sync::Arc;

use super::{AccountStore, DbError, TokenHashes, UserRow};

/// Migrations in order; `PRAGMA user_version` records how many have run.
const MIGRATIONS: &[&str] = &[include_str!("../../migrations/sqlite/0001_accounts.sql")];

/// The SQLite account store (blocking).
#[derive(Debug)]
pub struct SqliteStore {
    conn: Mutex<Connection>,
}

impl SqliteStore {
    /// Opens (creating if needed) and migrates the database.
    /// `None` = in memory.
    pub fn open(path: Option<&Path>) -> Result<Self, DbError> {
        let conn = match path {
            None => Connection::open_in_memory()?,
            Some(path) => {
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

/// [`SqliteStore`] behind the async [`AccountStore`] interface.
#[derive(Debug, Clone)]
pub struct SqliteBackend(Arc<SqliteStore>);

impl SqliteBackend {
    pub fn open(path: Option<&Path>) -> Result<Self, DbError> {
        Ok(Self(Arc::new(SqliteStore::open(path)?)))
    }

    async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&SqliteStore) -> Result<T, DbError> + Send + 'static,
    ) -> Result<T, DbError> {
        let store = self.0.clone();
        tokio::task::spawn_blocking(move || f(&store))
            .await
            .map_err(|_| DbError::Task)?
    }
}

impl AccountStore for SqliteBackend {
    async fn schema_version(&self) -> Result<usize, DbError> {
        self.run(SqliteStore::schema_version).await
    }

    async fn create_user(
        &self,
        email: &str,
        password_hash: &str,
        now: i64,
    ) -> Result<Option<i64>, DbError> {
        let (email, hash) = (email.to_owned(), password_hash.to_owned());
        self.run(move |s| s.create_user(&email, &hash, now)).await
    }

    async fn user_by_email(&self, email: &str) -> Result<Option<UserRow>, DbError> {
        let email = email.to_owned();
        self.run(move |s| s.user_by_email(&email)).await
    }

    async fn user_by_id(&self, id: i64) -> Result<Option<UserRow>, DbError> {
        self.run(move |s| s.user_by_id(id)).await
    }

    async fn create_session(
        &self,
        user_id: i64,
        session_id: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> Result<(), DbError> {
        let (session_id, tokens) = (session_id.to_owned(), tokens.clone());
        self.run(move |s| s.create_session(user_id, &session_id, &tokens, now))
            .await
    }

    async fn user_for_access_token(&self, hash: &str, now: i64) -> Result<Option<i64>, DbError> {
        let hash = hash.to_owned();
        self.run(move |s| s.user_for_access_token(&hash, now)).await
    }

    async fn rotate_refresh(
        &self,
        old_refresh_hash: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> Result<Option<i64>, DbError> {
        let (old, tokens) = (old_refresh_hash.to_owned(), tokens.clone());
        self.run(move |s| s.rotate_refresh(&old, &tokens, now))
            .await
    }

    async fn delete_session_by_refresh(&self, refresh_hash: &str) -> Result<bool, DbError> {
        let hash = refresh_hash.to_owned();
        self.run(move |s| s.delete_session_by_refresh(&hash)).await
    }

    async fn delete_user(&self, user_id: i64) -> Result<(), DbError> {
        self.run(move |s| s.delete_user(user_id)).await
    }

    async fn purge_expired(&self, now: i64) -> Result<(), DbError> {
        self.run(move |s| s.purge_expired(now)).await
    }

    async fn token_count(&self) -> Result<i64, DbError> {
        self.run(SqliteStore::token_count).await
    }

    async fn user_count(&self) -> Result<i64, DbError> {
        self.run(SqliteStore::user_count).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_are_idempotent_on_a_file() {
        // Scratch files live under target/, not the system temp dir.
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/test-scratch")
            .join(format!("sync-server-db-{}", std::process::id()));
        let path = dir.join("nested/accounts.db");
        {
            let store = SqliteStore::open(Some(&path)).unwrap();
            assert_eq!(store.schema_version().unwrap(), MIGRATIONS.len());
            store.create_user("a@b.c", "h", 1).unwrap().unwrap();
        }
        let store = SqliteStore::open(Some(&path)).unwrap();
        assert_eq!(store.user_count().unwrap(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
