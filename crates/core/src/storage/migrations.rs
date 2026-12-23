//! Schema migration runner (ADR-0002 (b)).
//!
//! Migrations are ordered SQL files in `storage/migrations/NNNN_name.sql`, embedded at compile
//! time and listed in [`MIGRATIONS`]. The applied version lives in `app_meta` under
//! [`VERSION_KEY`]; each applied migration also leaves a history row `migration:NNNN_name` →
//! applied-at milliseconds. The runner never opens its own transaction: the caller wraps it
//! (see `SqliteStorage::upgrade_or_create`), so a failing migration leaves nothing behind.
//!
//! Adding a migration: add `NNNN_name.sql`, append it to [`MIGRATIONS`], bump
//! `APP_SCHEMA_VERSION` (contract constant, needs a CCR) — the tests check all three agree.

use rusqlite::OptionalExtension;

use super::sqlite::{open_error, with_reason};
use super::{APP_SCHEMA_VERSION, SqliteStorage};
use crate::error::{AppError, Result};
use crate::time::TimestampMillis;

/// One schema step.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Migration {
    /// Version after applying (1-based, contiguous).
    pub(crate) version: u32,
    /// File stem, e.g. `0001_initial`.
    pub(crate) name: &'static str,
    /// The SQL batch.
    pub(crate) sql: &'static str,
}

/// All migrations, in order. The last one's version equals `APP_SCHEMA_VERSION`.
pub(crate) const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "0001_initial",
        sql: include_str!("migrations/0001_initial.sql"),
    },
    Migration {
        version: 2,
        name: "0002_notes_sfld_index",
        sql: include_str!("migrations/0002_notes_sfld_index.sql"),
    },
];

/// `app_meta` key holding the applied migration version.
pub(crate) const VERSION_KEY: &str = "schemaVersion";

const CREATE_APP_META: &str = "CREATE TABLE IF NOT EXISTS app_meta (
  key text NOT NULL PRIMARY KEY,
  value text NOT NULL
) WITHOUT ROWID";

impl SqliteStorage {
    /// The applied migration version (0 for an empty database).
    pub(crate) fn app_schema_version(&self) -> Result<u32> {
        let has_meta: bool = self
            .db()
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_meta')",
                [],
                |row| row.get(0),
            )
            .map_err(open_error)?;
        if !has_meta {
            return Ok(0);
        }
        match self.get_meta(VERSION_KEY)? {
            None => Ok(0),
            Some(text) => text
                .parse()
                .map_err(|_| AppError::db("app_meta schema version is not a number")),
        }
    }

    /// [`SqliteStorage::app_schema_version`], refusing a file we must not write to: one of a
    /// newer app or of another program. Only reads.
    pub(super) fn supported_version(&self, latest: u32) -> Result<u32> {
        let current = self.app_schema_version()?;
        if current > latest {
            let err = AppError::db(format!(
                "collection schema {current} is newer than this version of the app supports ({latest})"
            ))
            .with_details(serde_json::json!({ "schema": current, "supported": latest }));
            return Err(with_reason(err, "newer"));
        }
        if current == 0 && self.has_foreign_tables()? {
            return Err(AppError::db(
                "not an app collection: the database has tables but no app_meta version",
            ));
        }
        Ok(current)
    }

    /// Applies every migration newer than the stored version, in order. Idempotent.
    /// Must be called inside a transaction. Returns the number of migrations applied.
    pub(crate) fn run_migrations(
        &self,
        migrations: &[Migration],
        now: TimestampMillis,
    ) -> Result<u32> {
        let latest = migrations.last().map_or(0, |m| m.version);
        let current = self.supported_version(latest)?;
        self.db()
            .execute_batch(CREATE_APP_META)
            .map_err(open_error)?;
        let mut applied = 0;
        for migration in migrations.iter().filter(|m| m.version > current) {
            self.db().execute_batch(migration.sql).map_err(open_error)?;
            self.set_meta(VERSION_KEY, &migration.version.to_string())?;
            self.set_meta(&format!("migration:{}", migration.name), &now.0.to_string())?;
            applied += 1;
        }
        Ok(applied)
    }

    /// True if the database holds tables other than `app_meta` (e.g. an Anki file).
    pub(super) fn has_foreign_tables(&self) -> Result<bool> {
        self.db()
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table'
                   AND name NOT IN ('app_meta') AND name NOT LIKE 'sqlite_%')",
                [],
                |row| row.get(0),
            )
            .map_err(open_error)
    }

    /// Writes an `app_meta` entry. Schema bookkeeping, deliberately outside undo.
    fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.db()
            .execute(
                "INSERT INTO app_meta (key, value) VALUES (?1, ?2)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                [key, value],
            )
            .map_err(open_error)?;
        Ok(())
    }

    /// Reads an `app_meta` entry.
    pub(crate) fn get_meta(&self, key: &str) -> Result<Option<String>> {
        self.db()
            .query_row("SELECT value FROM app_meta WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .optional()
            .map_err(open_error)
    }
}

/// Compile-time guard: the contract constant must match the last migration.
const _: () = assert!(MIGRATIONS[MIGRATIONS.len() - 1].version == APP_SCHEMA_VERSION);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registered_migrations_are_contiguous_and_match_the_files_on_disk() {
        for (index, migration) in MIGRATIONS.iter().enumerate() {
            assert_eq!(migration.version as usize, index + 1);
            assert!(
                migration
                    .name
                    .starts_with(&format!("{:04}_", migration.version)),
                "{} must start with its zero-padded version",
                migration.name
            );
        }
        assert_eq!(MIGRATIONS.last().unwrap().version, APP_SCHEMA_VERSION);

        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/storage/migrations");
        let mut on_disk: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| path.extension().is_some_and(|ext| ext == "sql"))
            .map(|path| path.file_stem().unwrap().to_string_lossy().into_owned())
            .collect();
        on_disk.sort();
        let registered: Vec<&str> = MIGRATIONS.iter().map(|m| m.name).collect();
        assert_eq!(
            on_disk, registered,
            "every .sql file must be registered, in order"
        );
    }

    #[test]
    fn empty_database_reports_version_zero() {
        let db = SqliteStorage::open_in_memory().unwrap();
        assert_eq!(db.app_schema_version().unwrap(), 0);
    }
}
