//! The `col` row and seeding of a new collection (ANALYSIS §3.1, §3.5, §4; ADR-0002).

use rusqlite::OptionalExtension;
use rusqlite::types::Value;

use super::migrations::{MIGRATIONS, Migration};
use super::rows::{Row, Table};
use super::sqlite::{open_error, with_reason};
use super::{SCHEMA_VERSION, SqliteStorage};
use crate::deckconfig::DeckConfigInner;
use crate::decks::{Deck, DeckCommon, DeckKind, NativeDeckName, NormalDeck};
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId, Usn};
use crate::time::{Clock, TimestampMillis, TimestampSecs};

/// The single `col` row's id.
const COL_ID: i64 = 1;
/// Name of the Default deck and the Default preset (storage form; UI may localise id 1).
const DEFAULT_NAME: &str = "Default";

/// Column indices of the `col` row (see `Table::Col.columns()`).
const COL_CRT: usize = 1;
const COL_MOD: usize = 2;
const COL_SCM: usize = 3;

/// Everything time-dependent needed to create a collection, taken from the clock once.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct NewCollectionSeed {
    /// `col.crt`: 04:00 local time of the creation day (Anki's `v1_creation_date`).
    pub(crate) crt: TimestampSecs,
    /// Creation instant (`col.mod`, `col.scm`).
    pub(crate) now: TimestampMillis,
    /// `creationOffset`: UTC offset at `crt`, minutes west.
    pub(crate) creation_offset: i32,
    /// `localOffset`: UTC offset now, minutes west.
    pub(crate) local_offset: i32,
}

impl NewCollectionSeed {
    /// Reads now and the local offsets from `clock`.
    pub(crate) fn from_clock(clock: &dyn Clock) -> Self {
        let now = clock.now_millis();
        let local_offset = clock.local_offset_mins();
        let crt = v1_creation_date(now.as_secs(), local_offset);
        Self {
            crt,
            now,
            creation_offset: clock.local_offset_mins_at(crt),
            local_offset,
        }
    }
}

/// Anki's creation date: today's 04:00 local, or yesterday's if it is not 04:00 yet
/// (rslib `storage/sqlite.rs` `v1_creation_date`). Day counting (§4) compares calendar dates
/// of `crt` and now, so this must match Anki exactly, not just be "now".
pub(crate) fn v1_creation_date(now: TimestampSecs, mins_west: i32) -> TimestampSecs {
    const HOUR: i64 = 3_600;
    let offset_secs = i64::from(mins_west) * 60;
    let local = now.0 - offset_secs;
    let mut four_am = local.div_euclid(TimestampSecs::DAY) * TimestampSecs::DAY + 4 * HOUR;
    if local < four_am {
        four_am -= TimestampSecs::DAY;
    }
    TimestampSecs(four_am + offset_secs)
}

/// Config keys written on creation: Anki's schema-11 defaults (`schema11_config_as_string`)
/// plus `localOffset` and the owner decision `fsrs = true` for new collections.
fn initial_config(seed: &NewCollectionSeed) -> Vec<(&'static str, serde_json::Value)> {
    use serde_json::json;
    vec![
        ("activeDecks", json!([DeckId::DEFAULT.0])),
        ("curDeck", json!(DeckId::DEFAULT.0)),
        ("newSpread", json!(0)),
        ("collapseTime", json!(1200)),
        ("timeLim", json!(0)),
        ("estTimes", json!(true)),
        ("dueCounts", json!(true)),
        ("nextPos", json!(1)),
        ("sortType", json!("noteFld")),
        ("sortBackwards", json!(false)),
        ("addToCur", json!(true)),
        ("dayLearnFirst", json!(false)),
        ("schedVer", json!(2)),
        ("sched2021", json!(true)),
        ("creationOffset", json!(seed.creation_offset)),
        ("localOffset", json!(seed.local_offset)),
        ("fsrs", json!(true)),
    ]
}

impl SqliteStorage {
    /// Brings the schema up to date and, for a new database, seeds it — one transaction, so a
    /// failure leaves the file without a half-built collection. Returns true if created.
    pub(crate) fn upgrade_or_create(&self, clock: &dyn Clock) -> Result<bool> {
        self.upgrade_or_create_with(MIGRATIONS, clock)
    }

    /// `upgrade_or_create` with an explicit migration list (tests inject extra migrations).
    pub(crate) fn upgrade_or_create_with(
        &self,
        migrations: &[Migration],
        clock: &dyn Clock,
    ) -> Result<bool> {
        self.db()
            .execute_batch("BEGIN IMMEDIATE")
            .map_err(open_error)?;
        let upgraded = self.upgrade_in_trx(migrations, clock);
        if upgraded.is_err() {
            // The original error matters more than a failed rollback.
            let _ = self.rollback_trx();
            return upgraded;
        }
        self.db().execute_batch("COMMIT").map_err(open_error)?;
        upgraded
    }

    fn upgrade_in_trx(&self, migrations: &[Migration], clock: &dyn Clock) -> Result<bool> {
        // Only a database without any tables is a new collection. One that lost its `col` row
        // still holds the user's notes: refused below, never seeded over.
        let created = self.app_schema_version()? == 0;
        self.run_migrations(migrations, clock.now_millis())?;
        if created {
            // Only our own rows so far: a failure is the disk's, not damage.
            self.seed_new_collection(&NewCollectionSeed::from_clock(clock))
                .map_err(|err| with_reason(err, "unreadable"))?;
        }
        self.check_col_version()?;
        if !created {
            self.ensure_default_deck(clock.now_secs())?;
        }
        Ok(created)
    }

    /// Refuses a collection without its `col` row or with another Anki schema. Only reads.
    pub(super) fn check_col_version(&self) -> Result<()> {
        let ver: Option<i64> = self
            .db()
            .query_row("SELECT ver FROM col WHERE id = ?1", [COL_ID], |r| r.get(0))
            .optional()
            .map_err(open_error)?;
        let ver = ver.ok_or_else(|| AppError::db("the col row is missing"))?;
        if ver == i64::from(SCHEMA_VERSION) {
            return Ok(());
        }
        let err = AppError::db(format!(
            "unsupported collection version {ver} (expected {SCHEMA_VERSION})"
        ));
        Err(if ver > i64::from(SCHEMA_VERSION) {
            with_reason(err, "newer")
        } else {
            err
        })
    }

    /// Writes the `col` row, the Default deck (id 1), the Default preset (id 1) and the initial
    /// config. Stock note types are added by P02.06.
    fn seed_new_collection(&self, seed: &NewCollectionSeed) -> Result<()> {
        let empty = || Value::Text("{}".into());
        let col: Row = vec![
            Value::Integer(COL_ID),
            Value::Integer(seed.crt.0),
            Value::Integer(seed.now.0),
            Value::Integer(seed.now.0),
            Value::Integer(i64::from(SCHEMA_VERSION)),
            Value::Integer(0), // dty
            Value::Integer(0), // usn
            Value::Integer(0), // ls
            empty(),
            empty(),
            empty(),
            empty(),
            empty(),
        ];
        self.put_row(Table::Col, &col)?;

        // Anki's defaults: mtime 0 and usn 0, so any synced version of them wins.
        let common = serde_json::to_string(&DeckCommon::default())?;
        let kind = serde_json::to_string(&DeckKind::Normal(NormalDeck::default()))?;
        self.put_row(
            Table::Decks,
            &vec![
                Value::Integer(DeckId::DEFAULT.0),
                Value::Text(DEFAULT_NAME.into()),
                Value::Integer(0),
                Value::Integer(0),
                Value::Text(common),
                Value::Text(kind),
            ],
        )?;
        let preset = serde_json::to_string(&DeckConfigInner::default())?;
        self.put_row(
            Table::DeckConfig,
            &vec![
                Value::Integer(DeckConfigId::DEFAULT.0),
                Value::Text(DEFAULT_NAME.into()),
                Value::Integer(0),
                Value::Integer(0),
                Value::Text(preset),
            ],
        )?;

        let mtime = seed.now.as_secs().0;
        for (key, value) in initial_config(seed) {
            self.put_row(
                Table::Config,
                &vec![
                    Value::Text(key.into()),
                    Value::Integer(0),
                    Value::Integer(mtime),
                    Value::Text(value.to_string()),
                ],
            )?;
        }
        Ok(())
    }

    /// Re-creates the Default deck (id 1, ANALYSIS §3.7: it always exists) if it is missing,
    /// e.g. after an external edit. Named "Default" (with Anki's `+` suffix on a clash) and
    /// marked as a local change so sync sends it.
    pub(crate) fn ensure_default_deck(&self, now: TimestampSecs) -> Result<()> {
        let exists: bool = self
            .db()
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM decks WHERE id = ?1)",
                [DeckId::DEFAULT.0],
                |r| r.get(0),
            )
            .map_err(open_error)?;
        if exists {
            return Ok(());
        }
        let mut name = NativeDeckName(DEFAULT_NAME.into());
        while self.get_deck_id(&name)?.is_some() {
            name.0.push('+');
        }
        let deck = Deck {
            id: DeckId::DEFAULT,
            name: name.human_name(),
            mtime: now,
            usn: Usn::PENDING,
            common: DeckCommon::default(),
            kind: DeckKind::Normal(NormalDeck::default()),
        };
        self.put_deck(&name, &deck)
    }

    /// The `col` row (always present after `upgrade_or_create`).
    fn col_row(&self) -> Result<Row> {
        self.get_row(Table::Col, &[Value::Integer(COL_ID)])?
            .ok_or_else(|| AppError::db("the col row is missing"))
    }

    /// Client sync bookkeeping: sets `usn` (= last sync usn), `mod`, optionally `scm`, and `ls`
    /// on the `col` row, and nothing else.
    ///
    /// This is the one direct write that bypasses `col.transact` (owner-reviewed exception,
    /// OPEN_QUESTIONS "P13.06 exception"): every transaction ends by setting `col.mod = now`,
    /// which would undo copying the server's `mod`. No user data, nothing to undo.
    pub(crate) fn set_sync_client_state(
        &self,
        last_sync_usn: i32,
        modified: i64,
        schema_modified: Option<i64>,
        last_sync_millis: i64,
    ) -> Result<()> {
        self.db().execute(
            "UPDATE col SET usn = ?1, mod = ?2, scm = coalesce(?3, scm), ls = ?4 WHERE id = ?5",
            rusqlite::params![
                last_sync_usn,
                modified,
                schema_modified,
                last_sync_millis,
                COL_ID
            ],
        )?;
        Ok(())
    }

    fn col_int(&self, index: usize) -> Result<i64> {
        match self.col_row()?.get(index) {
            Some(Value::Integer(value)) => Ok(*value),
            _ => Err(AppError::db(format!(
                "col.{} is not an integer",
                Table::Col.columns().get(index).copied().unwrap_or("?")
            ))),
        }
    }

    fn set_col_int(&self, index: usize, value: i64) -> Result<()> {
        let mut row = self.col_row()?;
        match row.get_mut(index) {
            Some(slot) => *slot = Value::Integer(value),
            None => return Err(AppError::internal("col column index out of range")),
        }
        self.put_row(Table::Col, &row)?;
        Ok(())
    }

    /// `col.crt`.
    pub(crate) fn creation_stamp(&self) -> Result<TimestampSecs> {
        self.col_int(COL_CRT).map(TimestampSecs)
    }

    /// `col.scm`.
    pub(crate) fn schema_modified(&self) -> Result<TimestampMillis> {
        self.col_int(COL_SCM).map(TimestampMillis)
    }

    /// Sets `col.scm`.
    pub(crate) fn set_schema_modified(&self, stamp: TimestampMillis) -> Result<()> {
        self.set_col_int(COL_SCM, stamp.0)
    }

    /// `col.mod`.
    pub(crate) fn modified(&self) -> Result<TimestampMillis> {
        self.col_int(COL_MOD).map(TimestampMillis)
    }

    /// Sets `col.mod` (bumped by `transact` when an op changes data, P01.10; config ops, P01.03).
    pub(crate) fn set_modified(&self, stamp: TimestampMillis) -> Result<()> {
        self.set_col_int(COL_MOD, stamp.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::time::FixedClock;

    // 2024-01-01T00:00:00Z
    const JAN_1: i64 = 1_704_067_200;
    const HOUR: i64 = 3_600;

    /// Every table's rows, for before/after comparison.
    fn dump(storage: &SqliteStorage) -> Vec<(String, Vec<Vec<String>>)> {
        let db = storage.db();
        let names: Vec<String> = db
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        names
            .into_iter()
            .map(|name| {
                let mut stmt = db.prepare(&format!("SELECT * FROM \"{name}\"")).unwrap();
                let cols = stmt.column_count();
                let rows = stmt
                    .query_map([], |r| {
                        (0..cols)
                            .map(|i| r.get_ref(i).map(|v| format!("{v:?}")))
                            .collect::<rusqlite::Result<Vec<_>>>()
                    })
                    .unwrap()
                    .map(|r| r.unwrap())
                    .collect();
                (name, rows)
            })
            .collect()
    }

    // P13.06 exception: the direct write touches only usn, mod, scm and ls of the col row.
    #[test]
    fn set_sync_client_state_only_touches_the_sync_columns() {
        let storage = SqliteStorage::open_in_memory().unwrap();
        storage
            .upgrade_or_create(&FixedClock::new(TimestampMillis(JAN_1 * 1000)))
            .unwrap();
        let before = dump(&storage);
        storage.set_sync_client_state(7, 1234, None, 5678).unwrap();
        let after = dump(&storage);
        assert_ne!(before, after);
        let columns = Table::Col.columns();
        for ((name, b), (_, a)) in before.iter().zip(&after) {
            if name != "col" {
                assert_eq!(b, a, "table {name} changed");
                continue;
            }
            for (idx, column) in columns.iter().enumerate() {
                let (bv, av) = (&b[0][idx], &a[0][idx]);
                if ["usn", "mod", "ls"].contains(column) {
                    assert_ne!(bv, av, "col.{column} should change");
                } else {
                    assert_eq!(bv, av, "col.{column} must not change");
                }
            }
        }
        // `scm` is only written when given.
        storage
            .set_sync_client_state(7, 1234, Some(99), 5678)
            .unwrap();
        assert_eq!(storage.col_int(COL_SCM).unwrap(), 99);
        assert_eq!(storage.col_int(COL_MOD).unwrap(), 1234);
    }

    // ANALYSIS §4: day counting uses crt's calendar date, so crt follows Anki's 04:00 rule.
    #[test]
    fn creation_date_is_four_am_local_of_the_creation_day() {
        // UTC, 10:00 → same day 04:00.
        assert_eq!(
            v1_creation_date(TimestampSecs(JAN_1 + 10 * HOUR), 0),
            TimestampSecs(JAN_1 + 4 * HOUR)
        );
        // UTC, 03:00 → previous day 04:00.
        assert_eq!(
            v1_creation_date(TimestampSecs(JAN_1 + 3 * HOUR), 0),
            TimestampSecs(JAN_1 - 20 * HOUR)
        );
        // Exactly 04:00 counts as today.
        assert_eq!(
            v1_creation_date(TimestampSecs(JAN_1 + 4 * HOUR), 0),
            TimestampSecs(JAN_1 + 4 * HOUR)
        );
        // UTC+2 (120 min east = -120 west): 01:30Z is 03:30 local → previous day 04:00 local
        // = 02:00Z on Dec 31.
        assert_eq!(
            v1_creation_date(TimestampSecs(JAN_1 + 90 * 60), -120),
            TimestampSecs(JAN_1 - 22 * HOUR)
        );
        // UTC−5 (300 west): 2024-01-01T12:00Z is 07:00 local → 04:00 local = 09:00Z.
        assert_eq!(
            v1_creation_date(TimestampSecs(JAN_1 + 12 * HOUR), 300),
            TimestampSecs(JAN_1 + 9 * HOUR)
        );
    }

    #[test]
    fn seed_takes_offsets_from_the_clock() {
        let clock = FixedClock::with_offset(TimestampSecs(JAN_1 + 12 * HOUR).as_millis(), 300);
        let seed = NewCollectionSeed::from_clock(&clock);
        assert_eq!(seed.now, TimestampMillis((JAN_1 + 12 * HOUR) * 1000));
        assert_eq!(seed.crt, TimestampSecs(JAN_1 + 9 * HOUR));
        assert_eq!(seed.creation_offset, 300);
        assert_eq!(seed.local_offset, 300);
    }
}
