//! Reading a package's collection into memory (P08.02, ANALYSIS §3, §20.1 RULE).
//!
//! [`ImportSet::read_package`] extracts the real collection with the P08.01 [`PackageReader`],
//! opens it read-only, and reads every table into our in-memory model:
//! - schema 11 (`col.ver = 11`, Legacy 1/2): note types, decks and presets are JSON in the
//!   `col` row (`schema11.rs`, tolerant of missing keys and AnkiDroid quirks);
//! - schema 18 (Latest): dedicated tables with protobuf blobs (`schema18.rs`, `proto.rs`).
//!
//! `notes`, `cards` and `revlog` have the same columns in both schemas and are read here.
//! Nothing is validated against our own collection; that is the merge's job (P08.03).

use std::path::Path;

use rusqlite::{Connection, OpenFlags, OptionalExtension};

use super::package::PackageReader;
use super::package::error::PackageFailure;
use super::package::media::PackageMediaEntry;
use crate::cards::{Card, CardData};
use crate::deckconfig::{
    AnswerAction, DeckConfig, LeechAction, NewCardGatherPriority, NewCardInsertOrder,
    NewCardSortOrder, QuestionAction, ReviewCardOrder, ReviewMix,
};
use crate::decks::{Deck, FilteredSearchOrder};
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId, NoteId, NotetypeId, RevlogId, Usn};
use crate::notes::{FIELD_SEPARATOR, Note};
use crate::notetype::{Notetype, StockNotetypeKind};
use crate::progress::JobContext;
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::storage::{card_queue_from_i64, card_type_from_i64};
use crate::time::TimestampSecs;

mod extras;
pub(crate) mod proto;
pub(crate) mod validate;
pub(crate) use extras::CollectionExtras;

/// Our own collection's extras (schema 18 layout), for `.colpkg` export.
pub(crate) fn read_own_extras(db: &Connection) -> Result<CollectionExtras> {
    extras::read(db, 18)
}
mod schema11;
mod schema18;
mod upgrade;
#[cfg(test)]
pub(crate) use schema18::preset_inner as schema18_preset_inner;

#[cfg(test)]
mod tests;

/// Everything read from a foreign collection, in our model. Ids are the foreign ones.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct ImportSet {
    /// Foreign `col.ver` (11 or 18).
    pub schema: u8,
    /// Foreign `col.crt` (seconds); review `due` days are relative to it.
    pub crt: TimestampSecs,
    /// The package collection's own day settings, which Anki uses for its "today"
    /// (`gather.rs:42`, `scheduler/mod.rs:58-82`): `rollover` (`None` when missing or invalid;
    /// Anki then uses 4, written back only to its temporary copy) and `creationOffset`
    /// (minutes west), from the schema 18 `config` table or the schema 11 `col.conf` JSON.
    pub rollover: Option<u8>,
    pub creation_offset: Option<i32>,
    /// `schedVer` is not 2 (missing means v1, as Anki's `scheduler_version`).
    pub sched_v1: bool,
    pub notetypes: Vec<Notetype>,
    pub decks: Vec<Deck>,
    pub presets: Vec<DeckConfig>,
    pub notes: Vec<Note>,
    pub cards: Vec<Card>,
    pub revlog: Vec<RevlogEntry>,
    pub media: Vec<PackageMediaEntry>,
    /// Filtered decks with steps of their own (`delays`), which only scheduler v1 used.
    pub custom_steps: std::collections::HashSet<DeckId>,
    /// Rows outside our model; only `.colpkg` restore uses them.
    pub extras: CollectionExtras,
    /// Add-on data (`other`) per note type, deck and preset, opaque (A-P08.04).
    pub others: OtherBlobs,
    /// Values the reader fixed, by kind (A-P08.02).
    pub fixes: std::collections::BTreeMap<crate::import_export::ImportFixKind, u32>,
}

impl ImportSet {
    /// Fills the day settings from the config rows (values are JSON text); an invalid value
    /// counts as missing, as Anki's `get_config_optional`.
    fn read_timing_config(&mut self) {
        let value = |key: &str| {
            self.extras
                .config
                .iter()
                .find(|(k, ..)| k == key)
                .map(|(.., v)| v.as_str())
        };
        let rollover = value("rollover").and_then(|v| serde_json::from_str(v).ok());
        let creation_offset = value("creationOffset").and_then(|v| serde_json::from_str(v).ok());
        let sched_v1 =
            value("schedVer").and_then(|v| serde_json::from_str::<u8>(v).ok()) != Some(2);
        self.rollover = rollover;
        self.creation_offset = creation_offset;
        self.sched_v1 = sched_v1;
    }

    /// Counts `n` fixes of `kind` (zero is ignored).
    pub(crate) fn add_fix(&mut self, kind: crate::import_export::ImportFixKind, n: u32) {
        if n > 0 {
            let entry = self.fixes.entry(kind).or_default();
            *entry = entry.saturating_add(n);
        }
    }
}

impl ImportSet {
    /// Extracts and reads the package's collection plus its media map.
    pub(crate) fn read_package(reader: &mut PackageReader, job: &JobContext) -> Result<Self> {
        let media = reader.media_entries()?;
        let temp = reader.extract_collection()?;
        let mut set = Self::read_collection_file(temp.path(), job)?;
        set.media = media;
        Ok(set)
    }

    /// Reads a schema 11 or 18 collection file (opened read-only; never modified). Cancelling
    /// `job` stops a running query (SEC-IMPORT-HARDEN): the read then fails with `Interrupted`.
    pub(crate) fn read_collection_file(path: &Path, job: &JobContext) -> Result<Self> {
        job.check_cancelled()?;
        let db = open_foreign(path, job)?;
        check_plain_tables(&db)
            .and_then(|()| Self::read_db(&db))
            .map_err(|err| cancelled_or(err, job))
    }

    fn read_db(db: &Connection) -> Result<Self> {
        let (ver, crt): (i64, i64) = db
            .query_row("SELECT ver, crt FROM col", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(sql)?;
        validate::prescan(db, ver)?;
        let mut set = match ver {
            11 => schema11::read(db)?,
            18 => schema18::read(db)?,
            other => {
                return Err(PackageFailure::UnsupportedSchema.error_with(
                    format!("collection schema {other} is not supported"),
                    serde_json::json!({ "schema": other }),
                ));
            }
        };
        set.cut_long_names();
        set.make_names_unique();
        // Both schemas can hold NaN or infinity, which our JSON preset rows can't (they would
        // become unreadable, and with them every deck's counts).
        let mut reset = 0u32;
        for preset in &mut set.presets {
            reset = reset.saturating_add(preset.inner.reset_non_finite()?);
        }
        set.add_fix(crate::import_export::ImportFixKind::PresetValueReset, reset);
        set.schema = ver as u8;
        set.crt = usable_creation_date(crt);
        set.notes = read_notes(db)?;
        set.cards = read_cards(db)?;
        set.revlog = read_revlog(db)?;
        set.extras = extras::read(db, ver)?;
        set.cut_long_tags();
        set.read_timing_config();
        validate::check_ranges(&set)?;
        validate::count_fixes(db, ver, &mut set)?;
        let dropped = set.others.dropped;
        set.add_fix(
            crate::import_export::ImportFixKind::AddonDataDropped,
            dropped,
        );
        Ok(set)
    }
}

/// Which object an `other` blob belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) enum OtherKind {
    Notetype,
    Deck,
    Preset,
}

/// Largest `other` blob kept per object (A-P08.04): bigger ones are dropped and reported.
pub(crate) const MAX_OTHER_BYTES: usize = 64 * 1024;

/// Add-on data (`other`, tag 255 / unknown legacy keys) by object kind and foreign id. Never
/// interpreted: stored and written back byte for byte.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct OtherBlobs {
    pub blobs: std::collections::BTreeMap<(OtherKind, i64), Vec<u8>>,
    /// Blobs dropped for being over [`MAX_OTHER_BYTES`].
    pub dropped: u32,
}

impl OtherBlobs {
    /// Keeps a non-empty blob, or drops (and counts) one over the cap.
    pub(crate) fn keep(&mut self, kind: OtherKind, id: i64, blob: Vec<u8>) {
        if blob.is_empty() {
            return;
        }
        if blob.len() > MAX_OTHER_BYTES {
            self.dropped = self.dropped.saturating_add(1);
            return;
        }
        self.blobs.insert((kind, id), blob);
    }

    /// Schema 11: the keys of `o` our model doesn't read, as a JSON object (Anki's form).
    pub(crate) fn keep_unknown_keys(
        &mut self,
        kind: OtherKind,
        o: &serde_json::Map<String, serde_json::Value>,
        known: &[&str],
    ) {
        let extra: serde_json::Map<String, serde_json::Value> = o
            .iter()
            .filter(|(k, _)| !known.contains(&k.as_str()))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let Some(id) = o.get("id").and_then(serde_json::Value::as_i64) else {
            return;
        };
        if !extra.is_empty()
            && let Ok(bytes) = serde_json::to_vec(&serde_json::Value::Object(extra))
        {
            self.keep(kind, id, bytes);
        }
    }

    pub(crate) fn get(&self, kind: OtherKind, id: i64) -> Option<&[u8]> {
        self.blobs.get(&(kind, id)).map(Vec::as_slice)
    }
}

/// Opens a foreign collection read-only, with the `unicase` collation schema 18 declares.
/// Every query on it checks `job` every [`PROGRESS_OPS`] VM steps and stops once cancelled.
pub(super) fn open_foreign(path: &Path, job: &JobContext) -> Result<Connection> {
    let mut db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(sql)?;
    db.create_collation("unicase", |a: &str, b: &str| {
        unicase::UniCase::new(a).cmp(&unicase::UniCase::new(b))
    })
    .map_err(sql)?;
    let token = job.token().clone();
    db.progress_handler(PROGRESS_OPS, Some(move || token.is_cancelled()))
        .map_err(sql)?;
    Ok(db)
}

/// SQLite VM steps between cancellation checks: frequent enough to stop within milliseconds,
/// rare enough to cost nothing measurable on a valid read.
const PROGRESS_OPS: std::ffi::c_int = 10_000;

/// A failure while `job` is cancelled is the cancellation (the progress handler's
/// `SQLITE_INTERRUPT`), not a damaged package.
pub(super) fn cancelled_or(err: AppError, job: &JobContext) -> AppError {
    if job.token().is_cancelled() {
        AppError::interrupted()
    } else {
        err
    }
}

/// Every table the readers query (schema 11 and 18). Anki never creates these as views or
/// virtual tables or with generated columns, and a hostile one can make a plain `SELECT` endless
/// or build any value per row (audit F3), so a package doing that is refused before the first
/// read. Absent ones are left to the readers, which report them as before.
///
/// Only these 12 names are looked at, through queries that run in the VM (so the progress
/// handler can cancel them). Nothing else in the file is prepared or connected: no
/// `pragma_table_list`, which prepares every view and connects every virtual table, during
/// prepare, quadratically in their number (SEC-IMPORT-HARDEN round 2). A forged `sqlite_master`
/// row (`writable_schema`) whose `type` or `name` disagrees with its `sql` is refused by SQLite
/// itself as a malformed schema (3.54); a `VIRTUAL` keyword can be preceded by a comment but not
/// hidden, so it is looked for anywhere in the `sql`.
const READ_TABLES: [&str; 12] = [
    "col",
    "notes",
    "cards",
    "revlog",
    "graves",
    "config",
    "deck_config",
    "decks",
    "fields",
    "notetypes",
    "tags",
    "templates",
];

fn check_plain_tables(db: &Connection) -> Result<()> {
    let names = READ_TABLES
        .iter()
        .map(|name| format!("'{name}'"))
        .collect::<Vec<_>>()
        .join(", ");
    // Object names are case-insensitive in SQLite, so `NOTES` would answer `FROM notes`.
    let query = format!(
        "SELECT lower(name) FROM sqlite_master WHERE lower(name) IN ({names}) \
         AND (type <> 'table' OR instr(upper(sql), 'VIRTUAL') > 0) ORDER BY 1 LIMIT 1"
    );
    let bad: Option<String> = db
        .query_row(&query, [], |r| r.get(0))
        .optional()
        .map_err(sql)?;
    if let Some(name) = bad {
        return Err(corrupt(format!("collection: {name} is not a table")));
    }
    // Plain tables only from here on, so `table_xinfo` reads the parsed schema and connects
    // nothing. `hidden` is 2 or 3 for a generated column.
    for name in READ_TABLES {
        let generated: i64 = db
            .query_row(
                "SELECT count(*) FROM pragma_table_xinfo(?1) WHERE hidden <> 0",
                [name],
                |r| r.get(0),
            )
            .map_err(sql)?;
        if generated > 0 {
            return Err(corrupt(format!("collection: {name} has generated columns")));
        }
    }
    Ok(())
}

/// Any SQLite failure on a foreign file means the package is damaged.
pub(super) fn sql(err: rusqlite::Error) -> AppError {
    PackageFailure::Corrupt.error(format!("collection: {err}"))
}

pub(super) fn corrupt(message: impl Into<String>) -> AppError {
    PackageFailure::Corrupt.error(message)
}

/// `crt`, moved to the nearest date the calendar holds. Any later date counts day 0 anyway, as in
/// Anki (`scheduler/timing.rs` `days_elapsed`), and an earlier one makes every review due; left
/// as it is, no day can be computed and every deck list fails.
fn usable_creation_date(crt: i64) -> TimestampSecs {
    let (min, max) = (jiff::Timestamp::MIN, jiff::Timestamp::MAX);
    TimestampSecs(crt.clamp(min.as_second(), max.as_second()))
}

fn read_notes(db: &Connection) -> Result<Vec<Note>> {
    let mut stmt = db
        .prepare("SELECT id, guid, mid, mod, usn, tags, flds, CAST(sfld AS TEXT), csum FROM notes ORDER BY id")
        .map_err(sql)?;
    let rows = stmt
        .query_map([], |r| {
            let tags: String = r.get(5)?;
            let flds: String = r.get(6)?;
            let csum: i64 = r.get(8)?;
            Ok(Note {
                id: NoteId(r.get(0)?),
                guid: r.get(1)?,
                notetype_id: NotetypeId(r.get(2)?),
                mtime: TimestampSecs(r.get(3)?),
                usn: Usn(r.get(4)?),
                tags: tags.split_whitespace().map(str::to_owned).collect(),
                fields: flds.split(FIELD_SEPARATOR).map(str::to_owned).collect(),
                sort_field: r.get(7)?,
                checksum: u32::try_from(csum).ok(),
            })
        })
        .map_err(sql)?;
    rows.collect::<std::result::Result<_, _>>().map_err(sql)
}

/// The columns old versions and add-ons left fractional or out of range are read as Anki does:
/// `mod` and `ivl` cut to whole numbers (`storage/card/get_card.sql`), a `due` or `odue` it can't
/// read as 0 (`storage/card/mod.rs:84, :90`). [`validate::count_fixes`] counts them.
fn read_cards(db: &Connection) -> Result<Vec<Card>> {
    let mut stmt = db
        .prepare(
            "SELECT id, nid, did, ord, CAST(mod AS INTEGER), usn, type, queue, due, \
             CAST(ivl AS INTEGER), factor, reps, lapses, left, odue, odid, flags, data \
             FROM cards ORDER BY id",
        )
        .map_err(sql)?;
    let mut rows = stmt.query([]).map_err(sql)?;
    let mut cards = Vec::new();
    while let Some(r) = rows.next().map_err(sql)? {
        let id: i64 = r.get(0).map_err(sql)?;
        let int = |i: usize| -> Result<i64> { r.get::<_, i64>(i).map_err(sql) };
        let bad = |column: &str| corrupt(format!("card {id} has an invalid {column}"));
        let ctype = card_type_from_i64(int(6)?).ok_or_else(|| bad("type"))?;
        let queue = card_queue_from_i64(int(7)?).ok_or_else(|| bad("queue"))?;
        // Anki's `data` may be NULL/empty in older files; it parses tolerantly.
        let data: Option<String> = r.get(17).map_err(sql)?;
        cards.push(Card {
            id: CardId(id),
            note_id: NoteId(int(1)?),
            deck_id: DeckId(int(2)?),
            template_idx: narrow(int(3)?, || bad("ord"))?,
            mtime: TimestampSecs(int(4)?),
            usn: Usn(narrow(int(5)?, || bad("usn"))?),
            ctype,
            queue,
            due: r.get(8).unwrap_or_default(),
            // Negative counters are clamped to 0 rather than failing the whole import
            // (our choice; parity item for the P05.06 fixtures).
            interval: narrow(int(9)?.max(0), || bad("ivl"))?,
            ease_factor: narrow(int(10)?.max(0), || bad("factor"))?,
            reps: narrow(int(11)?.max(0), || bad("reps"))?,
            lapses: narrow(int(12)?.max(0), || bad("lapses"))?,
            remaining_steps: narrow(int(13)?.max(0), || bad("left"))?,
            original_due: r.get(14).unwrap_or_default(),
            original_deck_id: DeckId(int(15)?),
            flags: narrow(int(16)?, || bad("flags"))?,
            data: CardData::from_json(data.as_deref().unwrap_or("")),
        });
    }
    Ok(cards)
}

/// As [`read_cards`]: intervals are cut to whole numbers (`storage/revlog/get.sql`), a time or
/// type Anki can't read is 0 (`storage/revlog/mod.rs:43-44`).
fn read_revlog(db: &Connection) -> Result<Vec<RevlogEntry>> {
    let mut stmt = db
        .prepare(
            "SELECT id, cid, usn, ease, CAST(ivl AS INTEGER), CAST(lastIvl AS INTEGER), factor, \
             time, type FROM revlog ORDER BY id",
        )
        .map_err(sql)?;
    let mut rows = stmt.query([]).map_err(sql)?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(sql)? {
        let id: i64 = r.get(0).map_err(sql)?;
        let int = |i: usize| -> Result<i64> { r.get::<_, i64>(i).map_err(sql) };
        let bad = |column: &str| corrupt(format!("revlog {id} has an invalid {column}"));
        out.push(RevlogEntry {
            id: RevlogId(id),
            card_id: CardId(int(1)?),
            usn: Usn(narrow(int(2)?, || bad("usn"))?),
            button_chosen: narrow(int(3)?, || bad("ease"))?,
            interval: narrow(int(4)?, || bad("ivl"))?,
            last_interval: narrow(int(5)?, || bad("lastIvl"))?,
            ease_factor: narrow(int(6)?.max(0), || bad("factor"))?,
            taken_millis: r.get(7).unwrap_or_default(),
            review_kind: r
                .get(8)
                .ok()
                .and_then(revlog_kind)
                .unwrap_or(RevlogReviewKind::Learning),
        });
    }
    Ok(out)
}

fn narrow<T: TryFrom<i64>>(value: i64, err: impl FnOnce() -> AppError) -> Result<T> {
    T::try_from(value).map_err(|_| err())
}

fn revlog_kind(value: i64) -> Option<RevlogReviewKind> {
    Some(match value {
        0 => RevlogReviewKind::Learning,
        1 => RevlogReviewKind::Review,
        2 => RevlogReviewKind::Relearning,
        3 => RevlogReviewKind::Filtered,
        4 => RevlogReviewKind::Manual,
        5 => RevlogReviewKind::Rescheduled,
        _ => return None,
    })
}

// Enum numbering shared by the schema 11 JSON integers and the schema 18 protobuf enums
// (both are Anki's proto enum values). Unknown values fall back to the ANALYSIS §3.6 default.

pub(super) fn stock_kind(value: i64) -> Option<StockNotetypeKind> {
    Some(match value {
        1 => StockNotetypeKind::Basic,
        2 => StockNotetypeKind::BasicAndReversed,
        3 => StockNotetypeKind::BasicOptionalReversed,
        4 => StockNotetypeKind::BasicTyping,
        5 => StockNotetypeKind::Cloze,
        6 => StockNotetypeKind::ImageOcclusion,
        _ => return None,
    })
}

pub(super) fn filtered_order(value: i64) -> FilteredSearchOrder {
    use FilteredSearchOrder as O;
    match value {
        1 => O::Random,
        2 => O::IntervalsAscending,
        3 => O::IntervalsDescending,
        4 => O::Lapses,
        5 => O::Added,
        6 => O::Due,
        7 => O::ReverseAdded,
        8 => O::RetrievabilityAscending,
        9 => O::RetrievabilityDescending,
        10 => O::RelativeOverdueness,
        _ => O::OldestReviewedFirst,
    }
}

pub(super) fn insert_order(value: i64) -> NewCardInsertOrder {
    if value == 1 {
        NewCardInsertOrder::Random
    } else {
        NewCardInsertOrder::Due
    }
}

pub(super) fn gather_priority(value: i64) -> NewCardGatherPriority {
    use NewCardGatherPriority as P;
    match value {
        1 => P::LowestPosition,
        2 => P::HighestPosition,
        3 => P::RandomNotes,
        4 => P::RandomCards,
        5 => P::DeckThenRandomNotes,
        _ => P::Deck,
    }
}

pub(super) fn sort_order(value: i64) -> NewCardSortOrder {
    use NewCardSortOrder as S;
    match value {
        1 => S::NoSort,
        2 => S::TemplateThenRandom,
        3 => S::RandomNoteThenTemplate,
        4 => S::RandomCard,
        _ => S::Template,
    }
}

pub(super) fn review_order(value: i64) -> ReviewCardOrder {
    use ReviewCardOrder as R;
    match value {
        1 => R::DayThenDeck,
        2 => R::DeckThenDay,
        3 => R::IntervalsAscending,
        4 => R::IntervalsDescending,
        5 => R::EaseAscending,
        6 => R::EaseDescending,
        7 => R::RetrievabilityAscending,
        8 => R::Random,
        9 => R::Added,
        10 => R::ReverseAdded,
        11 => R::RetrievabilityDescending,
        12 => R::RelativeOverdueness,
        _ => R::Day,
    }
}

pub(super) fn review_mix(value: i64) -> ReviewMix {
    match value {
        1 => ReviewMix::AfterReviews,
        2 => ReviewMix::BeforeReviews,
        _ => ReviewMix::MixWithReviews,
    }
}

pub(super) fn leech_action(value: i64) -> LeechAction {
    if value == 0 {
        LeechAction::Suspend
    } else {
        LeechAction::TagOnly
    }
}

pub(super) fn question_action(value: i64) -> QuestionAction {
    if value == 1 {
        QuestionAction::ShowReminder
    } else {
        QuestionAction::ShowAnswer
    }
}

pub(super) fn answer_action(value: i64) -> AnswerAction {
    match value {
        1 => AnswerAction::AnswerAgain,
        2 => AnswerAction::AnswerGood,
        3 => AnswerAction::AnswerHard,
        4 => AnswerAction::ShowReminder,
        _ => AnswerAction::BuryCard,
    }
}
