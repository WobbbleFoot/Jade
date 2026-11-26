//! Collection rows outside the note/card/deck model: the `col` row's counters, `config`,
//! `tags`, `graves` and `notes.flags`/`notes.data`. Only `.colpkg` restore uses them (P08.05),
//! so a restored backup equals the original collection.

use rusqlite::Connection;
use rusqlite::types::Value;

use super::sql;
use crate::error::Result;

/// Data outside our model that a full-collection package carries.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct CollectionExtras {
    /// `col` row: `mod`, `scm`, `dty`, `usn`, `ls`.
    pub col_row: Option<[i64; 5]>,
    /// `config` rows: key, usn, mtime_secs, JSON value.
    pub config: Vec<(String, i64, i64, String)>,
    /// `tags` rows: tag, usn, collapsed, config (raw bytes).
    pub tags: Vec<(String, i64, bool, Option<Vec<u8>>)>,
    /// `graves` rows: oid, type, usn.
    pub graves: Vec<(i64, i64, i64)>,
    /// `notes.flags` / `notes.data`, only where not `0` / `''`.
    pub note_extras: Vec<(i64, i64, String)>,
}

/// Text or blob as a string (Anki stores JSON config values as blobs, we as text).
fn text_or_blob(value: Value) -> String {
    match value {
        Value::Text(t) => t,
        Value::Blob(b) => String::from_utf8_lossy(&b).into_owned(),
        Value::Integer(i) => i.to_string(),
        Value::Real(r) => r.to_string(),
        Value::Null => String::new(),
    }
}

fn graves(db: &Connection) -> Result<Vec<(i64, i64, i64)>> {
    let mut stmt = db
        .prepare("SELECT oid, type, usn FROM graves ORDER BY oid, type")
        .map_err(sql)?;
    let rows = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(sql)?;
    rows.collect::<std::result::Result<_, _>>().map_err(sql)
}

pub(super) fn read(db: &Connection, ver: i64) -> Result<CollectionExtras> {
    let col_row = db
        .query_row("SELECT mod, scm, dty, usn, ls FROM col", [], |r| {
            Ok([r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?])
        })
        .map_err(sql)?;
    let mut extras = CollectionExtras {
        col_row: Some(col_row),
        graves: graves(db)?,
        ..CollectionExtras::default()
    };
    if ver >= 18 {
        let mut stmt = db
            .prepare("SELECT KEY, usn, mtime_secs, val FROM config ORDER BY KEY")
            .map_err(sql)?;
        let rows = stmt
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, text_or_blob(r.get(3)?)))
            })
            .map_err(sql)?;
        extras.config = rows.collect::<std::result::Result<_, _>>().map_err(sql)?;
        let mut stmt = db
            .prepare("SELECT tag, usn, collapsed, config FROM tags ORDER BY tag")
            .map_err(sql)?;
        let rows = stmt
            .query_map([], |r| {
                let config = match r.get::<_, Value>(3)? {
                    Value::Blob(b) => Some(b),
                    Value::Text(t) => Some(t.into_bytes()),
                    _ => None,
                };
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, config))
            })
            .map_err(sql)?;
        extras.tags = rows.collect::<std::result::Result<_, _>>().map_err(sql)?;
    } else {
        // Schema 11: config and tags are JSON in `col`; tags have no collapsed state.
        let (conf, tags): (String, String) = db
            .query_row("SELECT conf, tags FROM col", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(sql)?;
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_str(&conf) {
            extras.config = map
                .into_iter()
                .map(|(k, v)| (k, 0, 0, v.to_string()))
                .collect();
            extras.config.sort();
        }
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_str(&tags) {
            extras.tags = map
                .into_iter()
                .map(|(k, v)| (k, v.as_i64().unwrap_or(0), false, None))
                .collect();
            extras.tags.sort_by(|a, b| a.0.cmp(&b.0));
        }
    }
    let mut stmt = db
        .prepare(
            "SELECT id, flags, CAST(data AS TEXT) FROM notes \
             WHERE flags != 0 OR (data IS NOT NULL AND data != '') ORDER BY id",
        )
        .map_err(sql)?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get::<_, Option<String>>(2)?.unwrap_or_default(),
            ))
        })
        .map_err(sql)?;
    extras.note_extras = rows.collect::<std::result::Result<_, _>>().map_err(sql)?;
    Ok(extras)
}
