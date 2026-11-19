//! SQLite storage mirroring Anki schema 18 (ADR-0002, ANALYSIS §3.1).
//!
//! Raw, row-level CRUD lives here, one file per table (`storage/{deck,deckconfig,notetype,note,
//! card,revlog,graves,tag,config}.rs`). Domain modules call these helpers; every write records an
//! undoable change automatically (P01.10). Nothing outside `athena-core` sees SQL.
//!
//! Owner: core-storage (P01.02+). Contract: master.

/// Anki schema version we mirror (`col.ver`).
pub const SCHEMA_VERSION: u8 = 18;

/// Oldest schema we can read (shared decks, ANALYSIS §3).
pub const SCHEMA_MIN_READ: u8 = 11;

/// Our own migration version, stored in `app_meta` (ADR-0002 (b)).
pub const APP_SCHEMA_VERSION: u32 = 1;

/// The open database connection plus helpers. Fields are added by P01.02
/// (`rusqlite::Connection`, prepared-statement cache, …).
#[derive(Debug)]
pub struct SqliteStorage {
    _private: (),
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
