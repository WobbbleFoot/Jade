//! Rows of the `config` table (`KEY, usn, mtime_secs, val`; ANALYSIS §3.5).
//!
//! Values are JSON. We write them as `text` (ADR-0002); collections created by Anki store them
//! as `blob`, so reads accept both. All writes go through the row helpers (undo, P01.10).

use rusqlite::types::Value;

use super::SqliteStorage;
use super::rows::Table;
use crate::error::Result;
use crate::ids::Usn;
use crate::time::TimestampSecs;

const VAL: usize = 3;

impl SqliteStorage {
    /// The raw JSON text stored under `key`, if the key exists. Non-UTF-8 blobs read as `None`.
    pub(crate) fn get_config_text(&self, key: &str) -> Result<Option<String>> {
        let row = self.get_row(Table::Config, &[Value::Text(key.into())])?;
        Ok(row.and_then(|row| match row.into_iter().nth(VAL) {
            Some(Value::Text(text)) => Some(text),
            Some(Value::Blob(bytes)) => String::from_utf8(bytes).ok(),
            _ => None,
        }))
    }

    /// Writes `json` under `key` with `usn` and `mtime` (insert or update).
    pub(crate) fn set_config_text(
        &self,
        key: &str,
        json: &str,
        usn: Usn,
        mtime: TimestampSecs,
    ) -> Result<()> {
        self.put_row(
            Table::Config,
            &vec![
                Value::Text(key.into()),
                Value::Integer(i64::from(usn.0)),
                Value::Integer(mtime.0),
                Value::Text(json.into()),
            ],
        )?;
        Ok(())
    }

    /// All keys starting with `prefix` (exact, case-sensitive), sorted.
    pub(crate) fn config_keys_with_prefix(&self, prefix: &str) -> Result<Vec<String>> {
        let mut stmt = self.db().prepare_cached(
            "SELECT KEY FROM config WHERE substr(KEY, 1, length(?1)) = ?1 ORDER BY KEY",
        )?;
        let keys = stmt
            .query_map([prefix], |row| row.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(keys)
    }

    /// Deletes `key`. Returns true if it existed.
    pub(crate) fn remove_config_key(&self, key: &str) -> Result<bool> {
        Ok(self
            .delete_row(Table::Config, &[Value::Text(key.into())])?
            .is_some())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collection::Collection;
    use crate::time::FixedClock;

    fn col() -> Collection {
        Collection::new_in_memory(FixedClock::at_secs(1_700_000_000)).unwrap()
    }

    #[test]
    fn text_round_trip_marks_usn_and_mtime() {
        let col = col();
        let storage = &col.storage;
        storage
            .set_config_text("x", "[1,2]", Usn::PENDING, TimestampSecs(5))
            .unwrap();
        assert_eq!(
            storage.get_config_text("x").unwrap().as_deref(),
            Some("[1,2]")
        );
        let row = storage
            .get_row(Table::Config, &[Value::Text("x".into())])
            .unwrap()
            .unwrap();
        assert_eq!(row[1], Value::Integer(-1));
        assert_eq!(row[2], Value::Integer(5));
        assert!(storage.remove_config_key("x").unwrap());
        assert!(!storage.remove_config_key("x").unwrap());
        assert_eq!(storage.get_config_text("x").unwrap(), None);
    }

    #[test]
    fn anki_style_blob_values_are_read() {
        let col = col();
        col.storage
            .db()
            .execute(
                "INSERT INTO config (KEY, usn, mtime_secs, val) VALUES ('b', 0, 0, ?1)",
                [Value::Blob(b"42".to_vec())],
            )
            .unwrap();
        assert_eq!(
            col.storage.get_config_text("b").unwrap().as_deref(),
            Some("42")
        );
    }
}
