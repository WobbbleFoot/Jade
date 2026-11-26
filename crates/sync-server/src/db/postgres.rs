//! Postgres account store through `sqlx` (postgres + tokio runtime features only, so no second
//! `libsqlite3-sys` enters the workspace).

use std::str::FromStr;

use sqlx::postgres::{PgConnectOptions, PgPool, PgPoolOptions};
use sqlx::{Connection, PgConnection, Row};

use super::{AccountStore, DbError, TokenHashes, UserRow};

/// Migrations in order; the `athena_schema` table records how many have run.
const MIGRATIONS: &[&str] = &[include_str!("../../migrations/postgres/0001_accounts.sql")];

/// Arbitrary constant for `pg_advisory_xact_lock`, so two servers starting at once don't both
/// migrate.
const MIGRATION_LOCK_KEY: i64 = 0x4154_4845_4e41; // "ATHENA"

const POOL_SIZE: u32 = 10;

/// The Postgres account store.
#[derive(Debug, Clone)]
pub struct PgBackend {
    pool: PgPool,
}

impl PgBackend {
    /// Connects and migrates. The URL is never logged (it may hold a password).
    pub async fn connect(url: &str) -> Result<Self, DbError> {
        Self::connect_with(PgConnectOptions::from_str(url)?).await
    }

    async fn connect_with(options: PgConnectOptions) -> Result<Self, DbError> {
        let pool = PgPoolOptions::new()
            .max_connections(POOL_SIZE)
            .connect_with(options)
            .await?;
        migrate(&pool).await?;
        Ok(Self { pool })
    }

    /// Tests only: a store in a fresh, uniquely named schema of the database at `url`, so tests
    /// can run in parallel against one server. Schemas are named `athena_test_<random>`.
    #[doc(hidden)]
    pub async fn connect_isolated_for_tests(url: &str) -> Result<Self, DbError> {
        let schema = format!(
            "athena_test_{}",
            crate::password::new_token().get(..16).unwrap_or("x")
        );
        let base = PgConnectOptions::from_str(url)?;
        let mut admin = PgConnection::connect_with(&base).await?;
        sqlx::raw_sql(&format!("CREATE SCHEMA {schema}"))
            .execute(&mut admin)
            .await?;
        admin.close().await?;
        Self::connect_with(base.options([("search_path", schema.as_str())])).await
    }
}

async fn migrate(pool: &PgPool) -> Result<(), DbError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(MIGRATION_LOCK_KEY)
        .execute(&mut *tx)
        .await?;
    sqlx::raw_sql("CREATE TABLE IF NOT EXISTS athena_schema (version INTEGER NOT NULL)")
        .execute(&mut *tx)
        .await?;
    let current: Option<i32> = sqlx::query_scalar("SELECT max(version) FROM athena_schema")
        .fetch_one(&mut *tx)
        .await?;
    let current = usize::try_from(current.unwrap_or(0)).unwrap_or(0);
    if current > MIGRATIONS.len() {
        return Err(DbError::TooNew(current));
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(current) {
        sqlx::raw_sql(sql).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO athena_schema (version) VALUES ($1)")
            .bind(i32::try_from(index + 1).unwrap_or(i32::MAX))
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

fn row_to_user(row: &sqlx::postgres::PgRow) -> Result<UserRow, sqlx::Error> {
    Ok(UserRow {
        id: row.try_get(0)?,
        email: row.try_get(1)?,
        password_hash: row.try_get(2)?,
        created_at: row.try_get(3)?,
    })
}

async fn insert_pair(
    conn: &mut PgConnection,
    session_id: &str,
    t: &TokenHashes,
) -> Result<(), DbError> {
    sqlx::query(
        "INSERT INTO tokens (hash, session_id, kind, expires_at)
         VALUES ($1, $2, 'access', $3), ($4, $2, 'refresh', $5)",
    )
    .bind(&t.access_hash)
    .bind(session_id)
    .bind(t.access_expires_at)
    .bind(&t.refresh_hash)
    .bind(t.refresh_expires_at)
    .execute(conn)
    .await?;
    Ok(())
}

impl AccountStore for PgBackend {
    async fn schema_version(&self) -> Result<usize, DbError> {
        let v: Option<i32> = sqlx::query_scalar("SELECT max(version) FROM athena_schema")
            .fetch_one(&self.pool)
            .await?;
        Ok(usize::try_from(v.unwrap_or(0)).unwrap_or(0))
    }

    async fn create_user(
        &self,
        email: &str,
        password_hash: &str,
        now: i64,
    ) -> Result<Option<i64>, DbError> {
        Ok(sqlx::query_scalar(
            "INSERT INTO users (email, password_hash, created_at) VALUES (lower($1), $2, $3)
             ON CONFLICT DO NOTHING RETURNING id",
        )
        .bind(email)
        .bind(password_hash)
        .bind(now)
        .fetch_optional(&self.pool)
        .await?)
    }

    async fn user_by_email(&self, email: &str) -> Result<Option<UserRow>, DbError> {
        let row = sqlx::query(
            "SELECT id, email, password_hash, created_at FROM users WHERE lower(email) = lower($1)",
        )
        .bind(email)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.as_ref().map(row_to_user).transpose()?)
    }

    async fn user_by_id(&self, id: i64) -> Result<Option<UserRow>, DbError> {
        let row =
            sqlx::query("SELECT id, email, password_hash, created_at FROM users WHERE id = $1")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(row.as_ref().map(row_to_user).transpose()?)
    }

    async fn create_session(
        &self,
        user_id: i64,
        session_id: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> Result<(), DbError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("INSERT INTO sessions (id, user_id, created_at) VALUES ($1, $2, $3)")
            .bind(session_id)
            .bind(user_id)
            .bind(now)
            .execute(&mut *tx)
            .await?;
        insert_pair(&mut tx, session_id, tokens).await?;
        tx.commit().await?;
        Ok(())
    }

    async fn user_for_access_token(&self, hash: &str, now: i64) -> Result<Option<i64>, DbError> {
        Ok(sqlx::query_scalar(
            "SELECT s.user_id FROM tokens t JOIN sessions s ON s.id = t.session_id
             WHERE t.hash = $1 AND t.kind = 'access' AND t.expires_at > $2",
        )
        .bind(hash)
        .bind(now)
        .fetch_optional(&self.pool)
        .await?)
    }

    async fn rotate_refresh(
        &self,
        old_refresh_hash: &str,
        tokens: &TokenHashes,
        now: i64,
    ) -> Result<Option<i64>, DbError> {
        let mut tx = self.pool.begin().await?;
        // Deleting the old refresh token first, under its row lock, makes concurrent rotations
        // of the same token serialise: only one sees the row.
        let found = sqlx::query(
            "DELETE FROM tokens t USING sessions s
             WHERE t.hash = $1 AND t.kind = 'refresh' AND t.expires_at > $2 AND s.id = t.session_id
             RETURNING s.id, s.user_id",
        )
        .bind(old_refresh_hash)
        .bind(now)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = found else {
            return Ok(None);
        };
        let session_id: String = row.try_get(0)?;
        let user_id: i64 = row.try_get(1)?;
        sqlx::query("DELETE FROM tokens WHERE session_id = $1")
            .bind(&session_id)
            .execute(&mut *tx)
            .await?;
        insert_pair(&mut tx, &session_id, tokens).await?;
        tx.commit().await?;
        Ok(Some(user_id))
    }

    async fn delete_session_by_refresh(&self, refresh_hash: &str) -> Result<bool, DbError> {
        let done = sqlx::query(
            "DELETE FROM sessions WHERE id IN
               (SELECT session_id FROM tokens WHERE hash = $1 AND kind = 'refresh')",
        )
        .bind(refresh_hash)
        .execute(&self.pool)
        .await?;
        Ok(done.rows_affected() > 0)
    }

    async fn delete_user(&self, user_id: i64) -> Result<(), DbError> {
        sqlx::query("DELETE FROM users WHERE id = $1")
            .bind(user_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    async fn purge_expired(&self, now: i64) -> Result<(), DbError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM tokens WHERE expires_at <= $1")
            .bind(now)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM sessions WHERE id NOT IN (SELECT session_id FROM tokens)")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    async fn token_count(&self) -> Result<i64, DbError> {
        Ok(sqlx::query_scalar("SELECT count(*) FROM tokens")
            .fetch_one(&self.pool)
            .await?)
    }

    async fn user_count(&self) -> Result<i64, DbError> {
        Ok(sqlx::query_scalar("SELECT count(*) FROM users")
            .fetch_one(&self.pool)
            .await?)
    }
}
