//! Query-planner statistics for `cards` and `notes` (SQLITE-ANALYZE, RISK R54).
//!
//! Without `sqlite_stat1` SQLite assumes every index is selective, so a search such as `deck:X`
//! on a collection where one deck holds nearly every card is planned as a MULTI-INDEX OR over
//! `ix_cards_sched` and `idx_cards_odid` plus a temp B-tree sort (about 170 ms at 200k cards)
//! instead of a plain scan in id order (0.05 ms). `refresh_planner_stats` writes the statistics
//! for the two tables the browser searches, when the collection is big enough to care.
//!
//! Anki only runs a full `ANALYZE` from Check Database, before a full-sync upload and in the
//! schema-15 upgrade (anki-ref `rslib/src/storage/sqlite.rs:642-645`, `rslib/src/dbcheck.rs:122-124`,
//! `rslib/src/collection/mod.rs:192-207`). Jade also runs this cheaper, per-table refresh on open
//! and after an import, when the stats are missing or stale.
//!
//! - `PRAGMA optimize` is not used: its re-analysis samples (`analysis_limit`) and misestimates
//!   the low-cardinality `did` column ("200000 432" for one deck holding 200k cards), which
//!   keeps the slow plan.
//! - `ix_cards_sched` is marked `noskipscan` (a documented `sqlite_stat1` option): with stats
//!   SQLite would otherwise skip-scan it for `queue = 1` searches (0.26 ms → 204 ms at 200k).
//! - This is planner metadata, not collection data: it runs outside `transact`, records no undo
//!   entry, emits no `OpChanges` and never touches `mod` or `usn`, like Anki's `optimize()` and
//!   the VACUUM of Check Database. Each refresh is one short write transaction; a crash rolls it
//!   back.
//!
//! Owner: core-storage. Contract: master.

use super::SqliteStorage;
use crate::error::Result;

/// Below this many cards nothing is written: every plan is fast on a small collection, and the
/// collection files of tests and new users stay free of `sqlite_stat*` tables.
pub(crate) const PLANNER_STATS_MIN_CARDS: i64 = 10_000;

impl SqliteStorage {
    /// Writes fresh planner statistics for `cards` and `notes` when they are missing or stale,
    /// and marks `ix_cards_sched` `noskipscan`. Returns whether anything was written.
    ///
    /// Skips (returns `false`) inside an open transaction, and below
    /// [`PLANNER_STATS_MIN_CARDS`] cards unless `force` (Check Database).
    pub(crate) fn refresh_planner_stats(&self, force: bool) -> Result<bool> {
        // Never inside an op: the undo recorder must not see planner writes, and a rollback of
        // the op must not take them along.
        if !self.db.is_autocommit() {
            return Ok(false);
        }
        let cards: i64 = self
            .db
            .query_row("SELECT count() FROM cards", [], |r| r.get(0))?;
        if !force && cards < PLANNER_STATS_MIN_CARDS {
            return Ok(false);
        }
        #[cfg(test)]
        if FAIL_NEXT.with(|f| f.replace(false)) {
            return Err(crate::error::AppError::db("injected planner stats failure"));
        }
        let analyse = !self.planner_stats_fresh(cards)?;
        self.in_trx(|storage| {
            if analyse {
                storage.db.execute_batch("ANALYZE cards; ANALYZE notes;")?;
            }
            // An empty `cards` table has no stat row; nothing to mark then.
            let marked = storage.db.execute(
                "UPDATE sqlite_stat1 SET stat = stat || ' noskipscan' \
                 WHERE idx = 'ix_cards_sched' AND stat NOT LIKE '%noskipscan%'",
                [],
            )?;
            if analyse || marked > 0 {
                // Reload the edited stats into this connection's planner.
                storage.db.execute_batch("ANALYZE sqlite_schema;")?;
            }
            Ok(analyse || marked > 0)
        })
    }

    /// Whether `sqlite_stat1` describes `cards` well enough: its row count is within 0.5x-2x of
    /// `cards`. A missing table or row counts as stale. (The `noskipscan` mark is checked
    /// separately, so a full ANALYZE from Check Database or Anki only needs the mark re-added.)
    fn planner_stats_fresh(&self, cards: i64) -> Result<bool> {
        let has_table: bool = self.db.query_row(
            "SELECT count() > 0 FROM sqlite_schema WHERE type = 'table' AND name = 'sqlite_stat1'",
            [],
            |r| r.get(0),
        )?;
        if !has_table {
            return Ok(false);
        }
        // `stat` starts with the table's row count: "20000 1".
        let analysed: Option<i64> = self
            .db
            .query_row(
                "SELECT CAST(stat AS INTEGER) FROM sqlite_stat1 \
                 WHERE tbl = 'cards' AND idx = 'ix_cards_nid'",
                [],
                |r| r.get(0),
            )
            .map(Some)
            .or_else(|err| match err {
                rusqlite::Error::QueryReturnedNoRows => Ok(None),
                err => Err(err),
            })?;
        Ok(analysed.is_some_and(|n| n > 0 && cards >= n / 2 && cards <= n.saturating_mul(2)))
    }
}

#[cfg(test)]
thread_local! {
    /// Test hook: makes the next refresh on this thread fail.
    static FAIL_NEXT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Test hook: the next `refresh_planner_stats` on this thread returns an error.
#[cfg(test)]
pub(crate) fn fail_next_refresh() {
    FAIL_NEXT.with(|f| f.set(true));
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use rusqlite::Connection;

    use super::*;
    use crate::collection::{Collection, CollectionBuilder};
    use crate::import_export::package::test_writer::TestDir;
    use crate::ops::Op;
    use crate::time::FixedClock;

    // 2024-03-10T15:30:00Z
    const NOW: i64 = 1_710_084_600;
    const N: i64 = 20_000;

    /// The deck clause the search writer emits for `deck:Default` (search/sqlwriter.rs), first
    /// page in id order, as the browser asks for it.
    const DECK_PAGE: &str = "SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id \
        WHERE (c.did IN (1) OR (c.odid != 0 AND c.odid IN (1))) ORDER BY c.id LIMIT 50";
    /// `is:learn`-style card filter on the queue, first page in id order.
    const QUEUE_PAGE: &str = "SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id \
        WHERE c.queue = 1 ORDER BY c.id LIMIT 50";

    fn mem_col() -> Collection {
        Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
    }

    fn file_col(dir: &TestDir) -> Collection {
        CollectionBuilder::new(dir.file("col.anki2"))
            .clock(Arc::new(FixedClock::at_secs(NOW)))
            .build()
            .unwrap()
    }

    /// `n` notes with one card each, all in the Default deck, ids from `first`. Raw SQL: the
    /// fill is test setup, not an op.
    fn fill(db: &Connection, first: i64, n: i64) {
        let mid: i64 = db
            .query_row("SELECT id FROM notetypes ORDER BY id LIMIT 1", [], |r| {
                r.get(0)
            })
            .unwrap();
        db.execute(
            "WITH RECURSIVE s(i) AS (SELECT ?1 UNION ALL SELECT i + 1 FROM s WHERE i < ?2) \
             INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
             SELECT i, 'g' || i, ?3, 0, 0, '', 'word' || i || char(31) || 'back', 'word' || i, \
             0, 0, '' FROM s",
            rusqlite::params![first, first + n - 1, mid],
        )
        .unwrap();
        db.execute(
            "WITH RECURSIVE s(i) AS (SELECT ?1 UNION ALL SELECT i + 1 FROM s WHERE i < ?2) \
             INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
             reps, lapses, left, odue, odid, flags, data) \
             SELECT i, i, 1, 0, 0, 0, i % 3, i % 3, i, 0, 0, 0, 0, 0, 0, 0, 0, '' FROM s",
            rusqlite::params![first, first + n - 1],
        )
        .unwrap();
    }

    fn plan(db: &Connection, sql: &str) -> String {
        let mut stmt = db.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(3))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        rows.join(" | ")
    }

    fn has_stat_table(db: &Connection) -> bool {
        db.query_row(
            "SELECT count() FROM sqlite_schema WHERE name = 'sqlite_stat1'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
            > 0
    }

    fn sched_stat(db: &Connection) -> Option<String> {
        if !has_stat_table(db) {
            return None;
        }
        db.query_row(
            "SELECT stat FROM sqlite_stat1 WHERE idx = 'ix_cards_sched'",
            [],
            |r| r.get(0),
        )
        .ok()
    }

    // R54: `deck:X` where one deck holds every card. Opening the collection refreshes the stats,
    // and the plan becomes a scan in id order with no temp sort.
    #[test]
    fn deck_search_uses_scan_after_reopen() {
        let dir = TestDir::new();
        let col = file_col(&dir);
        fill(col.storage.db(), 1, N);
        let before = plan(col.storage.db(), DECK_PAGE);
        assert!(before.contains("MULTI-INDEX OR"), "before: {before}");
        col.close().unwrap();

        let col = file_col(&dir);
        let after = plan(col.storage.db(), DECK_PAGE);
        assert!(after.contains("SCAN c"), "after: {after}");
        assert!(!after.contains("MULTI-INDEX OR"), "after: {after}");
        assert!(!after.contains("TEMP B-TREE"), "after: {after}");
    }

    // With stats SQLite would skip-scan ix_cards_sched for a queue filter (0.26 → 204 ms at
    // 200k); the `noskipscan` mark prevents it.
    #[test]
    fn queue_search_has_no_skip_scan() {
        let col = mem_col();
        fill(col.storage.db(), 1, N);
        assert!(col.storage.refresh_planner_stats(false).unwrap());
        let stat = sched_stat(col.storage.db()).unwrap_or_default();
        assert!(stat.ends_with(" noskipscan"), "stat: {stat}");
        let p = plan(col.storage.db(), QUEUE_PAGE);
        assert!(!p.contains("ANY(did)"), "plan: {p}");
    }

    // Must hold: nothing is written under 10k cards, so small collections (and the schema
    // snapshot tests) never see `sqlite_stat*` tables.
    #[test]
    fn small_collection_writes_no_stats() {
        let dir = TestDir::new();
        let col = file_col(&dir);
        fill(col.storage.db(), 1, 10);
        assert!(!col.storage.refresh_planner_stats(false).unwrap());
        col.close().unwrap();
        let col = file_col(&dir);
        assert!(!has_stat_table(col.storage.db()));
    }

    #[test]
    fn growth_triggers_refresh_and_fresh_stats_skip() {
        let col = mem_col();
        let db = col.storage.db();
        fill(db, 1, N);
        assert!(col.storage.refresh_planner_stats(false).unwrap());
        assert!(!col.storage.refresh_planner_stats(false).unwrap());
        // +50%: still inside the 0.5x-2x band.
        fill(db, N + 1, N / 2);
        assert!(!col.storage.refresh_planner_stats(false).unwrap());
        // 3x the analysed count: stale.
        fill(db, N + N / 2 + 1, N * 2);
        assert!(col.storage.refresh_planner_stats(false).unwrap());
        assert!(!col.storage.refresh_planner_stats(false).unwrap());
        let rows: i64 = db
            .query_row(
                "SELECT CAST(stat AS INTEGER) FROM sqlite_stat1 WHERE idx = 'ix_cards_nid'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(rows, N * 3 + N / 2);
    }

    // The undo recorder must never see planner writes: inside a transaction nothing runs.
    #[test]
    fn refresh_inside_transaction_is_noop() {
        let col = mem_col();
        fill(col.storage.db(), 1, N);
        col.storage.begin_trx().unwrap();
        assert!(!col.storage.refresh_planner_stats(true).unwrap());
        col.storage.rollback_trx().unwrap();
        assert!(!has_stat_table(col.storage.db()));
    }

    /// The `col` row, every usn and the undo status: what a refresh must leave alone.
    fn untouchables(col: &Collection) -> (String, i64, crate::ops::UndoStatus) {
        let db = col.storage.db();
        let row: String = db
            .query_row(
                "SELECT crt || '|' || mod || '|' || scm || '|' || usn || '|' || ls FROM col",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let usns: i64 = db
            .query_row(
                "SELECT (SELECT coalesce(sum(usn), 0) FROM cards) \
                 + (SELECT coalesce(sum(usn), 0) FROM notes)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        (row, usns, col.undo_status())
    }

    // Must hold: no mod, usn or undo change. Undo round trip of Op::Import around a refresh.
    #[test]
    fn refresh_leaves_mod_usn_undo_untouched() {
        let mut col = mem_col();
        fill(col.storage.db(), 1, N);
        col.transact(Op::Import, |col| col.add_deck("Imported").map(|_| ()))
            .unwrap();
        let before = untouchables(&col);
        assert_eq!(before.2.undo, Some(Op::Import));
        // The import already refreshed; drop the stats so this call has work to do.
        col.storage
            .db()
            .execute_batch("DELETE FROM sqlite_stat1; ANALYZE sqlite_schema;")
            .ok();
        assert!(col.storage.refresh_planner_stats(true).unwrap());
        assert_eq!(untouchables(&col), before);
        col.undo().unwrap();
        assert!(col.get_deck_by_name("Imported").unwrap().is_none());
        col.redo().unwrap();
        assert!(col.get_deck_by_name("Imported").unwrap().is_some());
    }

    // An import that grows the collection past the threshold refreshes the stats once it has
    // committed, and stays undoable.
    #[test]
    fn import_refreshes_stats_and_stays_undoable() {
        let mut col = mem_col();
        fill(col.storage.db(), 1, N);
        let out = col
            .transact(Op::Import, |col| col.add_deck("Imported").map(|_| ()))
            .unwrap();
        assert_eq!(out.op, Op::Import);
        let stat = sched_stat(col.storage.db()).unwrap_or_default();
        assert!(stat.ends_with(" noskipscan"), "stat: {stat}");
        assert_eq!(col.undo_status().undo, Some(Op::Import));
        col.undo().unwrap();
        assert!(col.get_deck_by_name("Imported").unwrap().is_none());
    }

    // Must hold: open never fails because of stats. A refresh that fails is ignored by `build`.
    #[test]
    fn open_ignores_a_failed_refresh() {
        let dir = TestDir::new();
        let col = file_col(&dir);
        fill(col.storage.db(), 1, N);
        col.close().unwrap();
        fail_next_refresh();
        let col = file_col(&dir);
        let cards: i64 = col
            .storage
            .db()
            .query_row("SELECT count() FROM cards", [], |r| r.get(0))
            .unwrap();
        assert_eq!(cards, N);
        assert!(!has_stat_table(col.storage.db()));
    }

    // A real failure, not an injected one: a read-only connection cannot write the stats, and
    // the error reaches the caller (which then ignores it on open).
    #[test]
    fn refresh_on_read_only_connection_errors() {
        let col = mem_col();
        fill(col.storage.db(), 1, N);
        col.storage
            .db()
            .execute_batch("PRAGMA query_only = 1")
            .unwrap();
        assert!(col.storage.refresh_planner_stats(false).is_err());
    }
}
