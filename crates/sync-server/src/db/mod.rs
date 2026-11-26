//! Account database: users, login sessions and token hashes (SYNC_PROTOCOL §1, §3).
//!
//! [`AccountStore`] is the interface; [`Store`] picks a backend from `DATABASE_URL`:
//! SQLite through `rusqlite` ([`sqlite`]) or Postgres through `sqlx` ([`postgres`]). Both pass the
//! same conformance suite (`tests` below).

pub mod postgres;
pub mod sqlite;

use std::future::Future;

use crate::config::DatabaseUrl;

pub use postgres::PgBackend;
pub use sqlite::{SqliteBackend, SqliteStore};

/// Database failure. The message never contains passwords or tokens.
#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("database error: {0}")]
    Postgres(#[from] sqlx::Error),
    #[error("database lock poisoned")]
    Poisoned,
    #[error("database task failed")]
    Task,
    #[error("database schema is newer than this server (version {0})")]
    TooNew(usize),
    #[error("could not create database directory: {0}")]
    Io(#[from] std::io::Error),
}

/// A stored user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserRow {
    pub id: i64,
    pub email: String,
    pub password_hash: String,
    pub created_at: i64,
}

/// A freshly issued token pair, as hashes with expiry times.
#[derive(Debug, Clone)]
pub struct TokenHashes {
    pub access_hash: String,
    pub access_expires_at: i64,
    pub refresh_hash: String,
    pub refresh_expires_at: i64,
}

/// Account persistence. Emails arrive normalised (lowercase); uniqueness is still enforced
/// case-insensitively by each backend.
pub trait AccountStore: Send + Sync {
    /// Number of applied migrations.
    fn schema_version(&self) -> impl Future<Output = Result<usize, DbError>> + Send;

    /// Creates a user. `Ok(None)` if the email is taken.
    fn create_user(
        &self,
        email: &str,
        password_hash: &str,
        now: i64,
    ) -> impl Future<Output = Result<Option<i64>, DbError>> + Send;

    fn user_by_email(
        &self,
        email: &str,
    ) -> impl Future<Output = Result<Option<UserRow>, DbError>> + Send;

    fn user_by_id(&self, id: i64) -> impl Future<Output = Result<Option<UserRow>, DbError>> + Send;

    /// Starts a login session with its first token pair.
    fn create_session(
        &self,
        user_id: i64,
        session_id: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> impl Future<Output = Result<(), DbError>> + Send;

    /// The user owning an unexpired access token.
    fn user_for_access_token(
        &self,
        hash: &str,
        now: i64,
    ) -> impl Future<Output = Result<Option<i64>, DbError>> + Send;

    /// Rotation: if `old_refresh_hash` is a live refresh token, revokes every token of its
    /// session and stores `tokens` in its place, atomically. `None` if the token is unknown,
    /// expired or already used.
    fn rotate_refresh(
        &self,
        old_refresh_hash: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> impl Future<Output = Result<Option<i64>, DbError>> + Send;

    /// Logout: deletes the session holding this refresh token and all its tokens.
    fn delete_session_by_refresh(
        &self,
        refresh_hash: &str,
    ) -> impl Future<Output = Result<bool, DbError>> + Send;

    /// Deletes a user with every session and token.
    fn delete_user(&self, user_id: i64) -> impl Future<Output = Result<(), DbError>> + Send;

    /// Removes expired tokens and sessions left without tokens.
    fn purge_expired(&self, now: i64) -> impl Future<Output = Result<(), DbError>> + Send;

    fn token_count(&self) -> impl Future<Output = Result<i64, DbError>> + Send;

    fn user_count(&self) -> impl Future<Output = Result<i64, DbError>> + Send;
}

/// The configured backend.
#[derive(Debug, Clone)]
pub enum Store {
    Sqlite(SqliteBackend),
    Postgres(PgBackend),
}

impl Store {
    /// Connects to (creating if needed) and migrates the configured database.
    pub async fn open(url: &DatabaseUrl) -> Result<Self, DbError> {
        Ok(match url {
            DatabaseUrl::SqliteMemory => Self::Sqlite(SqliteBackend::open(None)?),
            DatabaseUrl::SqliteFile(path) => Self::Sqlite(SqliteBackend::open(Some(path))?),
            DatabaseUrl::Postgres(url) => Self::Postgres(PgBackend::connect(url).await?),
        })
    }
}

macro_rules! dispatch {
    ($self:ident, $s:ident => $call:expr) => {
        match $self {
            Store::Sqlite($s) => $call.await,
            Store::Postgres($s) => $call.await,
        }
    };
}

impl AccountStore for Store {
    async fn schema_version(&self) -> Result<usize, DbError> {
        dispatch!(self, s => s.schema_version())
    }
    async fn create_user(
        &self,
        email: &str,
        password_hash: &str,
        now: i64,
    ) -> Result<Option<i64>, DbError> {
        dispatch!(self, s => s.create_user(email, password_hash, now))
    }
    async fn user_by_email(&self, email: &str) -> Result<Option<UserRow>, DbError> {
        dispatch!(self, s => s.user_by_email(email))
    }
    async fn user_by_id(&self, id: i64) -> Result<Option<UserRow>, DbError> {
        dispatch!(self, s => s.user_by_id(id))
    }
    async fn create_session(
        &self,
        user_id: i64,
        session_id: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> Result<(), DbError> {
        dispatch!(self, s => s.create_session(user_id, session_id, tokens, now))
    }
    async fn user_for_access_token(&self, hash: &str, now: i64) -> Result<Option<i64>, DbError> {
        dispatch!(self, s => s.user_for_access_token(hash, now))
    }
    async fn rotate_refresh(
        &self,
        old_refresh_hash: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> Result<Option<i64>, DbError> {
        dispatch!(self, s => s.rotate_refresh(old_refresh_hash, tokens, now))
    }
    async fn delete_session_by_refresh(&self, refresh_hash: &str) -> Result<bool, DbError> {
        dispatch!(self, s => s.delete_session_by_refresh(refresh_hash))
    }
    async fn delete_user(&self, user_id: i64) -> Result<(), DbError> {
        dispatch!(self, s => s.delete_user(user_id))
    }
    async fn purge_expired(&self, now: i64) -> Result<(), DbError> {
        dispatch!(self, s => s.purge_expired(now))
    }
    async fn token_count(&self) -> Result<i64, DbError> {
        dispatch!(self, s => s.token_count())
    }
    async fn user_count(&self) -> Result<i64, DbError> {
        dispatch!(self, s => s.user_count())
    }
}

/// Conformance suite: every test runs against SQLite (always) and Postgres (when
/// `DATABASE_URL` is a `postgres://` URL; otherwise the Postgres variant returns early with a
/// note on stderr).
#[cfg(test)]
mod tests {
    use super::*;

    fn pair(tag: &str, exp: i64) -> TokenHashes {
        TokenHashes {
            access_hash: format!("a-{tag}"),
            access_expires_at: exp,
            refresh_hash: format!("r-{tag}"),
            refresh_expires_at: exp * 10,
        }
    }

    async fn migrated<S: AccountStore>(s: S) {
        assert_eq!(s.schema_version().await.unwrap(), 1);
        assert_eq!(s.user_count().await.unwrap(), 0);
    }

    async fn emails_are_unique_case_insensitively<S: AccountStore>(s: S) {
        assert!(s.create_user("a@b.c", "h", 1).await.unwrap().is_some());
        assert!(s.create_user("A@B.C", "h", 1).await.unwrap().is_none());
        let u = s.user_by_email("A@b.C").await.unwrap().unwrap();
        assert_eq!(
            (u.email.as_str(), u.password_hash.as_str(), u.created_at),
            ("a@b.c", "h", 1)
        );
        assert_eq!(s.user_by_id(u.id).await.unwrap(), Some(u));
        assert_eq!(s.user_by_email("x@b.c").await.unwrap(), None);
        assert_eq!(s.user_count().await.unwrap(), 1);
    }

    async fn tokens_expire_rotate_and_revoke<S: AccountStore>(s: S) {
        let uid = s.create_user("a@b.c", "h", 1).await.unwrap().unwrap();
        s.create_session(uid, "s1", &pair("1", 100), 1)
            .await
            .unwrap();
        assert_eq!(s.user_for_access_token("a-1", 99).await.unwrap(), Some(uid));
        assert_eq!(s.user_for_access_token("a-1", 100).await.unwrap(), None);
        assert_eq!(
            s.user_for_access_token("r-1", 1).await.unwrap(),
            None,
            "refresh ≠ access"
        );

        assert_eq!(
            s.rotate_refresh("r-1", &pair("2", 200), 50).await.unwrap(),
            Some(uid)
        );
        assert_eq!(
            s.user_for_access_token("a-1", 50).await.unwrap(),
            None,
            "old access revoked"
        );
        assert_eq!(
            s.rotate_refresh("r-1", &pair("3", 200), 50).await.unwrap(),
            None,
            "no reuse"
        );
        assert_eq!(s.user_for_access_token("a-2", 50).await.unwrap(), Some(uid));
        // An expired refresh token can't rotate.
        assert_eq!(
            s.rotate_refresh("r-2", &pair("4", 9), 2000).await.unwrap(),
            None
        );

        assert!(s.delete_session_by_refresh("r-2").await.unwrap());
        assert!(!s.delete_session_by_refresh("r-2").await.unwrap());
        assert_eq!(s.user_for_access_token("a-2", 50).await.unwrap(), None);
        assert_eq!(s.token_count().await.unwrap(), 0);
    }

    async fn sessions_are_independent<S: AccountStore>(s: S) {
        let uid = s.create_user("a@b.c", "h", 1).await.unwrap().unwrap();
        s.create_session(uid, "s1", &pair("1", 100), 1)
            .await
            .unwrap();
        s.create_session(uid, "s2", &pair("2", 100), 1)
            .await
            .unwrap();
        assert!(s.delete_session_by_refresh("r-1").await.unwrap());
        assert_eq!(s.user_for_access_token("a-2", 50).await.unwrap(), Some(uid));
        assert_eq!(s.token_count().await.unwrap(), 2);
    }

    async fn deleting_a_user_cascades<S: AccountStore>(s: S) {
        let uid = s.create_user("a@b.c", "h", 1).await.unwrap().unwrap();
        let other = s.create_user("b@b.c", "h", 1).await.unwrap().unwrap();
        s.create_session(uid, "s1", &pair("1", 100), 1)
            .await
            .unwrap();
        s.create_session(other, "s2", &pair("2", 100), 1)
            .await
            .unwrap();
        s.delete_user(uid).await.unwrap();
        assert_eq!(s.token_count().await.unwrap(), 2);
        assert!(s.user_by_id(uid).await.unwrap().is_none());
        assert_eq!(
            s.user_for_access_token("a-2", 50).await.unwrap(),
            Some(other)
        );
        // The email is free again.
        assert!(s.create_user("a@b.c", "h", 2).await.unwrap().is_some());
    }

    async fn purge_drops_expired_tokens_and_empty_sessions<S: AccountStore>(s: S) {
        let uid = s.create_user("a@b.c", "h", 1).await.unwrap().unwrap();
        s.create_session(uid, "s1", &pair("1", 100), 1)
            .await
            .unwrap();
        s.purge_expired(500).await.unwrap();
        assert_eq!(s.token_count().await.unwrap(), 1, "refresh lives to 1000");
        s.purge_expired(1000).await.unwrap();
        assert_eq!(s.token_count().await.unwrap(), 0);
        assert!(!s.delete_session_by_refresh("r-1").await.unwrap());
    }

    async fn concurrent_rotation_succeeds_once<S: AccountStore + Clone + 'static>(s: S) {
        let uid = s.create_user("a@b.c", "h", 1).await.unwrap().unwrap();
        s.create_session(uid, "s1", &pair("1", 100), 1)
            .await
            .unwrap();
        let mut handles = Vec::new();
        for i in 0..8 {
            let s = s.clone();
            handles.push(tokio::spawn(async move {
                s.rotate_refresh("r-1", &pair(&format!("n{i}"), 200), 5)
                    .await
                    .unwrap()
            }));
        }
        let mut wins = 0;
        for h in handles {
            wins += usize::from(h.await.unwrap().is_some());
        }
        assert_eq!(wins, 1);
        assert_eq!(s.token_count().await.unwrap(), 2);
    }

    fn sqlite() -> Store {
        Store::Sqlite(SqliteBackend::open(None).unwrap())
    }

    async fn postgres() -> Option<Store> {
        let url = std::env::var("DATABASE_URL")
            .ok()
            .filter(|u| u.starts_with("postgres"))?;
        Some(Store::Postgres(
            PgBackend::connect_isolated_for_tests(&url).await.unwrap(),
        ))
    }

    macro_rules! conformance {
        ($($name:ident),* $(,)?) => {
            mod sqlite_backend {
                $(
                    #[tokio::test(flavor = "multi_thread")]
                    async fn $name() {
                        super::$name(super::sqlite()).await;
                    }
                )*
            }
            mod postgres_backend {
                $(
                    #[tokio::test(flavor = "multi_thread")]
                    async fn $name() {
                        let Some(store) = super::postgres().await else {
                            eprintln!("skipped: DATABASE_URL is not a postgres:// URL");
                            return;
                        };
                        super::$name(store).await;
                    }
                )*
            }
        };
    }

    conformance!(
        migrated,
        emails_are_unique_case_insensitively,
        tokens_expire_rotate_and_revoke,
        sessions_are_independent,
        deleting_a_user_cascades,
        purge_drops_expired_tokens_and_empty_sessions,
        concurrent_rotation_succeeds_once,
    );
}
