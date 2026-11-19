//! Rows of the `graves` table (`oid, type, usn`; ANALYSIS §2 Graves). Tombstones for sync.

use rusqlite::types::Value;

use super::rows::Table;
use super::{GraveKind, SqliteStorage};
use crate::error::Result;
use crate::ids::Usn;

impl SqliteStorage {
    /// Records that object `oid` of `kind` was deleted (`usn = -1` for a local deletion).
    pub(crate) fn add_grave(&self, oid: i64, kind: GraveKind, usn: Usn) -> Result<()> {
        self.put_row(
            Table::Graves,
            &vec![
                Value::Integer(oid),
                Value::Integer(kind as i64),
                Value::Integer(i64::from(usn.0)),
            ],
        )?;
        Ok(())
    }
}
