//! Rows of the `tags` registry (ANALYSIS §3, `tags (tag PRIMARY KEY COLLATE unicase, …)`).
//!
//! The `tag` column compares with the Unicode-aware `unicase` collation, so every lookup here
//! is case-insensitive. `config` is opaque (Anki: protobuf, unused) and preserved on update.
//! All writes go through the row helpers (P01.10).

use std::collections::HashSet;

use rusqlite::OptionalExtension;
use rusqlite::types::Value;
use unicase::UniCase;

use super::SqliteStorage;
use super::rows::{Row, Table};
use crate::error::{AppError, Result};
use crate::ids::{NoteId, Usn};
use crate::limits::MAX_NESTING;
use crate::notes::split_tags;
use crate::tags::Tag;

/// Column index of `tags.config` (see `Table::Tags.columns()`).
const TAG_CONFIG: usize = 3;

impl SqliteStorage {
    /// The registered tag matching `name` case-insensitively, in its stored spelling.
    pub(crate) fn get_tag(&self, name: &str) -> Result<Option<Tag>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT tag, usn, collapsed FROM tags WHERE tag = ?1")?;
        let raw = stmt
            .query_row([name], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })
            .optional()?;
        raw.map(tag_from_raw).transpose()
    }

    /// Every registered tag, in unicase order.
    pub(crate) fn all_tags(&self) -> Result<Vec<Tag>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT tag, usn, collapsed FROM tags ORDER BY tag")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?;
        let mut tags = Vec::new();
        for raw in rows {
            tags.push(tag_from_raw(raw?)?);
        }
        Ok(tags)
    }

    /// Inserts or updates `tag`. An update matches case-insensitively and keeps the stored
    /// spelling and `config` (rename = [`Self::remove_tag`] + insert).
    pub(crate) fn put_tag(&self, tag: &Tag) -> Result<()> {
        let config = match self.get_row(Table::Tags, &[Value::Text(tag.name.clone())])? {
            Some(mut old) => std::mem::replace(&mut old[TAG_CONFIG], Value::Null),
            None => Value::Null,
        };
        let row: Row = vec![
            Value::Text(tag.name.clone()),
            Value::Integer(i64::from(tag.usn.0)),
            Value::Integer(i64::from(tag.collapsed)),
            config,
        ];
        self.put_row(Table::Tags, &row)?;
        Ok(())
    }

    /// Deletes the registry entry matching `name` case-insensitively. True if one existed.
    pub(crate) fn remove_tag(&self, name: &str) -> Result<bool> {
        Ok(self
            .delete_row(Table::Tags, &[Value::Text(name.to_owned())])?
            .is_some())
    }

    /// The stored spelling of `prefix` taken from any registered tag that is `prefix` itself
    /// or one of its descendants (`prefix::…`), compared case-insensitively. Anki
    /// `preferred_tag_case`.
    pub(crate) fn preferred_tag_case(&self, prefix: &str) -> Result<Option<String>> {
        // Unicase range: `prefix::…` sorts in [`prefix::`, `prefix:;`) (`;` follows `:`).
        let mut stmt = self.db().prepare_cached(
            "SELECT tag FROM tags WHERE tag = ?1 OR (tag >= ?1 || '::' AND tag < ?1 || ':;') \
             LIMIT 1",
        )?;
        let found: Option<String> = stmt.query_row([prefix], |row| row.get(0)).optional()?;
        let components = prefix.split("::").count();
        Ok(found.map(|tag| {
            tag.split("::")
                .take(components)
                .collect::<Vec<_>>()
                .join("::")
        }))
    }

    /// Ids of notes with at least one tag for which `matches` is true.
    pub(crate) fn note_ids_with_tags_matching(
        &self,
        mut matches: impl FnMut(&str) -> bool,
    ) -> Result<Vec<NoteId>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT id, tags FROM notes WHERE tags != '' ORDER BY id")?;
        let mut rows = stmt.query([])?;
        let mut ids = Vec::new();
        while let Some(row) = rows.next()? {
            let tags: String = row.get(1)?;
            if split_tags(&tags).iter().any(|tag| matches(tag)) {
                ids.push(NoteId(row.get(0)?));
            }
        }
        Ok(ids)
    }

    /// Every tag used by a note, plus all their parents within the nesting limit (Anki
    /// `all_tags_in_notes`).
    pub(crate) fn all_tags_in_notes(&self) -> Result<HashSet<UniCase<String>>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT tags FROM notes WHERE tags != ''")?;
        let mut rows = stmt.query([])?;
        let mut seen = HashSet::new();
        while let Some(row) = rows.next()? {
            let tags: String = row.get(0)?;
            for tag in split_tags(&tags) {
                for (idx, _) in tag.match_indices("::").take(MAX_NESTING) {
                    seen.insert(UniCase::new(tag[..idx].to_owned()));
                }
                seen.insert(UniCase::new(tag));
            }
        }
        Ok(seen)
    }
}

fn tag_from_raw((name, usn, collapsed): (String, i64, i64)) -> Result<Tag> {
    let usn = i32::try_from(usn)
        .map_err(|_| AppError::db(format!("tag {name}: usn out of range: {usn}")))?;
    Ok(Tag {
        name,
        usn: Usn(usn),
        collapsed: collapsed != 0,
    })
}
