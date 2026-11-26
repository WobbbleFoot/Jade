//! Durability tests for the storage layer (gate G3 runs every `data_safety` test).
//! ADR-0002 (schema mirror + app_meta), ADR-0008 (WAL, checkpoint on close), ANALYSIS §3.1.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use rusqlite::types::Value;

use super::migrations::{MIGRATIONS, Migration, VERSION_KEY};
use super::rows::Table;
use super::{APP_SCHEMA_VERSION, SqliteStorage};
use crate::collection::{Collection, CollectionBuilder};
use crate::deckconfig::DeckConfigInner;
use crate::decks::{DeckCommon, DeckKind, NormalDeck};
use crate::error::AppErrorKind;
use crate::time::{Clock, FixedClock, TimestampMillis, TimestampSecs};

// 2024-03-10T15:30:00Z
const NOW: i64 = 1_710_084_600;

/// A unique, self-deleting directory under the system temp dir.
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir =
            std::env::temp_dir().join(format!("athena-core-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn open(path: &Path, clock: &FixedClock) -> Collection {
    CollectionBuilder::new(path)
        .clock(Arc::new(clock.clone()))
        .build()
        .unwrap()
}

fn text(storage: &SqliteStorage, sql: &str) -> String {
    storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

fn int(storage: &SqliteStorage, sql: &str) -> i64 {
    storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

fn config_json(storage: &SqliteStorage, key: &str) -> serde_json::Value {
    let raw: String = storage
        .db()
        .query_row("SELECT val FROM config WHERE KEY = ?1", [key], |r| r.get(0))
        .unwrap();
    serde_json::from_str(&raw).unwrap()
}

/// `sqlite_master` minus app_meta, as comparable text.
fn schema_snapshot(storage: &SqliteStorage) -> Vec<(String, String, Option<String>)> {
    let mut stmt = storage
        .db()
        .prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name")
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap()
}

// ANALYSIS §3.1 + ADR-0002: a new collection is schema 18 with the Default deck and preset.
#[test]
fn new_collection_has_col_row_default_deck_preset_and_config() {
    let clock = FixedClock::with_offset(TimestampSecs(NOW).as_millis(), -60);
    let col = Collection::new_in_memory(clock).unwrap();
    let s = &col.storage;

    assert_eq!(int(s, "SELECT count(*) FROM col"), 1);
    assert_eq!(int(s, "SELECT id FROM col"), 1);
    assert_eq!(int(s, "SELECT ver FROM col"), 18);
    assert_eq!(int(s, "SELECT dty + usn + ls FROM col"), 0);
    for column in ["conf", "models", "decks", "dconf", "tags"] {
        assert_eq!(text(s, &format!("SELECT {column} FROM col")), "{}");
    }
    // crt: 04:00 local (UTC+1) of the creation day = 03:00Z; scm/mod: the creation instant.
    let crt = TimestampSecs(1_710_039_600); // 2024-03-10T03:00:00Z
    assert_eq!(col.creation_stamp().unwrap(), crt);
    assert_eq!(col.schema_modified().unwrap(), TimestampMillis(NOW * 1000));
    assert_eq!(col.modified().unwrap(), TimestampMillis(NOW * 1000));

    // Default deck: id 1, JSON blobs per ADR-0002.
    assert_eq!(text(s, "SELECT name FROM decks WHERE id = 1"), "Default");
    assert_eq!(int(s, "SELECT count(*) FROM decks"), 1);
    let common: DeckCommon =
        serde_json::from_str(&text(s, "SELECT common FROM decks WHERE id = 1")).unwrap();
    assert_eq!(common, DeckCommon::default());
    let kind: DeckKind =
        serde_json::from_str(&text(s, "SELECT kind FROM decks WHERE id = 1")).unwrap();
    assert_eq!(kind, DeckKind::Normal(NormalDeck::default()));

    // Default preset: id 1, every option at its ANALYSIS §3.6 default.
    assert_eq!(
        text(s, "SELECT name FROM deck_config WHERE id = 1"),
        "Default"
    );
    let inner: DeckConfigInner =
        serde_json::from_str(&text(s, "SELECT config FROM deck_config WHERE id = 1")).unwrap();
    assert_eq!(inner, DeckConfigInner::default());

    // Config: offsets in minutes west (ANALYSIS §3.5), schema-11 defaults.
    assert_eq!(config_json(s, "creationOffset"), serde_json::json!(-60));
    assert_eq!(config_json(s, "localOffset"), serde_json::json!(-60));
    assert_eq!(config_json(s, "curDeck"), serde_json::json!(1));
    assert_eq!(config_json(s, "nextPos"), serde_json::json!(1));
    assert_eq!(config_json(s, "collapseTime"), serde_json::json!(1200));
    assert_eq!(config_json(s, "schedVer"), serde_json::json!(2));
    assert_eq!(config_json(s, "sched2021"), serde_json::json!(true));
    assert_eq!(config_json(s, "fsrs"), serde_json::json!(true));
    assert_eq!(int(s, "SELECT count(*) FROM config WHERE usn != 0"), 0);
    // The six stock note types (P02.06, ANALYSIS §11.4).
    assert_eq!(int(s, "SELECT count(*) FROM notetypes"), 6);

    // Our bookkeeping.
    assert_eq!(
        s.get_meta(VERSION_KEY).unwrap(),
        Some(APP_SCHEMA_VERSION.to_string())
    );
    assert_eq!(
        s.get_meta("migration:0001_initial").unwrap(),
        Some((NOW * 1000).to_string())
    );
}

// ANALYSIS §3.1: every table and the listed indices exist.
#[test]
fn schema_has_every_table_and_index() {
    let col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let s = &col.storage;
    let exists = |kind: &str, name: &str| -> bool {
        s.db()
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = ?1 AND name = ?2)",
                [kind, name],
                |r| r.get(0),
            )
            .unwrap()
    };
    for table in Table::ALL {
        assert!(exists("table", table.name()), "table {}", table.name());
    }
    assert!(exists("table", "app_meta"));
    for index in [
        "ix_notes_usn",
        "ix_cards_usn",
        "ix_revlog_usn",
        "ix_cards_nid",
        "ix_cards_sched",
        "ix_revlog_cid",
        "ix_notes_csum",
        "idx_graves_pending",
        "idx_fields_name_ntid",
        "idx_templates_name_ntid",
        "idx_templates_usn",
        "idx_notetypes_name",
        "idx_notetypes_usn",
        "idx_decks_name",
        "idx_notes_mid",
        "idx_cards_odid",
    ] {
        assert!(exists("index", index), "index {index}");
    }
    // The scheduling index covers (did, queue, due) in that order.
    let mut stmt = s
        .db()
        .prepare("SELECT name FROM pragma_index_info('ix_cards_sched') ORDER BY seqno")
        .unwrap();
    let columns: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap();
    assert_eq!(columns, ["did", "queue", "due"]);
}

// P01.02 "Done when": create → close → open round-trip keeps everything and does not reseed.
#[test]
fn create_close_open_round_trip_preserves_data() {
    let dir = TempDir::new("roundtrip");
    let path = dir.path("collection.db");
    let clock = FixedClock::with_offset(TimestampSecs(NOW).as_millis(), 300);

    let col = open(&path, &clock);
    let crt = col.creation_stamp().unwrap();
    col.storage
        .put_row(
            Table::Config,
            &vec![
                Value::Text("rollover".into()),
                Value::Integer(-1),
                Value::Integer(NOW),
                Value::Text("2".into()),
            ],
        )
        .unwrap();
    let before = schema_snapshot(&col.storage);
    col.close(false).unwrap();
    assert!(path.exists());

    // Reopen days later in another time zone: nothing is re-created or overwritten.
    clock.advance_days(3);
    clock.set_offset_mins(-540);
    let col = open(&path, &clock);
    assert_eq!(col.creation_stamp().unwrap(), crt);
    assert_eq!(col.modified().unwrap(), TimestampMillis(NOW * 1000));
    assert_eq!(config_json(&col.storage, "rollover"), serde_json::json!(2));
    assert_eq!(
        config_json(&col.storage, "creationOffset"),
        serde_json::json!(300)
    );
    assert_eq!(int(&col.storage, "SELECT count(*) FROM decks"), 1);
    assert_eq!(int(&col.storage, "SELECT count(*) FROM deck_config"), 1);
    assert_eq!(schema_snapshot(&col.storage), before);
    assert_eq!(col.paths().collection, path);
    col.close(false).unwrap();
}

// ADR-0008: the file connection runs in WAL mode with the session pragmas.
#[test]
fn file_connection_uses_wal_and_session_pragmas() {
    let dir = TempDir::new("pragmas");
    let col = open(&dir.path("collection.db"), &FixedClock::at_secs(NOW));
    let s = &col.storage;
    assert_eq!(text(s, "PRAGMA journal_mode"), "wal");
    assert_eq!(int(s, "PRAGMA synchronous"), 1); // NORMAL
    assert_eq!(int(s, "PRAGMA foreign_keys"), 1);
    assert_eq!(int(s, "PRAGMA temp_store"), 2); // MEMORY
    assert_eq!(int(s, "PRAGMA cache_size"), -40 * 1024);
    col.close(false).unwrap();
}

// ADR-0008: close runs a FULL checkpoint, leaving the main file complete on its own.
#[test]
fn close_checkpoints_the_wal_into_the_main_file() {
    let dir = TempDir::new("checkpoint");
    let path = dir.path("collection.db");
    let col = open(&path, &FixedClock::at_secs(NOW));
    col.close(false).unwrap();
    let wal = dir.path("collection.db-wal");
    assert!(
        !wal.exists() || std::fs::metadata(&wal).unwrap().len() == 0,
        "WAL left behind after close"
    );
    // Copy only the main file: it must be a complete collection.
    let copy = dir.path("copy.db");
    std::fs::copy(&path, &copy).unwrap();
    let col = open(&copy, &FixedClock::at_secs(NOW + 60));
    assert_eq!(int(&col.storage, "SELECT ver FROM col"), 18);
    assert_eq!(int(&col.storage, "SELECT count(*) FROM decks"), 1);
}

// Migration idempotence: re-running the runner on an up-to-date database changes nothing.
#[test]
fn migrations_are_idempotent() {
    let clock = FixedClock::at_secs(NOW);
    let storage = SqliteStorage::open_in_memory().unwrap();
    assert!(storage.upgrade_or_create(&clock).unwrap());
    let before = schema_snapshot(&storage);
    clock.advance_secs(10);
    assert!(!storage.upgrade_or_create(&clock).unwrap());
    let applied = storage
        .in_trx(|s| s.run_migrations(MIGRATIONS, clock.now_millis()))
        .unwrap();
    assert_eq!(applied, 0);
    assert_eq!(schema_snapshot(&storage), before);
    assert_eq!(storage.app_schema_version().unwrap(), APP_SCHEMA_VERSION);
    // History keeps the original application time.
    assert_eq!(
        storage.get_meta("migration:0001_initial").unwrap(),
        Some((NOW * 1000).to_string())
    );
}

// Reopening a file twice is idempotent too (the real-world path).
#[test]
fn reopening_a_file_repeatedly_is_idempotent() {
    let dir = TempDir::new("reopen");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    open(&path, &clock).close(false).unwrap();
    let first = {
        let col = open(&path, &clock);
        let snapshot = schema_snapshot(&col.storage);
        col.close(false).unwrap();
        snapshot
    };
    let col = open(&path, &clock);
    assert_eq!(schema_snapshot(&col.storage), first);
    assert_eq!(int(&col.storage, "SELECT count(*) FROM col"), 1);
}

// The runner applies only newer migrations, in order, and records each.
#[test]
fn pending_migrations_apply_in_order_on_open() {
    const EXTRA: &[Migration] = &[
        MIGRATIONS[0],
        MIGRATIONS[1],
        Migration {
            version: 3,
            name: "0003_test_a",
            sql: "CREATE TABLE test_a (x integer)",
        },
        Migration {
            version: 4,
            name: "0004_test_b",
            sql: "INSERT INTO test_a VALUES (3)",
        },
    ];
    let clock = FixedClock::at_secs(NOW);
    let storage = SqliteStorage::open_in_memory().unwrap();
    storage.upgrade_or_create(&clock).unwrap();
    clock.advance_secs(5);
    assert!(!storage.upgrade_or_create_with(EXTRA, &clock).unwrap());
    assert_eq!(storage.app_schema_version().unwrap(), 4);
    assert_eq!(int(&storage, "SELECT x FROM test_a"), 3);
    assert_eq!(
        storage.get_meta("migration:0003_test_a").unwrap(),
        Some(((NOW + 5) * 1000).to_string())
    );
    // Running again applies nothing (the INSERT would otherwise duplicate).
    storage.upgrade_or_create_with(EXTRA, &clock).unwrap();
    assert_eq!(int(&storage, "SELECT count(*) FROM test_a"), 1);
}

// A failing migration rolls back completely: version, tables and data stay as before.
#[test]
fn failing_migration_rolls_back_everything() {
    const BROKEN: &[Migration] = &[
        MIGRATIONS[0],
        MIGRATIONS[1],
        Migration {
            version: 3,
            name: "0003_broken",
            sql: "CREATE TABLE half_done (x integer); THIS IS NOT SQL;",
        },
    ];
    let clock = FixedClock::at_secs(NOW);
    let storage = SqliteStorage::open_in_memory().unwrap();
    storage.upgrade_or_create(&clock).unwrap();
    let before = schema_snapshot(&storage);
    let err = storage.upgrade_or_create_with(BROKEN, &clock).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Db);
    assert_eq!(storage.app_schema_version().unwrap(), 2);
    assert_eq!(schema_snapshot(&storage), before);
    assert!(storage.db().is_autocommit(), "transaction left open");
}

// A failure while creating leaves no half-built collection behind.
#[test]
fn failed_creation_leaves_an_empty_database() {
    const BROKEN: &[Migration] = &[Migration {
        version: 1,
        name: "0001_broken",
        sql: "CREATE TABLE col (id integer); NOT SQL;",
    }];
    let storage = SqliteStorage::open_in_memory().unwrap();
    assert!(
        storage
            .upgrade_or_create_with(BROKEN, &FixedClock::at_secs(NOW))
            .is_err()
    );
    assert!(schema_snapshot(&storage).is_empty());
}

// A collection written by a newer app version is refused rather than misread.
#[test]
fn newer_schema_version_is_refused() {
    let dir = TempDir::new("newer");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let col = open(&path, &clock);
    col.storage
        .db()
        .execute(
            "UPDATE app_meta SET value = ?1 WHERE key = ?2",
            [
                (APP_SCHEMA_VERSION + 1).to_string(),
                VERSION_KEY.to_string(),
            ],
        )
        .unwrap();
    col.close(false).unwrap();
    let err = CollectionBuilder::new(&path)
        .clock(Arc::new(clock))
        .build()
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Db);
    assert!(err.message.contains("newer"), "{}", err.message);
}

// A foreign SQLite file (e.g. an Anki collection) is not silently migrated.
#[test]
fn foreign_sqlite_file_is_refused_untouched() {
    let dir = TempDir::new("foreign");
    let path = dir.path("collection.anki2");
    {
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch("CREATE TABLE col (id integer primary key, ver integer)")
            .unwrap();
    }
    let err = CollectionBuilder::new(&path)
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .build()
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Db);
    let db = rusqlite::Connection::open(&path).unwrap();
    let has_meta: bool = db
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE name = 'app_meta')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(!has_meta, "a refused file must not be modified");
}

// A collection whose col.ver is not 18 is refused.
#[test]
fn unexpected_col_version_is_refused() {
    let dir = TempDir::new("ver");
    let path = dir.path("collection.db");
    let col = open(&path, &FixedClock::at_secs(NOW));
    col.storage
        .db()
        .execute("UPDATE col SET ver = 11", [])
        .unwrap();
    col.close(false).unwrap();
    let err = CollectionBuilder::new(&path)
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .build()
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Db);
}

// The unicase collation is registered on every connection, including reopened files, so
// unicase-unique indices keep working after a restart (ANALYSIS §3.1, 'Ä' = 'ä').
#[test]
fn collation_works_after_reopen() {
    let dir = TempDir::new("collation");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let col = open(&path, &clock);
    col.storage
        .db()
        .execute(
            "INSERT INTO decks VALUES (2, 'Ärger', 0, 0, '{}', '{}')",
            [],
        )
        .unwrap();
    col.close(false).unwrap();
    let col = open(&path, &clock);
    let found = int(&col.storage, "SELECT id FROM decks WHERE name = 'ärger'");
    assert_eq!(found, 2);
    let err = col
        .storage
        .db()
        .execute(
            "INSERT INTO decks VALUES (3, 'äRGER', 0, 0, '{}', '{}')",
            [],
        )
        .unwrap_err();
    assert_eq!(
        crate::error::AppError::from(err).kind,
        AppErrorKind::Conflict
    );
}

#[test]
fn set_schema_modified_uses_the_clock_and_persists() {
    let dir = TempDir::new("scm");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let mut col = open(&path, &clock);
    clock.advance_secs(42);
    col.set_schema_modified().unwrap();
    assert_eq!(
        col.schema_modified().unwrap(),
        TimestampMillis((NOW + 42) * 1000)
    );
    // Only scm changes; mod is transact's job (P01.10).
    assert_eq!(col.modified().unwrap(), TimestampMillis(NOW * 1000));
    col.close(false).unwrap();
    let col = open(&path, &clock);
    assert_eq!(
        col.schema_modified().unwrap(),
        TimestampMillis((NOW + 42) * 1000)
    );
}

#[test]
fn close_with_downgrade_is_deferred_to_export() {
    let col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let err = col.close(true).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotImplemented);
    assert_eq!(err.details, Some(serde_json::json!({ "step": "P08.04" })));
}

#[test]
fn in_memory_collection_is_independent_and_fuzz_off() {
    let a = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let b = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    a.storage
        .db()
        .execute(
            "INSERT INTO decks VALUES (5, 'Only A', 0, 0, '{}', '{}')",
            [],
        )
        .unwrap();
    assert_eq!(int(&b.storage, "SELECT count(*) FROM decks"), 1);
    assert_eq!(a.fuzz_mode(), crate::scheduler::fuzz::FuzzMode::Off);
    a.close(false).unwrap();
}

// Opening a path in a missing directory fails cleanly instead of panicking.
#[test]
fn opening_in_a_missing_directory_is_an_error() {
    let dir = TempDir::new("missing");
    let result = CollectionBuilder::new(dir.path("no/such/dir/collection.db"))
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .build();
    assert!(result.is_err());
}

// Config writes (P01.03) are durable: values and removals survive a reopen.
#[test]
fn config_writes_survive_reopening_a_file() {
    use crate::config::{BoolKey, ConfigKey};
    let dir = TempDir::new("config");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let mut col = open(&path, &clock);
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    col.set_config(ConfigKey::Rollover, &7u8).unwrap();
    col.set_config_json("savedSearches", serde_json::json!({"a": "b"}))
        .unwrap();
    col.remove_config("savedSearches").unwrap();
    col.close(false).unwrap();

    let col = open(&path, &clock);
    assert!(col.get_bool(BoolKey::LoadBalancerEnabled).unwrap());
    assert_eq!(col.rollover_hour().unwrap(), 7);
    assert_eq!(col.get_config_json("savedSearches").unwrap(), None);
    assert_eq!(
        int(
            &col.storage,
            "SELECT usn FROM config WHERE KEY = 'rollover'"
        ),
        -1
    );
    col.close(false).unwrap();
}

// Deck writes (P01.04) are durable: names (native `\x1f` form), children and graves survive a
// reopen. ANALYSIS §3.7.
#[test]
fn deck_ops_survive_reopening_a_file() {
    use crate::decks::RemoveDeckCards;
    use crate::ids::DeckId;
    let dir = TempDir::new("decks");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let mut col = open(&path, &clock);
    let leaf = col.add_deck("Lang::Spanish::Verbs").unwrap().output;
    let gone = col.add_deck("Scratch").unwrap().output;
    col.rename_deck(leaf, "Irregular").unwrap();
    col.remove_decks(&[gone], RemoveDeckCards::Delete).unwrap();
    col.close(false).unwrap();

    let col = open(&path, &clock);
    let names: Vec<String> = col
        .get_all_decks()
        .unwrap()
        .into_iter()
        .map(|d| d.name)
        .collect();
    assert_eq!(names, ["Default", "Irregular", "Lang", "Lang::Spanish"]);
    assert_eq!(
        text(
            &col.storage,
            "SELECT name FROM decks WHERE instr(name, char(31)) > 0"
        ),
        "Lang\x1fSpanish"
    );
    assert_eq!(
        int(
            &col.storage,
            &format!("SELECT usn FROM graves WHERE type = 2 AND oid = {}", gone.0)
        ),
        -1
    );
    assert!(col.get_deck(DeckId::DEFAULT).unwrap().is_some());
    col.close(false).unwrap();
}

// ANALYSIS §3.7: deck id 1 always exists. If it went missing (external edit), opening the
// collection re-creates it, renamed with `+` if its name is taken, as a pending local change.
#[test]
fn missing_default_deck_is_recreated_on_open() {
    use crate::ids::{DeckId, Usn};
    let dir = TempDir::new("default-deck");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let col = open(&path, &clock);
    let common = serde_json::to_string(&DeckCommon::default()).unwrap();
    let kind = serde_json::to_string(&DeckKind::Normal(NormalDeck::default())).unwrap();
    col.storage.db().execute("DELETE FROM decks", []).unwrap();
    col.storage
        .db()
        .execute(
            "INSERT INTO decks VALUES (7, 'default', 0, 0, ?1, ?2)",
            [common, kind],
        )
        .unwrap();
    col.close(false).unwrap();

    clock.advance_secs(60);
    let col = open(&path, &clock);
    let deck = col.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    assert_eq!(deck.name, "Default+");
    assert_eq!(deck.usn, Usn::PENDING);
    assert_eq!(deck.mtime, TimestampSecs(NOW + 60));
    assert_eq!(deck.common, DeckCommon::default());
    assert_eq!(deck.kind, DeckKind::Normal(NormalDeck::default()));
    // The other deck row is untouched.
    assert_eq!(
        text(&col.storage, "SELECT name FROM decks WHERE id = 7"),
        "default"
    );
    col.close(false).unwrap();
}

// ANALYSIS §11.1–11.3: a note type saved across notetypes/fields/templates survives reopening
// byte-for-byte, an edit rewrites its rows coherently, and a rolled-back add leaves no rows.
#[test]
fn notetypes_survive_reopening_a_file() {
    use crate::notetype::{CardTemplate, NoteField, Notetype};
    let dir = TempDir::new("notetypes");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let mut col = open(&path, &clock);
    let mut nt = Notetype {
        name: "Vocab".into(),
        fields: ["Word", "Meaning", "Notes"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![CardTemplate {
            name: "Recognition".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    nt.config.css = ".card { color: red }".into();
    nt.templates[0].config.q_format = "{{Word}}".into();
    col.storage.begin_trx().unwrap();
    col.add_notetype_inner(&mut nt).unwrap();
    col.storage.commit_trx().unwrap();

    let mut edited = nt.clone();
    edited.fields.remove(2);
    edited.fields.swap(0, 1);
    col.storage.begin_trx().unwrap();
    col.update_notetype_inner(&edited).unwrap();
    col.storage.commit_trx().unwrap();
    let expected = col.get_notetype(nt.id).unwrap().unwrap();

    let mut lost = nt.clone();
    lost.id = crate::ids::NotetypeId(0);
    lost.name = "Rolled back".into();
    col.storage.begin_trx().unwrap();
    col.add_notetype_inner(&mut lost).unwrap();
    col.storage.rollback_trx().unwrap();
    col.close(false).unwrap();

    let col = open(&path, &clock);
    let loaded = col.get_notetype(nt.id).unwrap().unwrap();
    assert_eq!(loaded, expected);
    let fields: Vec<&str> = loaded.fields.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(fields, ["Meaning", "Word"]);
    // 1 + the six stock note types (P02.06): 2 + 2 + 3 + 2 + 2 + 5 stock fields.
    assert_eq!(int(&col.storage, "SELECT count() FROM notetypes"), 7);
    assert_eq!(int(&col.storage, "SELECT count() FROM fields"), 2 + 16);
    assert!(col.get_notetype_by_name("rolled back").unwrap().is_none());
    col.close(false).unwrap();
}

// ANALYSIS §3.2–3.3: notes and cards survive reopening a file field-for-field (numeric `sfld`
// read back as text, padded tags, `CardData` JSON), and a rolled-back add leaves no rows.
#[test]
fn notes_and_cards_survive_reopening_a_file() {
    use crate::cards::{Card, CardData, CardQueue, CardType};
    use crate::ids::DeckId;
    use crate::notes::Note;
    use crate::notetype::{CardTemplate, NoteField, Notetype};
    let dir = TempDir::new("notes-cards");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let mut col = open(&path, &clock);
    let mut nt = Notetype {
        name: "Basic".into(),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.storage.begin_trx().unwrap();
    col.add_notetype_inner(&mut nt).unwrap();
    let mut note = Note {
        notetype_id: nt.id,
        fields: vec!["42".into(), "<b>今日</b>\nback".into()],
        tags: vec!["leech".into(), "a::b".into()],
        ..Note::default()
    };
    col.add_note_only(&mut note).unwrap();
    let mut card = Card {
        note_id: note.id,
        deck_id: DeckId(1),
        ctype: CardType::Relearn,
        queue: CardQueue::Learn,
        due: 1_710_090_000,
        remaining_steps: 1001,
        data: CardData::from_json(r#"{"pos":3,"s":1.5,"d":9.25,"cd":"{}"}"#),
        ..Card::default()
    };
    col.add_card(&mut card).unwrap();
    col.storage.commit_trx().unwrap();

    let mut lost = note.clone();
    lost.id = crate::ids::NoteId(0);
    col.storage.begin_trx().unwrap();
    col.add_note_only(&mut lost).unwrap();
    col.storage.rollback_trx().unwrap();
    col.close(false).unwrap();

    let col = open(&path, &clock);
    let loaded = col.get_note(note.id).unwrap().unwrap();
    assert_eq!(loaded, note);
    assert_eq!(loaded.sort_field.as_deref(), Some("42"));
    assert_eq!(col.get_cards_of_note(note.id).unwrap(), [card]);
    assert_eq!(int(&col.storage, "SELECT count() FROM notes"), 1);
    assert_eq!(text(&col.storage, "SELECT tags FROM notes"), " leech a::b ");
    col.close(false).unwrap();
}

// ANALYSIS §3.4 / §2: revlog rows and graves survive reopening a file; a rolled-back answer or
// deletion leaves neither behind, and a new session never reuses a stored revlog id.
#[test]
fn revlog_and_graves_survive_reopening_a_file() {
    use crate::cards::Card;
    use crate::ids::{CardId, DeckId, NoteId};
    use crate::revlog::{RevlogEntry, RevlogReviewKind};
    let dir = TempDir::new("revlog-graves");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let mut col = open(&path, &clock);
    for id in [11, 12] {
        col.storage
            .put_card(&Card {
                id: CardId(id),
                note_id: NoteId(1),
                deck_id: DeckId(1),
                ..Card::default()
            })
            .unwrap();
    }
    let mut review = RevlogEntry {
        card_id: CardId(11),
        button_chosen: 3,
        interval: 12,
        last_interval: -600,
        ease_factor: 2650,
        taken_millis: 8_250,
        review_kind: RevlogReviewKind::Relearning,
        ..RevlogEntry::default()
    };
    col.storage.begin_trx().unwrap();
    col.add_revlog_entry(&mut review).unwrap();
    col.remove_cards(&[CardId(12)]).unwrap();
    col.storage.commit_trx().unwrap();

    col.storage.begin_trx().unwrap();
    col.add_revlog_entry(&mut RevlogEntry {
        card_id: CardId(11),
        ..RevlogEntry::default()
    })
    .unwrap();
    col.remove_cards(&[CardId(11)]).unwrap();
    col.storage.rollback_trx().unwrap();
    col.close(false).unwrap();

    let mut col = open(&path, &clock);
    assert_eq!(
        col.get_revlog_for_card(CardId(11)).unwrap(),
        [review.clone()]
    );
    assert_eq!(int(&col.storage, "SELECT count() FROM revlog"), 1);
    assert_eq!(int(&col.storage, "SELECT count() FROM cards"), 1);
    assert_eq!(
        int(
            &col.storage,
            "SELECT count() FROM graves WHERE oid = 12 AND type = 0 AND usn = -1"
        ),
        1
    );
    assert_eq!(int(&col.storage, "SELECT count() FROM graves"), 1);

    // Same clock in a new session: the generator starts fresh but the table check skips the id.
    let mut next = RevlogEntry {
        card_id: CardId(11),
        ..RevlogEntry::default()
    };
    col.storage.begin_trx().unwrap();
    col.add_revlog_entry(&mut next).unwrap();
    col.storage.commit_trx().unwrap();
    assert_eq!(next.id.0, review.id.0 + 1);
    col.close(false).unwrap();
}

#[test]
fn tag_ops_survive_reopening_a_file() {
    use crate::ids::{NoteId, NotetypeId, Usn};
    use crate::notes::Note;
    let dir = TempDir::new("tags");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let mut col = open(&path, &clock);
    col.storage
        .put_note(&Note {
            id: NoteId(1),
            guid: "g".into(),
            notetype_id: NotetypeId(1),
            mtime: TimestampSecs(100),
            usn: Usn(0),
            tags: vec!["Lang::DE".into(), "marked".into()],
            fields: vec!["f".into()],
            sort_field: Some("f".into()),
            checksum: Some(0),
        })
        .unwrap();
    col.storage.begin_trx().unwrap();
    col.register_tags(&["Lang::DE".into(), "marked".into(), "stale".into()])
        .unwrap();
    col.storage.commit_trx().unwrap();
    col.rename_tag("lang", "Sprache").unwrap();
    col.set_tag_collapsed("sprache::de", true).unwrap();
    col.clear_unused_tags().unwrap();
    col.close(false).unwrap();

    let col = open(&path, &clock);
    let note = col.storage.get_note(NoteId(1)).unwrap().unwrap();
    assert_eq!(note.tags, ["Sprache::DE", "marked"]);
    assert_eq!(
        text(&col.storage, "SELECT tags FROM notes WHERE id = 1"),
        " Sprache::DE marked "
    );
    let tags: Vec<(String, bool)> = col
        .all_tags()
        .unwrap()
        .into_iter()
        .map(|t| (t.name, t.collapsed))
        .collect();
    assert_eq!(
        tags,
        [
            ("marked".to_owned(), false),
            ("Sprache::DE".to_owned(), true)
        ]
    );
    col.close(false).unwrap();
}

/// All rows of the given tables, in key order (round-trip comparisons).
fn table_rows(storage: &SqliteStorage, tables: &[Table]) -> Vec<Vec<Value>> {
    let mut out = Vec::new();
    for table in tables {
        let width = table.columns().len();
        let order = if table.key_len() == 2 { "1, 2" } else { "1" };
        let mut stmt = storage
            .db()
            .prepare(&format!("SELECT * FROM {} ORDER BY {order}", table.name()))
            .unwrap();
        let rows = stmt
            .query_map([], |r| (0..width).map(|i| r.get::<_, Value>(i)).collect())
            .unwrap()
            .collect::<rusqlite::Result<Vec<Vec<Value>>>>()
            .unwrap();
        out.extend(rows);
    }
    out
}

// P01.10 / ANALYSIS §21: undo and redo are committed transactions. After closing and reopening a
// file, an undone op stays undone and a redone op stays redone, byte-for-byte; `col.scm` bumped
// by preset removal comes back too.
#[test]
fn undo_and_redo_survive_reopening_a_file() {
    let dir = TempDir::new("undo");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let tables = [
        Table::Decks,
        Table::DeckConfig,
        Table::Config,
        Table::Graves,
    ];
    let mut col = open(&path, &clock);
    let preset = col.add_deck_config("Fast", None).unwrap().output;
    col.add_deck("Kept").unwrap();
    col.close(false).unwrap();

    let mut col = open(&path, &clock);
    let before = table_rows(&col.storage, &tables);
    let scm = col.schema_modified().unwrap();
    clock.advance_secs(60);
    col.add_deck("Lang::Spanish").unwrap();
    col.remove_deck_config(preset).unwrap();
    let after = table_rows(&col.storage, &tables);
    let scm_after = col.schema_modified().unwrap();
    assert!(scm_after > scm);
    col.undo().unwrap();
    col.undo().unwrap();
    col.close(false).unwrap();

    let mut col = open(&path, &clock);
    assert_eq!(table_rows(&col.storage, &tables), before);
    assert_eq!(col.schema_modified().unwrap(), scm);
    // The undo history is per session: a reopened collection starts empty.
    assert!(col.undo().is_err());
    col.add_deck("Lang::Spanish").unwrap();
    col.remove_deck_config(preset).unwrap();
    col.undo().unwrap();
    col.undo().unwrap();
    col.redo().unwrap();
    col.redo().unwrap();
    col.close(false).unwrap();

    let col = open(&path, &clock);
    assert_eq!(table_rows(&col.storage, &tables), after);
    assert_eq!(col.schema_modified().unwrap(), scm_after);
    col.close(false).unwrap();
}

// P01.10: a failing op leaves the file exactly as it was, including `col.mod`.
#[test]
fn failed_op_leaves_the_file_untouched_after_reopen() {
    use crate::error::AppError;
    use crate::ops::Op;
    let dir = TempDir::new("failed-op");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let all = Table::ALL;
    let mut col = open(&path, &clock);
    let before = table_rows(&col.storage, &all);
    clock.advance_secs(60);
    let result: crate::error::Result<_> = col.transact(Op::AddDeck, |col| {
        col.get_or_create_normal_deck("Lost")?;
        col.set_config_json("lost", serde_json::json!(true))?;
        Err::<(), _>(AppError::invalid_input("boom"))
    });
    assert!(result.is_err());
    col.close(false).unwrap();

    let col = open(&path, &clock);
    assert_eq!(table_rows(&col.storage, &all), before);
    col.close(false).unwrap();
}

// P12.07a: Check Database repairs (and its VACUUM outside the transaction) persist on disk,
// and a cancelled check leaves the file untouched.
#[test]
fn check_database_repairs_survive_reopening_a_file() {
    use crate::progress::{CancellationToken, JobContext};

    let dir = TempDir::new("dbcheck");
    let path = dir.path("collection.db");
    let clock = FixedClock::at_secs(NOW);
    let col = open(&path, &clock);
    col.storage
        .db()
        .execute_batch(
            "INSERT INTO tags (tag, usn, collapsed) VALUES ('orphan', 0, 0);
             INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
             reps, lapses, left, odue, odid, flags, data) \
             VALUES (5, 999, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, '{}');",
        )
        .unwrap();
    col.close(false).unwrap();

    // Cancelled: nothing changes.
    let mut col = open(&path, &clock);
    let token = CancellationToken::new();
    token.cancel();
    assert!(col.check_database(&JobContext::new(token, |_| {})).is_err());
    col.close(false).unwrap();
    let col = open(&path, &clock);
    assert_eq!(int(&col.storage, "SELECT count() FROM cards"), 1);
    col.close(false).unwrap();

    let mut col = open(&path, &clock);
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert!(out.integrity_ok);
    assert!(!out.problems.is_empty());
    col.close(false).unwrap();

    let col = open(&path, &clock);
    assert_eq!(int(&col.storage, "SELECT count() FROM cards"), 0);
    assert_eq!(int(&col.storage, "SELECT count() FROM tags"), 0);
    assert_eq!(
        int(&col.storage, "SELECT count() FROM graves WHERE oid = 5"),
        1
    );
    col.close(false).unwrap();
}

// STORAGE-PERF: 0002 adds the sort-field index to an existing v1 collection without touching
// data, is a no-op on re-run, and the browser's sort-field order actually uses it.
#[test]
fn sfld_index_migration_upgrades_v1_data_and_is_used_by_the_sort() {
    let clock = FixedClock::at_secs(NOW);
    let storage = SqliteStorage::open_in_memory().unwrap();
    storage
        .in_trx(|s| s.run_migrations(&MIGRATIONS[..1], clock.now_millis()))
        .unwrap();
    assert_eq!(storage.app_schema_version().unwrap(), 1);
    assert_eq!(
        int(
            &storage,
            "SELECT count(*) FROM sqlite_master WHERE name = 'ix_notes_sfld'"
        ),
        0
    );
    for (i, f) in ["b", "A", "c", "10", "9"].iter().enumerate() {
        storage
            .db()
            .execute(
                "INSERT INTO notes VALUES (?1, ?2, 1, 0, 0, '', ?3, ?3, 0, 0, '')",
                rusqlite::params![i as i64 + 1, format!("g{i}"), f],
            )
            .unwrap();
    }
    let order = |s: &SqliteStorage| -> Vec<i64> {
        let mut st = s
            .db()
            .prepare("SELECT id FROM notes ORDER BY sfld COLLATE NOCASE, id")
            .unwrap();
        st.query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    let before = order(&storage);
    let run = |s: &SqliteStorage| {
        s.in_trx(|s| s.run_migrations(MIGRATIONS, clock.now_millis()))
            .unwrap()
    };
    assert_eq!(run(&storage), 1);
    assert_eq!(storage.app_schema_version().unwrap(), 2);
    assert_eq!(order(&storage), before, "data and order unchanged");
    assert_eq!(int(&storage, "SELECT count(*) FROM notes"), 5);
    assert_eq!(run(&storage), 0);
    let plan: String = storage
        .db()
        .query_row(
            "EXPLAIN QUERY PLAN SELECT id FROM notes ORDER BY sfld COLLATE NOCASE",
            [],
            |r| r.get(3),
        )
        .unwrap();
    assert!(plan.contains("ix_notes_sfld"), "plan: {plan}");
    assert!(!plan.contains("TEMP B-TREE"), "plan: {plan}");
}

// STORAGE-PERF r1: the REAL browser sort-field query (built by the search SQL writer) must use
// ix_notes_sfld with no temp b-tree, so a collation drift between index and query fails here.
#[test]
fn browser_sort_field_query_uses_sfld_index() {
    use crate::browser::BrowserColumn;
    use crate::search::{SearchOrder, parser, sqlwriter};
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let nodes = parser::parse("deck:*").unwrap();
    // Give the planner real rows and statistics: on empty tables it picks an arbitrary loop order.
    col.storage
        .db()
        .execute_batch(
            "WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 500)
             INSERT INTO notes SELECT i, 'g' || i, 1, 0, 0, '', 'f' || i, 'f' || i, 0, 0, '' FROM s;
             WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 500)
             INSERT INTO cards SELECT i, i, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '' FROM s;
             ANALYZE;",
        )
        .unwrap();
    for reverse in [false, true] {
        let order = SearchOrder::Column {
            column: BrowserColumn::SortField,
            reverse,
        };
        let (sql, _args) =
            sqlwriter::build_query(&col, &nodes, sqlwriter::SearchMode::Cards, &order).unwrap();
        let plan = col
            .storage
            .db()
            .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .unwrap()
            .query_map([], |r| r.get::<_, String>(3))
            .unwrap()
            .map(|r| r.unwrap())
            .collect::<Vec<_>>()
            .join(" | ");
        assert!(
            plan.contains("ix_notes_sfld"),
            "reverse={reverse} plan: {plan}\nsql: {sql}"
        );
        // The tie-break terms (`c.ord, c.id`) still sort per note ("LAST 2 TERMS OF ORDER BY");
        // what must never appear is the full-collection sort.
        assert!(
            !plan.contains("TEMP B-TREE FOR ORDER BY"),
            "reverse={reverse} plan: {plan}\nsql: {sql}"
        );
    }
    let _ = &mut col;
}
