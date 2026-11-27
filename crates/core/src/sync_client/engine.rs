//! The data side of incremental sync (SYNC_PROTOCOL §4.2), shared by the server (P13.03) and the
//! client engine (P13.06): read what changed, apply what the other side sent, count for sanity.
//!
//! Every write goes through the storage row helpers inside `transact_no_undo`, so it joins the
//! caller's op when there is one (the server runs a whole session as one `Op::SkipUndo`
//! transaction and rolls it back on any failure before `finish`). Applying never bumps a usn by
//! itself: the caller says which usn to stamp ([`ApplyContext::stamp`]).

use athena_sync_types::conflict::{ExistingRow, Side, incoming_wins};
use athena_sync_types::{
    Chunk, Graves, MAX_CHUNK_ROWS, NoteRow, NotetypeRow, QueueCounts, SanityCounts, SmallChanges,
};
use rusqlite::types::Value;

use super::wire::{self, Row};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{CardId, NoteId, NotetypeId, Usn};
use crate::notes::Note;
use crate::storage::{GraveKind, Table, fill_sort_field_and_checksum};
use crate::time::TimestampSecs;

/// Which rows count as "changed".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Changed {
    /// Client: rows not yet synced (`usn = -1`).
    Pending,
    /// Server: rows changed after the client's last sync (`usn > last_sync_usn`).
    Since(i32),
}

impl Changed {
    fn sql(self) -> String {
        match self {
            Changed::Pending => "usn = -1".to_owned(),
            Changed::Since(usn) => format!("usn > {usn}"),
        }
    }
}

/// `col` state for `/v1/sync/meta`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SyncMeta {
    pub usn: i32,
    /// `col.mod`, ms.
    pub modified: i64,
    /// `col.scm`, ms.
    pub schema_modified: i64,
    /// `col.ls`, ms; 0 = never synced.
    pub last_sync: i64,
    /// No cards and no notes.
    pub empty: bool,
}

/// How to apply rows from the other side.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ApplyContext {
    /// Who is applying (decides conflict ties).
    pub side: Side,
    /// The client's `last_sync_usn` (server side: rows with a higher usn changed locally).
    pub last_sync_usn: i32,
    /// usn to store on applied rows; `None` keeps the incoming row's usn (client applying
    /// server rows).
    pub stamp: Option<i32>,
}

impl ApplyContext {
    fn locally_changed(&self, usn: i64) -> bool {
        match self.side {
            Side::Client => usn == -1,
            Side::Server => usn > i64::from(self.last_sync_usn),
        }
    }

    fn usn(&self, incoming: i32) -> i32 {
        self.stamp.unwrap_or(incoming)
    }

    /// Whether `incoming` (with `mtime`) replaces `existing` (mtime at `mtime_idx`, usn at
    /// `usn_idx`).
    fn wins(&self, existing: Option<&Row>, mtime_idx: usize, usn_idx: usize, mtime: i64) -> bool {
        let existing = existing.map(|row| ExistingRow {
            mtime: int_at(row, mtime_idx),
            changed_since_last_sync: self.locally_changed(int_at(row, usn_idx)),
        });
        incoming_wins(self.side, existing, mtime)
    }
}

/// Ids of large rows changed on one side, fixed when the chunk phase starts so paging is stable.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChangedIds {
    pub revlog: Vec<i64>,
    pub cards: Vec<i64>,
    pub notes: Vec<i64>,
}

impl ChangedIds {
    /// Number of chunks needed to send everything (at least one, the `done` chunk).
    pub fn chunk_count(&self) -> u32 {
        let longest = self
            .revlog
            .len()
            .max(self.cards.len())
            .max(self.notes.len());
        u32::try_from(longest.div_ceil(MAX_CHUNK_ROWS).max(1)).unwrap_or(u32::MAX)
    }
}

fn int_at(row: &Row, index: usize) -> i64 {
    match row.get(index) {
        Some(Value::Integer(v)) => *v,
        _ => 0,
    }
}

fn page(ids: &[i64], seq: u32) -> &[i64] {
    let start = (seq as usize).saturating_mul(MAX_CHUNK_ROWS);
    ids.get(start..)
        .map_or(&[], |rest| &rest[..rest.len().min(MAX_CHUNK_ROWS)])
}

/// A full-sync-required condition detected while applying (e.g. a notetype's fields differ).
fn schema_mismatch(what: &str) -> AppError {
    AppError::sync_conflict(format!("schema differs: {what}; a full sync is required"))
}

impl Collection {
    fn sync_query_rows(&self, table: Table, filter: &str) -> Result<Vec<Row>> {
        let columns = table
            .columns()
            .iter()
            .map(|c| format!("\"{c}\""))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!("SELECT {columns} FROM {} WHERE {filter}", table.name());
        let mut stmt = self.storage.db().prepare(&sql)?;
        let width = table.columns().len();
        let rows = stmt
            .query_map([], |row| {
                (0..width)
                    .map(|i| row.get::<_, Value>(i))
                    .collect::<rusqlite::Result<Row>>()
            })?
            .collect::<rusqlite::Result<Vec<Row>>>()?;
        Ok(rows)
    }

    fn sync_ids(&self, table: &str, filter: &str) -> Result<Vec<i64>> {
        let mut stmt = self.storage.db().prepare(&format!(
            "SELECT id FROM {table} WHERE {filter} ORDER BY id"
        ))?;
        let ids = stmt
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<Vec<i64>>>()?;
        Ok(ids)
    }

    fn sync_count(&self, sql: &str) -> Result<u64> {
        let n: i64 = self.storage.db().query_row(sql, [], |row| row.get(0))?;
        Ok(u64::try_from(n).unwrap_or(0))
    }

    fn col_row(&self) -> Result<Row> {
        self.storage
            .get_row(Table::Col, &[Value::Integer(1)])?
            .ok_or_else(|| AppError::db("the col row is missing"))
    }

    /// `col` state for the meta step.
    pub fn sync_meta(&self) -> Result<SyncMeta> {
        let col = self.col_row()?;
        Ok(SyncMeta {
            usn: i32::try_from(int_at(&col, 6)).unwrap_or(0),
            modified: int_at(&col, 2),
            schema_modified: int_at(&col, 3),
            last_sync: int_at(&col, 7),
            empty: self.sync_count("SELECT count(*) FROM cards")? == 0
                && self.sync_count("SELECT count(*) FROM notes")? == 0,
        })
    }

    /// Graves changed on this side.
    pub fn sync_graves(&self, changed: Changed) -> Result<Graves> {
        let mut graves = Graves::default();
        for row in self.sync_query_rows(Table::Graves, &changed.sql())? {
            let oid = int_at(&row, 0);
            match int_at(&row, 1) {
                0 => graves.cards.push(oid),
                1 => graves.notes.push(oid),
                2 => graves.decks.push(oid),
                _ => {}
            }
        }
        for list in [&mut graves.cards, &mut graves.notes, &mut graves.decks] {
            list.sort_unstable();
        }
        Ok(graves)
    }

    /// Deletes the objects named by the other side's graves. With `grave_usn` (server), each
    /// deletion is also recorded as a grave with that usn so other clients learn of it.
    pub fn sync_apply_graves(&mut self, graves: &Graves, grave_usn: Option<i32>) -> Result<()> {
        super::session::check_graves(graves)?;
        self.transact_no_undo(|col| {
            let record = |col: &Collection, oid: i64, kind: GraveKind| -> Result<()> {
                if let Some(usn) = grave_usn {
                    col.storage.add_grave(oid, kind, Usn(usn))?;
                }
                Ok(())
            };
            // A grave also removes the card's review history (owner requirement; the card
            // grave is the tombstone, so the protocol carries no revlog graves).
            let drop_revlog = |col: &Collection, card: i64| -> Result<()> {
                for rid in col.storage.revlog_ids_for_card(CardId(card))? {
                    col.storage
                        .delete_row(Table::Revlog, &[Value::Integer(rid)])?;
                }
                Ok(())
            };
            for &id in &graves.cards {
                col.storage
                    .delete_row(Table::Cards, &[Value::Integer(id)])?;
                drop_revlog(col, id)?;
                record(col, id, GraveKind::Card)?;
            }
            for &id in &graves.notes {
                for card in col.storage.card_ids_of_note(NoteId(id))? {
                    col.storage
                        .delete_row(Table::Cards, &[Value::Integer(card.0)])?;
                    drop_revlog(col, card.0)?;
                    // The card grave is the tombstone for its revlog on other devices.
                    record(col, card.0, GraveKind::Card)?;
                }
                col.storage
                    .delete_row(Table::Notes, &[Value::Integer(id)])?;
                record(col, id, GraveKind::Note)?;
            }
            for &id in &graves.decks {
                col.storage
                    .delete_row(Table::Decks, &[Value::Integer(id)])?;
                record(col, id, GraveKind::Deck)?;
            }
            Ok(())
        })
    }

    /// Decks, presets, notetypes, tags and config changed on this side.
    pub fn sync_small_changes(&self, changed: Changed) -> Result<SmallChanges> {
        let filter = changed.sql();
        let mut out = SmallChanges::default();
        for row in self.sync_query_rows(Table::Decks, &filter)? {
            out.decks.push(wire::deck_from_row(&row)?);
        }
        for row in self.sync_query_rows(Table::DeckConfig, &filter)? {
            out.deck_configs.push(wire::deck_config_from_row(&row)?);
        }
        for row in self.sync_query_rows(Table::Notetypes, &filter)? {
            out.notetypes.push(self.sync_notetype_from_row(&row)?);
        }
        for row in self.sync_query_rows(Table::Tags, &filter)? {
            if let Some(Value::Text(name)) = row.first() {
                out.tags.push(name.clone());
            }
        }
        for row in self.sync_query_rows(Table::Config, &filter)? {
            out.config.push(wire::config_from_row(&row)?);
        }
        Ok(out)
    }

    fn sync_notetype_from_row(&self, row: &Row) -> Result<NotetypeRow> {
        let id = int_at(row, 0);
        let by_ntid = format!("ntid = {id} ORDER BY ord");
        let fields = self
            .sync_query_rows(Table::Fields, &by_ntid)?
            .iter()
            .map(wire::field_from_row)
            .collect::<Result<_>>()?;
        let templates = self
            .sync_query_rows(Table::Templates, &by_ntid)?
            .iter()
            .map(wire::template_from_row)
            .collect::<Result<_>>()?;
        let head = wire::deck_config_from_row(row)?; // same column layout: id name mtime usn config
        Ok(NotetypeRow {
            id: head.id,
            name: head.name,
            mtime: head.mtime,
            usn: head.usn,
            config: head.config,
            fields,
            templates,
        })
    }

    /// Applies the other side's small objects with the conflict rule of `athena-sync-types`.
    pub fn sync_apply_small(&mut self, changes: &SmallChanges, ctx: &ApplyContext) -> Result<()> {
        super::session::check_small(changes)?;
        self.transact_no_undo(|col| {
            let st = &col.storage;
            for deck in &changes.decks {
                let existing = st.get_row(Table::Decks, &[Value::Integer(deck.id)])?;
                if ctx.wins(existing.as_ref(), 2, 3, deck.mtime) {
                    let mut row = wire::deck_to_row(deck)?;
                    wire::set_usn(&mut row, 3, ctx.usn(deck.usn));
                    st.put_row(Table::Decks, &row)?;
                }
            }
            for conf in &changes.deck_configs {
                let existing = st.get_row(Table::DeckConfig, &[Value::Integer(conf.id)])?;
                if ctx.wins(existing.as_ref(), 2, 3, conf.mtime) {
                    let mut row = wire::deck_config_to_row(conf)?;
                    wire::set_usn(&mut row, 3, ctx.usn(conf.usn));
                    st.put_row(Table::DeckConfig, &row)?;
                }
            }
            for nt in &changes.notetypes {
                col.sync_apply_notetype(nt, ctx)?;
            }
            for tag in &changes.tags {
                if col
                    .storage
                    .get_row(Table::Tags, &[Value::Text(tag.clone())])?
                    .is_none()
                {
                    let usn = ctx.stamp.unwrap_or(0);
                    col.storage.put_row(
                        Table::Tags,
                        &vec![
                            Value::Text(tag.clone()),
                            Value::Integer(i64::from(usn)),
                            Value::Integer(0),
                            Value::Null,
                        ],
                    )?;
                }
            }
            for conf in &changes.config {
                let existing = col
                    .storage
                    .get_row(Table::Config, &[Value::Text(conf.key.clone())])?;
                if ctx.wins(existing.as_ref(), 2, 1, conf.mtime) {
                    let mut row = wire::config_to_row(conf)?;
                    wire::set_usn(&mut row, 1, ctx.usn(conf.usn));
                    col.storage.put_row(Table::Config, &row)?;
                }
            }
            Ok(())
        })
    }

    fn sync_apply_notetype(&self, nt: &NotetypeRow, ctx: &ApplyContext) -> Result<()> {
        let st = &self.storage;
        let existing = st.get_row(Table::Notetypes, &[Value::Integer(nt.id)])?;
        if existing.is_some() {
            let by_ntid = format!("ntid = {} ORDER BY ord", nt.id);
            let fields = self.sync_query_rows(Table::Fields, &by_ntid)?.len();
            let templates = self.sync_query_rows(Table::Templates, &by_ntid)?.len();
            if fields != nt.fields.len() || templates != nt.templates.len() {
                return Err(schema_mismatch("notetype fields or templates"));
            }
        }
        if !ctx.wins(existing.as_ref(), 2, 3, nt.mtime) {
            return Ok(());
        }
        let usn = ctx.usn(nt.usn);
        st.put_row(
            Table::Notetypes,
            &wire::notetype_head_to_row(nt.id, &nt.name, nt.mtime, usn, &nt.config)?,
        )?;
        for field in &nt.fields {
            st.put_row(Table::Fields, &wire::field_to_row(nt.id, field)?)?;
        }
        for template in &nt.templates {
            let mut row = wire::template_to_row(nt.id, template)?;
            wire::set_usn(&mut row, 4, ctx.stamp.unwrap_or(template.usn));
            st.put_row(Table::Templates, &row)?;
        }
        Ok(())
    }

    /// Ids of revlog entries, cards and notes changed on this side.
    pub fn sync_changed_ids(&self, changed: Changed) -> Result<ChangedIds> {
        let filter = changed.sql();
        Ok(ChangedIds {
            revlog: self.sync_ids("revlog", &filter)?,
            cards: self.sync_ids("cards", &filter)?,
            notes: self.sync_ids("notes", &filter)?,
        })
    }

    /// Chunk `seq` of `ids` (rows read now; ids missing by then are skipped).
    pub fn sync_chunk(&self, ids: &ChangedIds, seq: u32) -> Result<Chunk> {
        let mut chunk = Chunk {
            seq,
            done: seq.saturating_add(1) >= ids.chunk_count(),
            ..Chunk::default()
        };
        let st = &self.storage;
        for &id in page(&ids.revlog, seq) {
            if let Some(row) = st.get_row(Table::Revlog, &[Value::Integer(id)])? {
                chunk.revlog.push(wire::revlog_from_row(&row)?);
            }
        }
        for &id in page(&ids.cards, seq) {
            if let Some(row) = st.get_row(Table::Cards, &[Value::Integer(id)])? {
                chunk.cards.push(wire::card_from_row(&row)?);
            }
        }
        for &id in page(&ids.notes, seq) {
            if let Some(row) = st.get_row(Table::Notes, &[Value::Integer(id)])? {
                chunk.notes.push(wire::note_from_row(&row)?);
            }
        }
        Ok(chunk)
    }

    /// Applies one chunk from the other side: revlog insert-or-ignore, cards and notes by the
    /// conflict rule. Notes are applied first so cards never point at a missing note.
    pub fn sync_apply_chunk(&mut self, chunk: &Chunk, ctx: &ApplyContext) -> Result<()> {
        if !chunk.within_limits() {
            return Err(AppError::invalid_input("sync chunk exceeds the row limit"));
        }
        super::session::check_chunk(chunk)?;
        self.transact_no_undo(|col| {
            for note in &chunk.notes {
                col.sync_apply_note(note, ctx)?;
            }
            for card in &chunk.cards {
                let existing = col
                    .storage
                    .get_row(Table::Cards, &[Value::Integer(card.id)])?;
                if ctx.wins(existing.as_ref(), 4, 5, card.mtime) {
                    let mut row = wire::card_to_row(card);
                    wire::set_usn(&mut row, 5, ctx.usn(card.usn));
                    col.storage.put_row(Table::Cards, &row)?;
                }
            }
            for entry in &chunk.revlog {
                // A graved card's history was deleted on purpose: never re-insert an orphan.
                let graved = col
                    .storage
                    .get_row(
                        Table::Graves,
                        &[
                            Value::Integer(entry.card_id),
                            Value::Integer(GraveKind::Card as i64),
                        ],
                    )?
                    .is_some();
                if !graved && !col.storage.revlog_exists(entry.id)? {
                    let mut row = wire::revlog_to_row(entry);
                    wire::set_usn(&mut row, 2, ctx.usn(entry.usn));
                    col.storage.put_row(Table::Revlog, &row)?;
                }
            }
            Ok(())
        })
    }

    fn sync_apply_note(&self, incoming: &NoteRow, ctx: &ApplyContext) -> Result<()> {
        let existing = self
            .storage
            .get_row(Table::Notes, &[Value::Integer(incoming.id)])?;
        if !ctx.wins(existing.as_ref(), 3, 4, incoming.mtime) {
            return Ok(());
        }
        let notetype = self
            .storage
            .get_notetype(NotetypeId(incoming.notetype_id))?
            .ok_or_else(|| schema_mismatch("note of an unknown notetype"))?;
        let mut note = Note {
            id: NoteId(incoming.id),
            guid: incoming.guid.clone(),
            notetype_id: NotetypeId(incoming.notetype_id),
            mtime: TimestampSecs(incoming.mtime),
            usn: Usn(ctx.usn(incoming.usn)),
            tags: incoming.tags.clone(),
            fields: incoming.fields.clone(),
            sort_field: None,
            checksum: None,
        };
        fill_sort_field_and_checksum(&mut note, &notetype);
        self.storage.put_note(&note)
    }

    /// Whole-table totals for the sanity step.
    pub fn sync_sanity_counts(&self) -> Result<SanityCounts> {
        let count = |table: &str| self.sync_count(&format!("SELECT count(*) FROM {table}"));
        let queue =
            |q: i32| self.sync_count(&format!("SELECT count(*) FROM cards WHERE queue = {q}"));
        Ok(SanityCounts {
            cards: count("cards")?,
            notes: count("notes")?,
            revlog: count("revlog")?,
            // Not comparable: the server keeps graves for other clients while a client drops
            // its own at finish, so both sides report 0 (the wire field stays for compatibility).
            graves: 0,
            decks: count("decks")?,
            deck_configs: count("deck_config")?,
            notetypes: count("notetypes")?,
            tags: count("tags")?,
            queues: QueueCounts {
                new: queue(0)?,
                learning: queue(1)?,
                review: queue(2)?,
                day_learning: queue(3)?,
                preview: queue(4)?,
                suspended: queue(-1)?,
                sibling_buried: queue(-2)?,
                manually_buried: queue(-3)?,
            },
        })
    }

    /// Client `finish`: stamps every pending (`usn = -1`) row with `usn`, through the row
    /// helpers; pending graves were delivered, so they are deleted instead. Returns the number
    /// of rows touched.
    pub fn sync_stamp_pending(&mut self, usn: i32) -> Result<usize> {
        const TABLES: [Table; 9] = [
            Table::Notes,
            Table::Cards,
            Table::Revlog,
            Table::Decks,
            Table::DeckConfig,
            Table::Config,
            Table::Tags,
            Table::Notetypes,
            Table::Templates,
        ];
        self.transact_no_undo(|col| {
            let mut stamped = 0;
            for row in col.sync_query_rows(Table::Graves, "usn = -1")? {
                col.storage.delete_row(Table::Graves, &row[..2])?;
                stamped += 1;
            }
            for table in TABLES {
                let Some(index) = table.columns().iter().position(|c| *c == "usn") else {
                    continue;
                };
                for mut row in col.sync_query_rows(table, "usn = -1")? {
                    wire::set_usn(&mut row, index, usn);
                    col.storage.put_row(table, &row)?;
                    stamped += 1;
                }
            }
            Ok(stamped)
        })
    }

    /// Client: whether any row or grave is waiting to be sent (`usn = -1`).
    pub fn sync_has_pending(&self) -> Result<bool> {
        for table in [
            "notes",
            "cards",
            "revlog",
            "decks",
            "deck_config",
            "config",
            "tags",
            "notetypes",
            "templates",
            "graves",
        ] {
            if self.sync_count(&format!("SELECT count(*) FROM {table} WHERE usn = -1"))? > 0 {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Client bookkeeping after a sync: `col.usn = last_sync_usn`, `col.mod` (the server's, so
    /// the next meta can answer `no_changes`), optionally `col.scm`, and `col.ls = now`.
    ///
    /// Deliberately not an op: see `SqliteStorage::set_sync_client_state` (OPEN_QUESTIONS
    /// "P13.06 exception").
    pub(crate) fn sync_set_client_state(
        &mut self,
        last_sync_usn: i32,
        modified: i64,
        schema_modified: Option<i64>,
    ) -> Result<()> {
        let now = self.clock().now_millis().0;
        self.storage
            .set_sync_client_state(last_sync_usn, modified, schema_modified, now)
    }

    /// `PRAGMA integrity_check` on this collection's connection (which has the collations the
    /// indexes need), for checking full-sync uploads. `true` when SQLite reports `ok`.
    pub fn sync_integrity_ok(&self) -> Result<bool> {
        let result: String = self
            .storage
            .db()
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
        Ok(result == "ok")
    }

    /// Server `finish`: `col.usn = new_usn`, `col.mod = now`. Returns the new `mod` (ms).
    pub fn sync_finish_server(&mut self, new_usn: i32) -> Result<i64> {
        let now = self.clock().now_millis().0;
        self.transact_no_undo(|col| {
            let mut row = col.col_row()?;
            wire::set_usn(&mut row, 6, new_usn);
            if let Some(slot) = row.get_mut(2) {
                *slot = Value::Integer(now);
            }
            col.storage.put_row(Table::Col, &row)?;
            Ok(())
        })?;
        // The commit may stamp `col.mod` again (a later clock reading); report what is stored,
        // which clients copy so their next meta can answer `no_changes`.
        Ok(self.sync_meta()?.modified)
    }
}
