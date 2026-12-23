//! SQLite storage mirroring Anki schema 18 (ADR-0002, ANALYSIS §3.1).
//!
//! Raw, row-level CRUD lives here, one file per table (`storage/{deck,deckconfig,notetype,note,
//! card,revlog,graves,tag,config}.rs`). Domain modules call these helpers; every write records an
//! undoable change automatically (P01.10). Nothing outside `jade-core` sees SQL.
//!
//! Layout (P01.02):
//! - `sqlite.rs` — opening a connection: `unicase` collation, pragmas, error mapping, close.
//! - `migrations.rs` + `migrations/NNNN_*.sql` — ordered schema migrations, version in `app_meta`.
//! - `rows.rs` — the generic row-image write helpers (`put_row` / `delete_row`): the single choke
//!   point every write goes through; inside an op they record `(table, before, after)` for undo
//!   (P01.10), and undo/redo replays those images through the same helpers.
//! - `checkpointer.rs` — the background PASSIVE WAL checkpointer thread (PERF-CHECKPOINT).
//! - `col.rs` — the `col` row and seeding of a new collection.
//! - `config.rs` — `config` table rows (JSON text; Anki blobs readable) (P01.03).
//! - `deck.rs` — `decks` rows (native `\x1f` names, JSON `common`/`kind`) (P01.04).
//! - `deckconfig.rs` — `deck_config` rows (JSON `config`, missing keys default) (P01.05).
//! - `graves.rs` — `graves` rows (P01.04; P01.09 extends).
//! - `notetype.rs` — `notetypes`/`fields`/`templates` rows (JSON configs) and save normalization (P01.06).
//! - `note.rs` — `notes` rows (`\x1f` fields, padded tags, text `sfld` in an integer column) (P01.07).
//! - `card.rs` — `cards` rows (exact `type`/`queue` integers, `CardData` JSON) (P01.07).
//! - `planner_stats.rs` — `sqlite_stat1` for `cards`/`notes` on open and after an import, at
//!   10k cards and up (SQLITE-ANALYZE, R54).
//!
//! Owner: core-storage (P01.02+). Contract: master.

mod card;
mod checkpointer;
mod col;
mod config;
mod deck;
mod deckconfig;
mod graves;
mod inspect;
mod migrations;
mod note;
mod notetype;
mod planner_stats;
mod revlog;
mod rows;
mod sqlite;
mod tag;

pub(crate) use card::CardDeckColumn;
pub(crate) use card::{card_queue_from_i64, card_type_from_i64};
#[cfg(test)]
pub(crate) use card::{card_queue_to_i64, card_type_to_i64};
#[cfg(test)]
pub(crate) use checkpointer::WalFrames;
#[cfg(test)]
pub(crate) use checkpointer::trace as checkpointer_trace;
pub use inspect::{CollectionInfo, QueryResult};
pub(crate) use note::fill_sort_field_and_checksum;
pub(crate) use notetype::{fixed_field_name, normalize_notetype_for_save, same_content};
#[cfg(test)]
pub(crate) use revlog::{revlog_kind_from_i64, revlog_kind_to_i64};
pub(crate) use rows::{RowChange, Table};
pub(crate) use sqlite::{sidecar, with_reason};

/// Anki schema version we mirror (`col.ver`).
pub const SCHEMA_VERSION: u8 = 18;

/// Oldest schema we can read (shared decks, ANALYSIS §3).
pub const SCHEMA_MIN_READ: u8 = 11;

/// Our own migration version, stored in `app_meta` (ADR-0002 (b)).
pub const APP_SCHEMA_VERSION: u32 = 2;

/// The open database connection plus helpers (prepared statements are cached by rusqlite).
/// All data writes go through the row helpers in `rows.rs` (undo recording, P01.10).
#[derive(Debug)]
pub struct SqliteStorage {
    /// Background PASSIVE checkpointer (file-backed only, PERF-CHECKPOINT). Declared first so it
    /// is stopped and joined before `db` closes, whatever the drop path.
    checkpointer: Option<checkpointer::Checkpointer>,
    db: rusqlite::Connection,
    /// Row changes of the running op, `Some` only inside `Collection::transact` (P01.10).
    recorder: std::cell::RefCell<Option<Vec<RowChange>>>,
}

/// Tombstone kinds for the `graves` table (ANALYSIS §2, P01.09).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum GraveKind {
    /// A deleted card.
    Card = 0,
    /// A deleted note.
    Note = 1,
    /// A deleted deck.
    Deck = 2,
}

// Durability tests (gate G3 runs every `data_safety` test). Keep this at the end of the file:
// the public-API snapshot stops reading a file at its first test attribute.
#[cfg(test)]
mod checkpoint_data_safety;
#[cfg(test)]
mod data_safety;
#[cfg(test)]
pub(crate) mod lock_observer;
#[cfg(test)]
mod note_card_tests;
#[cfg(test)]
mod notetype_tests;
#[cfg(test)]
mod open_data_safety;
#[cfg(test)]
mod perf_bench;
