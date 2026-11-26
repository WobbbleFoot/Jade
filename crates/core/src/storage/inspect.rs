//! Read-only inspection of a collection for the developer CLI (P01.11).
//!
//! Nothing here writes: `info` reads counts and `col` metadata, `dump`/`sql` run a single
//! statement that SQLite itself confirms is read-only (`sqlite3_stmt_readonly`).

use rusqlite::types::ValueRef;

use super::{SCHEMA_VERSION, Table};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::time::TimestampSecs;

/// Summary of a collection for `athena-cli info`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CollectionInfo {
    /// `col.ver` (Anki schema version, 18).
    pub schema_version: u8,
    /// Applied app migration version (`app_meta`).
    pub app_schema_version: u32,
    /// `col.crt`: collection creation stamp (seconds).
    pub crt: TimestampSecs,
    /// `(table name, row count)` for every data table, in schema order.
    pub table_counts: Vec<(String, i64)>,
}

/// Result of a read-only query: column names and rows rendered as text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

impl Collection {
    /// Schema versions, `crt` and per-table row counts.
    pub fn inspect_info(&self) -> Result<CollectionInfo> {
        let db = self.storage.db();
        let ver: i64 = db.query_row("SELECT ver FROM col", [], |r| r.get(0))?;
        let mut table_counts = Vec::with_capacity(Table::ALL.len());
        for table in Table::ALL {
            let sql = format!("SELECT count(*) FROM {}", table.name());
            let n: i64 = db.query_row(&sql, [], |r| r.get(0))?;
            table_counts.push((table.name().to_string(), n));
        }
        Ok(CollectionInfo {
            schema_version: u8::try_from(ver).unwrap_or(SCHEMA_VERSION),
            app_schema_version: self.storage.app_schema_version()?,
            crt: self.creation_stamp()?,
            table_counts,
        })
    }

    /// Every row of the data table `table` (by SQL name), at most `limit` rows.
    pub fn inspect_dump(&self, table: &str, limit: Option<usize>) -> Result<QueryResult> {
        let table = Table::ALL
            .into_iter()
            .find(|t| t.name() == table)
            .ok_or_else(|| AppError::invalid_input(format!("unknown table: {table}")))?;
        self.inspect_query(&format!("SELECT * FROM {}", table.name()), limit)
    }

    /// Runs one read-only SQL statement. Writes and multiple statements are refused.
    pub fn inspect_query(&self, sql: &str, limit: Option<usize>) -> Result<QueryResult> {
        let mut stmt = self.storage.db().prepare(sql)?;
        if !stmt.readonly() {
            return Err(AppError::invalid_input(
                "only read-only statements are allowed",
            ));
        }
        let columns: Vec<String> = stmt.column_names().map(str::to_string).collect();
        let width = columns.len();
        let mut rows = Vec::new();
        let mut cursor = stmt.query([])?;
        while let Some(row) = cursor.next()? {
            if limit.is_some_and(|l| rows.len() >= l) {
                break;
            }
            let mut out = Vec::with_capacity(width);
            for i in 0..width {
                out.push(render(row.get_ref(i)?));
            }
            rows.push(out);
        }
        Ok(QueryResult { columns, rows })
    }
}

/// Text rendering of one SQLite value (blobs as `x'hex'`, NULL as `NULL`).
fn render(value: ValueRef<'_>) -> String {
    match value {
        ValueRef::Null => "NULL".to_string(),
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => f.to_string(),
        ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
        ValueRef::Blob(b) => {
            let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
            format!("x'{hex}'")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::time::FixedClock;

    fn col() -> Collection {
        Collection::new_in_memory(FixedClock::new(crate::time::TimestampMillis(
            1_700_000_000_000,
        )))
        .unwrap()
    }

    #[test]
    fn info_reports_versions_crt_and_counts() {
        let col = col();
        let info = col.inspect_info().unwrap();
        assert_eq!(info.schema_version, 18);
        assert!(info.app_schema_version >= 1);
        assert_eq!(info.crt, col.creation_stamp().unwrap());
        assert_eq!(info.table_counts.len(), 12);
        let decks = info
            .table_counts
            .iter()
            .find(|(t, _)| t == "decks")
            .unwrap();
        assert_eq!(decks.1, 1);
        let col_row = info.table_counts.iter().find(|(t, _)| t == "col").unwrap();
        assert_eq!(col_row.1, 1);
    }

    #[test]
    fn dump_lists_rows_and_honours_limit() {
        let col = col();
        let res = col.inspect_dump("decks", None).unwrap();
        assert_eq!(res.columns[0], "id");
        assert_eq!(res.rows.len(), 1);
        assert_eq!(res.rows[0][0], "1");
        let res = col.inspect_dump("decks", Some(0)).unwrap();
        assert!(res.rows.is_empty());
    }

    #[test]
    fn dump_rejects_unknown_table() {
        assert!(col().inspect_dump("sqlite_master; drop", None).is_err());
        assert!(col().inspect_dump("app_meta", None).is_err());
    }

    #[test]
    fn query_is_read_only() {
        let col = col();
        let res = col
            .inspect_query("SELECT 1 AS a, NULL, x'0aff'", None)
            .unwrap();
        assert_eq!(res.columns[0], "a");
        assert_eq!(res.rows, vec![vec!["1", "NULL", "x'0aff'"]]);
        assert!(col.inspect_query("DELETE FROM decks", None).is_err());
        assert!(col.inspect_query("UPDATE col SET crt = 0", None).is_err());
        assert!(col.inspect_query("PRAGMA user_version = 3", None).is_err());
        assert!(
            col.inspect_query("SELECT 1; DELETE FROM decks", None)
                .is_err()
        );
        assert_eq!(col.inspect_info().unwrap().table_counts[11].1, 1);
    }
}
