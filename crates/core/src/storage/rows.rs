//! Generic row-image write helpers: the single choke point for every data write.
//!
//! A row is the full list of column values of one table row, in schema order ([`Row`]). Every
//! table's primary key is its leading column(s) ([`Table::key_len`]), so a row also carries its
//! key. Writes return the row's *before image*, which is exactly what undo needs:
//!
//! | helper | before | after |
//! |---|---|---|
//! | `put_row` (insert) | `None` | the row |
//! | `put_row` (update) | old row | the row |
//! | `delete_row` | old row | `None` |
//!
//! Inside an op (`Collection::transact`, P01.10) `put_row` / `delete_row` record every real
//! change as a [`RowChange`] `(table, before, after)`; undo/redo replays those images through the
//! same helpers ([`SqliteStorage::restore_row`]). Typed table files
//! (`storage/card.rs`, …) convert their structs to/from [`Row`] and never write SQL directly.
//! Schema bookkeeping (`app_meta`) is the only exception.

use rusqlite::OptionalExtension;
use rusqlite::types::Value;

use super::SqliteStorage;
use crate::error::{AppError, Result};

/// All column values of one row, in the table's column order.
pub(crate) type Row = Vec<Value>;

/// The data tables of the schema (ANALYSIS §3.1). `app_meta` is deliberately absent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Table {
    Col,
    Notes,
    Cards,
    Revlog,
    Graves,
    DeckConfig,
    Config,
    Tags,
    Fields,
    Templates,
    Notetypes,
    Decks,
}

impl Table {
    /// Every table, for schema checks.
    #[allow(dead_code)] // Used by tests now; Check Database (P12.07a) will iterate it.
    pub(crate) const ALL: [Table; 12] = [
        Table::Col,
        Table::Notes,
        Table::Cards,
        Table::Revlog,
        Table::Graves,
        Table::DeckConfig,
        Table::Config,
        Table::Tags,
        Table::Fields,
        Table::Templates,
        Table::Notetypes,
        Table::Decks,
    ];

    /// SQL table name.
    pub(crate) const fn name(self) -> &'static str {
        match self {
            Table::Col => "col",
            Table::Notes => "notes",
            Table::Cards => "cards",
            Table::Revlog => "revlog",
            Table::Graves => "graves",
            Table::DeckConfig => "deck_config",
            Table::Config => "config",
            Table::Tags => "tags",
            Table::Fields => "fields",
            Table::Templates => "templates",
            Table::Notetypes => "notetypes",
            Table::Decks => "decks",
        }
    }

    /// Column names in schema order (must match `migrations/*.sql`; checked by tests).
    pub(crate) const fn columns(self) -> &'static [&'static str] {
        match self {
            Table::Col => &[
                "id", "crt", "mod", "scm", "ver", "dty", "usn", "ls", "conf", "models", "decks",
                "dconf", "tags",
            ],
            Table::Notes => &[
                "id", "guid", "mid", "mod", "usn", "tags", "flds", "sfld", "csum", "flags", "data",
            ],
            Table::Cards => &[
                "id", "nid", "did", "ord", "mod", "usn", "type", "queue", "due", "ivl", "factor",
                "reps", "lapses", "left", "odue", "odid", "flags", "data",
            ],
            Table::Revlog => &[
                "id", "cid", "usn", "ease", "ivl", "lastIvl", "factor", "time", "type",
            ],
            Table::Graves => &["oid", "type", "usn"],
            Table::DeckConfig => &["id", "name", "mtime_secs", "usn", "config"],
            Table::Config => &["KEY", "usn", "mtime_secs", "val"],
            Table::Tags => &["tag", "usn", "collapsed", "config"],
            Table::Fields => &["ntid", "ord", "name", "config"],
            Table::Templates => &["ntid", "ord", "name", "mtime_secs", "usn", "config"],
            Table::Notetypes => &["id", "name", "mtime_secs", "usn", "config"],
            Table::Decks => &["id", "name", "mtime_secs", "usn", "common", "kind"],
        }
    }

    /// Number of leading columns forming the primary key.
    pub(crate) const fn key_len(self) -> usize {
        match self {
            Table::Graves | Table::Fields | Table::Templates => 2,
            _ => 1,
        }
    }

    fn key_columns(self) -> &'static [&'static str] {
        let columns = self.columns();
        columns.split_at(self.key_len()).0
    }

    fn where_key(self) -> String {
        self.key_columns()
            .iter()
            .enumerate()
            .map(|(i, column)| format!("\"{column}\" = ?{}", i + 1))
            .collect::<Vec<_>>()
            .join(" AND ")
    }

    fn select_sql(self) -> String {
        let columns = quoted(self.columns()).join(", ");
        format!(
            "SELECT {columns} FROM {} WHERE {}",
            self.name(),
            self.where_key()
        )
    }

    fn insert_sql(self) -> String {
        let columns = self.columns();
        let params = (1..=columns.len())
            .map(|i| format!("?{i}"))
            .collect::<Vec<_>>()
            .join(", ");
        format!(
            "INSERT INTO {} ({}) VALUES ({params})",
            self.name(),
            quoted(columns).join(", ")
        )
    }

    /// `UPDATE … SET <non-key> WHERE <key>`; parameters are the full row in column order.
    fn update_sql(self) -> String {
        let key_len = self.key_len();
        let sets = self
            .columns()
            .iter()
            .enumerate()
            .skip(key_len)
            .map(|(i, column)| format!("\"{column}\" = ?{}", i + 1))
            .collect::<Vec<_>>()
            .join(", ");
        format!(
            "UPDATE {} SET {sets} WHERE {}",
            self.name(),
            self.where_key()
        )
    }

    fn delete_sql(self) -> String {
        format!("DELETE FROM {} WHERE {}", self.name(), self.where_key())
    }
}

fn quoted(columns: &[&str]) -> Vec<String> {
    columns.iter().map(|c| format!("\"{c}\"")).collect()
}

impl SqliteStorage {
    /// The row with primary key `key` (leading columns), if present.
    pub(crate) fn get_row(&self, table: Table, key: &[Value]) -> Result<Option<Row>> {
        check_len(table, "key", key.len(), table.key_len())?;
        let width = table.columns().len();
        let mut stmt = self.db().prepare_cached(&table.select_sql())?;
        Ok(stmt
            .query_row(rusqlite::params_from_iter(key), |row| {
                (0..width).map(|i| row.get::<_, Value>(i)).collect()
            })
            .optional()?)
    }

    /// Inserts `row`, or updates the existing row with the same key. Returns the before image
    /// (`None` for an insert). Unique-index clashes fail with `Conflict` and change nothing.
    pub(crate) fn put_row(&self, table: Table, row: &Row) -> Result<Option<Row>> {
        check_len(table, "row", row.len(), table.columns().len())?;
        let before = self.get_row(table, &row[..table.key_len()])?;
        let sql = if before.is_some() {
            table.update_sql()
        } else {
            table.insert_sql()
        };
        self.db()
            .prepare_cached(&sql)?
            .execute(rusqlite::params_from_iter(row))?;
        self.record(table, before.as_ref(), Some(row));
        Ok(before)
    }

    /// Deletes the row with primary key `key`. Returns the before image (`None` if absent).
    pub(crate) fn delete_row(&self, table: Table, key: &[Value]) -> Result<Option<Row>> {
        let before = self.get_row(table, key)?;
        if before.is_some() {
            self.db()
                .prepare_cached(&table.delete_sql())?
                .execute(rusqlite::params_from_iter(key))?;
            self.record(table, before.as_ref(), None);
        }
        Ok(before)
    }

    /// Starts recording row changes (the start of an op, P01.10). Restarts if already recording.
    pub(crate) fn start_recording(&self) {
        *self.recorder.borrow_mut() = Some(Vec::new());
    }

    /// Stops recording and returns the changes recorded since `start_recording`.
    pub(crate) fn stop_recording(&self) -> Vec<RowChange> {
        self.recorder.borrow_mut().take().unwrap_or_default()
    }

    /// Number of changes recorded so far (0 when not recording).
    pub(crate) fn recorded_len(&self) -> usize {
        self.recorder.borrow().as_ref().map_or(0, Vec::len)
    }

    /// Runs `f` over the changes recorded from index `start` on (empty when not recording).
    pub(crate) fn with_recorded_since<R>(
        &self,
        start: usize,
        f: impl FnOnce(&[RowChange]) -> R,
    ) -> R {
        let recorder = self.recorder.borrow();
        let rows = recorder
            .as_deref()
            .and_then(|rows| rows.get(start..))
            .unwrap_or(&[]);
        f(rows)
    }

    /// Sets the row identified by `target`/`other` to `target` (`None` deletes it): one step of
    /// undo/redo. `other` supplies the key when `target` is `None`.
    pub(crate) fn restore_row(
        &self,
        table: Table,
        target: Option<&Row>,
        other: Option<&Row>,
    ) -> Result<()> {
        match (target, other) {
            (Some(row), _) => {
                self.put_row(table, row)?;
            }
            (None, Some(row)) => {
                let key = row
                    .get(..table.key_len())
                    .ok_or_else(|| AppError::internal("undo row image is too short"))?;
                self.delete_row(table, key)?;
            }
            (None, None) => {}
        }
        Ok(())
    }

    /// Appends one change to the running op's record. Writes that leave the row identical are
    /// not changes (so re-saving unchanged data reports nothing and undoes nothing).
    fn record(&self, table: Table, before: Option<&Row>, after: Option<&Row>) {
        if before == after {
            return;
        }
        if let Some(rows) = self.recorder.borrow_mut().as_mut() {
            rows.push(RowChange {
                table,
                before: before.cloned(),
                after: after.cloned(),
            });
        }
    }
}

/// One recorded row-level change: the row's image before and after a write (`None` = absent).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct RowChange {
    pub(crate) table: Table,
    pub(crate) before: Option<Row>,
    pub(crate) after: Option<Row>,
}

fn check_len(table: Table, what: &str, got: usize, expected: usize) -> Result<()> {
    if got == expected {
        Ok(())
    } else {
        Err(AppError::internal(format!(
            "{} {what} has {got} values, expected {expected}",
            table.name()
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collection::Collection;
    use crate::error::AppErrorKind;
    use crate::time::FixedClock;

    fn col() -> Collection {
        Collection::new_in_memory(FixedClock::at_secs(1_700_000_000)).unwrap()
    }

    fn deck_row(id: i64, name: &str) -> Row {
        vec![
            Value::Integer(id),
            Value::Text(name.into()),
            Value::Integer(0),
            Value::Integer(-1),
            Value::Text("{}".into()),
            Value::Text("{}".into()),
        ]
    }

    #[test]
    fn table_columns_match_the_created_schema_in_order() {
        let col = col();
        for table in Table::ALL {
            let mut stmt = col
                .storage
                .db()
                .prepare(&format!(
                    "SELECT name FROM pragma_table_info('{}')",
                    table.name()
                ))
                .unwrap();
            let actual: Vec<String> = stmt
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<std::result::Result<_, _>>()
                .unwrap();
            assert_eq!(actual, table.columns(), "{}", table.name());
        }
    }

    #[test]
    fn put_row_inserts_then_updates_and_returns_before_images() {
        let col = col();
        let storage = &col.storage;
        let first = deck_row(42, "Spanish");
        assert_eq!(storage.put_row(Table::Decks, &first).unwrap(), None);
        let mut second = first.clone();
        second[1] = Value::Text("Spanish\x1fVerbs".into());
        assert_eq!(
            storage.put_row(Table::Decks, &second).unwrap(),
            Some(first.clone())
        );
        assert_eq!(
            storage
                .get_row(Table::Decks, &[Value::Integer(42)])
                .unwrap(),
            Some(second.clone())
        );
        assert_eq!(
            storage
                .delete_row(Table::Decks, &[Value::Integer(42)])
                .unwrap(),
            Some(second)
        );
        assert_eq!(
            storage
                .delete_row(Table::Decks, &[Value::Integer(42)])
                .unwrap(),
            None
        );
    }

    #[test]
    fn composite_keys_and_text_keys_work() {
        let col = col();
        let storage = &col.storage;
        let grave = vec![Value::Integer(7), Value::Integer(1), Value::Integer(-1)];
        storage.put_row(Table::Graves, &grave).unwrap();
        let other_kind = vec![Value::Integer(7), Value::Integer(0), Value::Integer(-1)];
        assert_eq!(storage.put_row(Table::Graves, &other_kind).unwrap(), None);
        let tag = vec![
            Value::Text("Ärger".into()),
            Value::Integer(-1),
            Value::Integer(0),
            Value::Null,
        ];
        storage.put_row(Table::Tags, &tag).unwrap();
        // Tag keys compare with unicase: a different case is the same row.
        let found = storage
            .get_row(Table::Tags, &[Value::Text("ärger".into())])
            .unwrap();
        assert_eq!(found, Some(tag));
    }

    #[test]
    fn unicase_unique_name_clash_is_a_conflict_and_changes_nothing() {
        let col = col();
        let storage = &col.storage;
        storage
            .put_row(Table::Decks, &deck_row(10, "Ärger"))
            .unwrap();
        let err = storage
            .put_row(Table::Decks, &deck_row(11, "äRGER"))
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict);
        assert_eq!(
            storage
                .get_row(Table::Decks, &[Value::Integer(11)])
                .unwrap(),
            None
        );
    }

    #[test]
    fn wrong_arity_is_an_internal_error() {
        let col = col();
        let err = col
            .storage
            .put_row(Table::Decks, &vec![Value::Integer(1)])
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Internal);
        let err = col.storage.get_row(Table::Graves, &[]).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Internal);
    }
}
