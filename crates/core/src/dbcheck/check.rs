//! Check Database repairs (ANALYSIS §21, P12.07a).
//!
//! Every repair runs inside one `Op::CheckDatabase` transaction and writes through the row
//! helpers, so the whole check is undoable and a cancelled or failed check changes nothing.
//! `PRAGMA integrity_check` runs before the transaction, `VACUUM`/`ANALYZE` after it.
//!
//! Order matters: config → presets → decks → note type ords → notes with a missing note type
//! → field counts → cards → missing cards (every note, as Anki) → revlog properties → `nextPos`
//! → tags. Each phase can rely on the ones before it (e.g. cards are checked against repaired
//! note types and decks).

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::ErrorCode;
use rusqlite::types::Value;
use serde_json::json;

use super::CheckDatabaseOutput;
use crate::cardgen::CardGenContext;
use crate::cards::{CardData, CardQueue, CardType};
use crate::collection::Collection;
use crate::config::{BackupLimits, BoolKey, ConfigKey};
use crate::deckconfig::{DeckConfig, DeckConfigInner};
use crate::decks::{Deck, DeckCommon, DeckKind, NativeDeckName, NormalDeck};
use crate::error::{AppError, AppErrorKind, Result};
use crate::ids::{CardId, DeckConfigId, DeckId, NoteId, NotetypeId, Usn};
use crate::notes::split_tags;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeKind};
use crate::ops::{Op, OpChanges, OpOutput};
use crate::progress::{CancellationToken, JobContext};
use crate::revlog::RevlogReviewKind;
use crate::storage::Table;
use crate::time::TimestampSecs;

/// A review/day-learning `due` (day number) above this is invalid (~270 years).
const MAX_REVIEW_DAY: i64 = 100_000;
/// Highest cloze ord (`c500`) a recovery note type is given templates for. Cards of a cloze
/// note type are never deleted for their ord.
const MAX_CLOZE_ORD: i64 = 499;
/// Name given to decks and note types recreated for orphaned rows.
const RECOVERED_NAME: &str = "Recovered";
/// The rows a note type is read from, and its notes' cards, re-read as plain values by
/// `skip_if_decode_error` (`?1` = note type id).
const NOTETYPE_ROWS: &[&str] = &[
    "SELECT * FROM notetypes WHERE id = ?1",
    "SELECT * FROM fields WHERE ntid = ?1",
    "SELECT * FROM templates WHERE ntid = ?1",
];
const NOTETYPE_CARD_ROWS: &[&str] =
    &["SELECT * FROM cards WHERE nid IN (SELECT id FROM notes WHERE mid = ?1)"];
/// Progress is reported (and cancellation checked) every this many rows.
const PROGRESS_EVERY: usize = 500;

// Column indexes of `cards` (see `Table::Cards.columns()`).
const C_DID: usize = 2;
const C_ORD: usize = 3;
const C_MOD: usize = 4;
const C_USN: usize = 5;
const C_TYPE: usize = 6;
const C_QUEUE: usize = 7;
const C_DUE: usize = 8;
const C_IVL: usize = 9;
const C_ODUE: usize = 14;
const C_ODID: usize = 15;
const C_DATA: usize = 17;

/// i18n keys of the problems Check Database reports (`dbcheck.*`).
pub(crate) mod keys {
    /// The file failed SQLite's integrity check and was rebuilt (`VACUUM; REINDEX`).
    pub(crate) const FILE_REBUILT: &str = "dbcheck.fileRebuilt";
    pub(crate) const CONFIG_FIXED: &str = "dbcheck.configFixed";
    pub(crate) const PRESETS_FIXED: &str = "dbcheck.presetsFixed";
    pub(crate) const DECKS_FIXED: &str = "dbcheck.decksFixed";
    pub(crate) const DECK_PRESETS_FIXED: &str = "dbcheck.deckPresetsFixed";
    pub(crate) const MISSING_DECKS: &str = "dbcheck.missingDecks";
    pub(crate) const NOTETYPE_ORDS_FIXED: &str = "dbcheck.notetypeOrdsFixed";
    pub(crate) const MISSING_NOTETYPES: &str = "dbcheck.missingNotetypes";
    pub(crate) const FIELD_COUNT_FIXED: &str = "dbcheck.fieldCountFixed";
    /// Defined for the UI's string table but never emitted: Anki updates `nextPos` silently.
    #[cfg(test)]
    pub(crate) const NEXT_POSITION_FIXED: &str = "dbcheck.nextPositionFixed";
    pub(crate) const LAST_REVIEW_TIME_FIXED: &str = "dbcheck.lastReviewTimeFixed";
    pub(crate) const CARDS_WITHOUT_NOTES: &str = "dbcheck.cardsWithoutNotes";
    pub(crate) const INVALID_CARD_TYPE: &str = "dbcheck.invalidCardType";
    pub(crate) const INVALID_DUE: &str = "dbcheck.invalidDue";
    pub(crate) const INVALID_INTERVAL: &str = "dbcheck.invalidInterval";
    pub(crate) const INVALID_ORIGINAL_DECK: &str = "dbcheck.invalidOriginalDeck";
    pub(crate) const DUPLICATE_ORDS: &str = "dbcheck.duplicateOrds";
    pub(crate) const CARDS_WITH_MISSING_TEMPLATE: &str = "dbcheck.cardsWithMissingTemplate";
    pub(crate) const NOTES_WITHOUT_CARDS: &str = "dbcheck.notesWithoutCards";
    /// Note types whose rows (or cards) can't be decoded: left as they are, their notes get no
    /// missing cards. Jade-only (Anki stops the whole check on such an error).
    pub(crate) const NOTETYPES_SKIPPED: &str = "dbcheck.notetypesSkipped";
    /// Anki's `revlog_properties_invalid` (dbcheck.rs:94-95).
    pub(crate) const REVLOG_PROPERTIES_FIXED: &str = "dbcheck.revlogPropertiesFixed";
    pub(crate) const TAGS_ADDED: &str = "dbcheck.tagsAdded";
    pub(crate) const TAGS_REMOVED: &str = "dbcheck.tagsRemoved";
}

/// Problem counts in report order.
#[derive(Default)]
struct Tally(Vec<(String, u32)>);

impl Tally {
    fn add(&mut self, key: &str, count: u32) {
        if count == 0 {
            return;
        }
        match self.0.iter_mut().find(|(k, _)| k == key) {
            Some((_, n)) => *n = n.saturating_add(count),
            None => self.0.push((key.to_owned(), count)),
        }
    }
}

fn as_int(value: Option<&Value>) -> Option<i64> {
    match value {
        Some(Value::Integer(v)) => Some(*v),
        _ => None,
    }
}

/// SQLite `min(max(round(x), lo), 2147483647)`; `None` when `x` is not a number.
fn round_clamp(value: &Value, lo: f64) -> Option<i64> {
    let n = match value {
        Value::Integer(v) => i64_to_f64(*v),
        Value::Real(v) => *v,
        _ => return None,
    };
    #[allow(clippy::cast_possible_truncation)]
    Some(n.round().clamp(lo, 2_147_483_647.0) as i64)
}

/// `min(max(round(x), -2147483648), 2147483647)`.
fn round_clamp_i32(value: &Value) -> Option<i64> {
    round_clamp(value, -2_147_483_648.0)
}

fn i64_to_f64(v: i64) -> f64 {
    #[allow(clippy::cast_precision_loss)]
    {
        v as f64
    }
}

/// Anki's `fix_card_properties` (`rslib/src/storage/card/mod.rs`) for one card, home deck or
/// filtered. The statements run in sequence, each on the result of the previous:
/// 1. `fix_due_new.sql`: new card (`type = 0`, `queue != 4`) with `due >= 1000000` ->
///    `1000000 + due % 1000000` on the stored value (no rounding or clamping first; SQLite's `%`
///    truncates a REAL operand toward zero);
/// 2. `fix_due_other.sql`: `queue = 2` with `due > 100000` -> today, else round and clamp to i32;
/// 3. `fix_odue.sql`: `odue > 0 AND (type = 1 OR queue = 2) AND NOT odid` -> 0 (home-deck cards
///    only; its scheduler-v1 parameter is false), otherwise `odue` is rounded and clamped;
/// 4. `fix_ivl.sql`: `ivl = min(max(round(ivl), 0), 2147483647)`;
/// 5. `fix_mod.sql`: `mod = cast(mod AS integer)`; `fix_ordinal.sql`: `ord` clamped to 0..=30000.
///
/// `ctype`/`queue`/`odid` are the stored values. Returns `(due_or_odue_changed, ivl_changed,
/// other_changed)`; the caller bumps `mod`/`usn` for the first two (as the SQL does).
fn fix_card_properties(
    row: &mut [Value],
    ctype: i64,
    queue: i64,
    today: i64,
    home_deck: bool,
) -> (bool, bool, bool) {
    let before = (row[C_DUE].clone(), row[C_ODUE].clone());
    fix_card_due(row, ctype, queue, today, !home_deck);
    let due_changed = (row[C_DUE].clone(), row[C_ODUE].clone()) != before;

    let ivl_before = row[C_IVL].clone();
    if let Some(ivl) = round_clamp(&row[C_IVL], 0.0) {
        row[C_IVL] = Value::Integer(ivl);
    }
    let ivl_changed = row[C_IVL] != ivl_before;

    let mut other = false;
    if let Value::Real(m) = row[C_MOD] {
        #[allow(clippy::cast_possible_truncation)]
        {
            row[C_MOD] = Value::Integer(m as i64);
        }
        other = true;
    }
    if let Some(ord) = as_int(row.get(C_ORD)).filter(|o| !(0..=30_000).contains(o)) {
        row[C_ORD] = Value::Integer(ord.clamp(0, 30_000));
        other = true;
    }
    (due_changed, ivl_changed, other)
}

fn fix_card_due(row: &mut [Value], ctype: i64, queue: i64, today: i64, in_filtered: bool) {
    let wraps = ctype == CardType::New as i64
        && queue != 4
        && value_f64(&row[C_DUE]).is_some_and(|due| due >= 1_000_000.0);
    if wraps {
        let whole = match &row[C_DUE] {
            Value::Integer(v) => *v,
            // Saturating truncation, as SQLite's CAST(real AS INTEGER).
            #[allow(clippy::cast_possible_truncation)]
            Value::Real(v) => v.trunc() as i64,
            _ => 0,
        };
        row[C_DUE] = Value::Integer(1_000_000 + whole % 1_000_000);
    }
    if let Some(due) = value_f64(&row[C_DUE]) {
        if queue == CardQueue::Review as i64 && due > i64_to_f64(MAX_REVIEW_DAY) {
            row[C_DUE] = Value::Integer(today);
        } else if let Some(d) = round_clamp_i32(&row[C_DUE]) {
            row[C_DUE] = Value::Integer(d);
        }
    }
    let positive_odue = value_f64(&row[C_ODUE]).is_some_and(|odue| odue > 0.0);
    if positive_odue
        && (ctype == CardType::Learn as i64 || queue == CardQueue::Review as i64)
        && !in_filtered
    {
        row[C_ODUE] = Value::Integer(0);
    } else if let Some(odue) = round_clamp_i32(&row[C_ODUE]) {
        row[C_ODUE] = Value::Integer(odue);
    }
}

fn value_f64(value: &Value) -> Option<f64> {
    match value {
        Value::Integer(v) => Some(i64_to_f64(*v)),
        Value::Real(v) => Some(*v),
        _ => None,
    }
}

/// What a rewritten file changed: it can have lost rows of any table, so nothing a window has
/// loaded can be trusted.
fn file_changes(rewritten: bool) -> OpChanges {
    OpChanges {
        cards: rewritten,
        notes: rewritten,
        decks: rewritten,
        tags: rewritten,
        notetypes: rewritten,
        config: rewritten,
        deck_config: rewritten,
        study_queues: rewritten,
        browser_table: rewritten,
        note_text: rewritten,
        ..OpChanges::none()
    }
}

/// The two errors that mean the file itself is damaged. Any other (I/O, memory, busy, a full disk)
/// says nothing about it.
fn means_damage(err: &rusqlite::Error) -> bool {
    matches!(
        err.sqlite_error_code(),
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
    )
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

impl Collection {
    /// Body of [`Collection::repair_database`].
    pub(crate) fn repair_database_inner(
        &mut self,
        intact: bool,
        job: &JobContext,
    ) -> Result<OpOutput<CheckDatabaseOutput>> {
        job.check_cancelled()?;
        let mut integrity_ok = intact;
        let mut job = Cow::Borrowed(job);
        let mut rewritten = false;
        if !intact {
            // Rebuilding the file and its indexes fixes most index-level corruption. When it can't
            // be rebuilt the file is still damaged, which is what the user must be told.
            rewritten = self.storage.db().execute_batch("VACUUM; REINDEX;").is_ok();
            integrity_ok = rewritten && self.storage.integrity_ok()?;
            // The file is another one now. A cancel means "nothing was changed", so from here on
            // it is too late for one.
            let progress = job.into_owned();
            job = Cow::Owned(JobContext::new(CancellationToken::new(), move |p| {
                progress.report(&p.label, p.current, p.total);
            }));
        }
        if !integrity_ok {
            // Writing to a damaged file risks making it worse: report and stop.
            return Ok(OpOutput {
                output: CheckDatabaseOutput {
                    problems: Vec::new(),
                    integrity_ok,
                    ..CheckDatabaseOutput::default()
                },
                changes: file_changes(rewritten),
                op: Op::CheckDatabase,
                undo_step: None,
            });
        }
        job.check_cancelled()?;
        let mut out = self.transact_reporting(Op::CheckDatabase, |col| {
            let mut tally = Tally::default();
            let generated = col.repair_all(&job, &mut tally)?;
            // Generated cards are not in the tally (Anki reports none), but they change cards,
            // the queues and the browser all the same. Any reported repair may have touched
            // cards or notes (deletions, duplicate ords, field counts, recreated decks).
            // A revlog-only fix changes answers (cards, queues), not notes or browser rows.
            let revlog = tally
                .0
                .iter()
                .any(|(k, _)| k == keys::REVLOG_PROPERTIES_FIXED);
            let repaired = tally
                .0
                .iter()
                .any(|(k, _)| k != keys::REVLOG_PROPERTIES_FIXED);
            let rows = repaired || generated > 0;
            let changes = OpChanges {
                cards: rows || revlog,
                notes: repaired,
                study_queues: rows || revlog,
                browser_table: rows,
                ..OpChanges::none()
            };
            Ok((tally.0, changes))
        })?;
        if rewritten {
            // Not a row repair, so not in the transaction.
            out.output.insert(0, (keys::FILE_REBUILT.to_owned(), 1));
            out.changes = file_changes(true);
        }
        job.report("dbcheck.progress.optimize", 0, None);
        // The repairs are committed: a file that can't be made smaller or faster now (a full disk)
        // must not hide them. The next check tries again.
        let _ = self.optimise();
        Ok(out.map(|problems| CheckDatabaseOutput {
            problems,
            integrity_ok,
            ..CheckDatabaseOutput::default()
        }))
    }

    fn optimise(&self) -> Result<()> {
        self.storage.db().execute_batch("VACUUM; ANALYZE;")?;
        // SQLITE-ANALYZE (R54): keep the `noskipscan` mark the open-time refresh sets, at any size.
        self.storage.refresh_planner_stats(true).map(|_| ())
    }

    /// Runs every repair; returns the number of cards generated (silent, as in Anki).
    fn repair_all(&mut self, job: &JobContext, tally: &mut Tally) -> Result<u32> {
        job.report("dbcheck.progress.config", 0, None);
        self.check_config(tally)?;
        job.check_cancelled()?;
        self.check_presets(tally)?;
        self.check_decks(tally)?;
        job.check_cancelled()?;
        job.report("dbcheck.progress.notetypes", 0, None);
        self.check_notetype_ords(tally)?;
        self.check_missing_notetypes(tally)?;
        job.check_cancelled()?;
        job.report("dbcheck.progress.notes", 0, None);
        self.check_field_counts(job, tally)?;
        job.report("dbcheck.progress.cards", 0, None);
        self.check_cards(job, tally)?;
        let generated = self.check_missing_cards(job, tally)?;
        // Anki's `check_revlog` runs after the note types and cards, before `nextPos`, in its
        // own History phase (dbcheck.rs:148-151).
        job.check_cancelled()?;
        job.report("dbcheck.progress.history", 0, None);
        self.check_revlog(job, tally)?;
        // Anki's `update_next_new_position` runs after all card and note repairs.
        self.check_next_position()?;
        job.check_cancelled()?;
        job.report("dbcheck.progress.tags", 0, None);
        self.check_tags(tally)?;
        Ok(generated)
    }

    // ---- config -------------------------------------------------------------------------

    /// Known keys whose stored JSON has the wrong type (or doesn't parse) are reset to their
    /// default; unknown keys that don't parse are dropped; `curDeck` must name a deck.
    fn check_config(&mut self, tally: &mut Tally) -> Result<()> {
        let offset = self.clock.local_offset_mins();
        let defaults = config_defaults(offset);
        let keys = self.storage.config_keys_with_prefix("")?;
        let mut fixed = 0;
        for key in keys {
            let text = self.storage.get_config_text(&key)?;
            let parsed = text
                .as_deref()
                .and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok());
            let default = defaults.get(key.as_str());
            let valid = match (&parsed, default) {
                (None, _) => false,
                (Some(value), Some(default)) => same_json_kind(value, default, &key),
                (Some(_), None) => true,
            };
            if valid {
                continue;
            }
            match default {
                Some(default) => {
                    self.put_config_json_if_changed(&key, default)?;
                }
                None => {
                    self.storage.remove_config_key(&key)?;
                }
            }
            fixed += 1;
        }
        let current: Option<i64> = self.get_config(ConfigKey::CurrentDeckId).unwrap_or(None);
        if let Some(id) = current
            && !self.storage.deck_exists(id)?
        {
            self.put_config_json_if_changed(
                ConfigKey::CurrentDeckId.as_str(),
                &json!(DeckId::DEFAULT.0),
            )?;
            fixed += 1;
        }
        tally.add(keys::CONFIG_FIXED, fixed);
        Ok(())
    }

    // ---- presets and decks ----------------------------------------------------------------

    /// Presets whose JSON doesn't parse get default options (id and name kept); preset 1 is
    /// recreated if missing.
    fn check_presets(&mut self, tally: &mut Tally) -> Result<()> {
        let now = self.now_secs();
        let mut fixed = 0;
        for (id, name) in self.raw_id_names("SELECT id, name FROM deck_config")? {
            if self.storage.get_deck_config(DeckConfigId(id)).is_ok() {
                continue;
            }
            self.storage.put_deck_config(&DeckConfig {
                id: DeckConfigId(id),
                name: name.unwrap_or_else(|| format!("{RECOVERED_NAME} {id}")),
                mtime: now,
                usn: Usn::PENDING,
                inner: DeckConfigInner::default(),
            })?;
            fixed += 1;
        }
        if !self.storage.deck_config_exists(DeckConfigId::DEFAULT)? {
            let mut name = "Default".to_owned();
            while self.raw_exists("SELECT 1 FROM deck_config WHERE name = ?1", &name)? {
                name.push('+');
            }
            self.storage.put_deck_config(&DeckConfig {
                id: DeckConfigId::DEFAULT,
                name,
                mtime: now,
                usn: Usn::PENDING,
                inner: DeckConfigInner::default(),
            })?;
            fixed += 1;
        }
        tally.add(keys::PRESETS_FIXED, fixed);
        Ok(())
    }

    /// Decks with unreadable JSON are reset to a normal deck; names with too many levels are
    /// flattened (`limits::MAX_NESTING`); normal decks linked to a missing preset are relinked to
    /// preset 1; Default and missing parents are recreated.
    fn check_decks(&mut self, tally: &mut Tally) -> Result<()> {
        let now = self.now_secs();
        let mut fixed = 0;
        for (id, name) in self.raw_id_names("SELECT id, name FROM decks")? {
            if self.storage.get_deck(DeckId(id)).is_ok() {
                continue;
            }
            let name = match name.filter(|n| !n.is_empty()) {
                Some(name) => NativeDeckName(name),
                None => self.unique_deck_native_name(&format!("{RECOVERED_NAME} {id}"))?,
            };
            self.storage
                .put_deck(&name, &recovered_deck(DeckId(id), now))?;
            fixed += 1;
        }
        for (name, mut deck) in self.storage.get_all_decks()? {
            if let Some(flat) = name.flattened() {
                let flat = self.unique_deck_name(flat, Some(deck.id))?;
                deck.mtime = now;
                deck.usn = Usn::PENDING;
                self.storage.put_deck(&flat, &deck)?;
                fixed += 1;
            }
        }
        tally.add(keys::DECKS_FIXED, fixed);

        let mut relinked = 0;
        for (name, mut deck) in self.storage.get_all_decks()? {
            if let DeckKind::Normal(normal) = &mut deck.kind
                && !self.storage.deck_config_exists(normal.config_id)?
            {
                normal.config_id = DeckConfigId::DEFAULT;
                deck.mtime = now;
                deck.usn = Usn::PENDING;
                self.storage.put_deck(&name, &deck)?;
                relinked += 1;
            }
        }
        tally.add(keys::DECK_PRESETS_FIXED, relinked);

        let mut missing = 0;
        if !self.storage.deck_exists(DeckId::DEFAULT.0)? {
            self.storage.ensure_default_deck(now)?;
            missing += 1;
        }
        for (name, _) in self.storage.get_all_decks()? {
            if let Some(parent) = name.parent()
                && self.storage.get_deck_id(&parent)?.is_none()
            {
                let before = self.storage.get_all_decks()?.len();
                self.get_or_create_normal_deck_inner(parent)?;
                let after = self.storage.get_all_decks()?.len();
                missing += after.saturating_sub(before);
            }
        }
        tally.add(keys::MISSING_DECKS, count(missing));
        Ok(())
    }

    /// A unique native deck name starting with `base` (`+` appended on a clash).
    fn unique_deck_native_name(&self, base: &str) -> Result<NativeDeckName> {
        let mut name = NativeDeckName(base.to_owned());
        while self.storage.get_deck_id(&name)?.is_some() {
            name.0.push('+');
        }
        Ok(name)
    }

    /// Recreates the missing deck `id` as a normal deck named "Recovered".
    fn recreate_deck(&mut self, id: DeckId) -> Result<()> {
        let name = self.unique_deck_native_name(RECOVERED_NAME)?;
        let now = self.now_secs();
        self.storage.put_deck(&name, &recovered_deck(id, now))
    }

    // ---- note types -----------------------------------------------------------------------

    /// Field/template ords must be 0..n. Cards follow their template to its new ord; cards of
    /// a normal note type whose ord has no template are removed first (they'd collide).
    fn check_notetype_ords(&mut self, tally: &mut Tally) -> Result<()> {
        let mut fixed = 0;
        for id in self.raw_ids("SELECT id FROM notetypes ORDER BY id")? {
            let ntid = NotetypeId(id);
            let field_ords = self.raw_ords("fields", ntid)?;
            let template_ords = self.raw_ords("templates", ntid)?;
            if is_contiguous(&field_ords) && is_contiguous(&template_ords) {
                continue;
            }
            let Ok(Some(mut notetype)) = self.storage.get_notetype(ntid) else {
                continue;
            };
            if !notetype.is_cloze() && !is_contiguous(&template_ords) {
                let remap: HashMap<i64, i64> = template_ords
                    .iter()
                    .enumerate()
                    .map(|(i, &old)| (old, i64::try_from(i).unwrap_or(i64::MAX)))
                    .collect();
                for (card, ord) in self.card_ords_of_notetype(ntid)? {
                    match remap.get(&ord) {
                        None => {
                            self.storage.remove_card_with_grave(card, Usn::PENDING)?;
                        }
                        Some(&new) if new != ord => {
                            self.update_card_row(card, |row| row[C_ORD] = Value::Integer(new))?;
                        }
                        Some(_) => {}
                    }
                }
            }
            for (i, field) in notetype.fields.iter_mut().enumerate() {
                field.ord = Some(u32::try_from(i).unwrap_or(u32::MAX));
            }
            for (i, template) in notetype.templates.iter_mut().enumerate() {
                template.ord = Some(u32::try_from(i).unwrap_or(u32::MAX));
            }
            notetype.mtime = self.now_secs();
            notetype.usn = Usn::PENDING;
            self.storage.put_notetype(&notetype)?;
            fixed += 1;
        }
        if fixed > 0 {
            self.set_schema_modified()?;
        }
        tally.add(keys::NOTETYPE_ORDS_FIXED, fixed);
        Ok(())
    }

    /// Notes whose note type is gone get a recreated "Recovered" note type under the old id,
    /// with enough fields for their content and templates for their cards (Anki recovers
    /// rather than deleting).
    fn check_missing_notetypes(&mut self, tally: &mut Tally) -> Result<()> {
        let mut stmt = self.storage.db().prepare(
            "SELECT n.mid, n.flds, (SELECT max(c.ord) FROM cards c WHERE c.nid = n.id) \
             FROM notes n WHERE n.mid NOT IN (SELECT id FROM notetypes)",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, Value>(1)?,
                    row.get::<_, Option<i64>>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        // mid -> (max field count, max card ord, notes)
        let mut missing: BTreeMap<i64, (usize, i64, u32)> = BTreeMap::new();
        for (mid, flds, max_ord) in rows {
            let fields = match flds {
                Value::Text(t) => t.split('\x1f').count(),
                _ => 1,
            };
            let entry = missing.entry(mid).or_insert((1, 0, 0));
            entry.0 = entry.0.max(fields);
            entry.1 = entry.1.max(max_ord.unwrap_or(0));
            entry.2 += 1;
        }
        let mut notes = 0;
        for (mid, (fields, max_ord, n)) in missing {
            let templates = usize::try_from(max_ord.clamp(0, MAX_CLOZE_ORD)).unwrap_or(0) + 1;
            let mut notetype = recovery_notetype(NotetypeId(mid), fields, templates);
            self.add_notetype_inner(&mut notetype)?;
            notes += n;
        }
        if notes > 0 {
            self.set_schema_modified()?;
        }
        tally.add(keys::MISSING_NOTETYPES, notes);
        Ok(())
    }

    /// Notes with too few fields are padded with empty ones; extra fields are joined into the
    /// last field with `"; "` (Anki).
    fn check_field_counts(&mut self, job: &JobContext, tally: &mut Tally) -> Result<()> {
        let mut field_counts = HashMap::new();
        {
            let mut stmt = self
                .storage
                .db()
                .prepare("SELECT ntid, count() FROM fields GROUP BY ntid")?;
            let rows =
                stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))?;
            for row in rows {
                let (ntid, n) = row?;
                field_counts.insert(ntid, usize::try_from(n).unwrap_or(0));
            }
        }
        let mut fixed = 0;
        let ids = self.raw_ids("SELECT id FROM notes ORDER BY id")?;
        for (i, id) in ids.into_iter().enumerate() {
            if i % PROGRESS_EVERY == 0 {
                job.check_cancelled()?;
            }
            let Some(mut note) = self.storage.get_note(NoteId(id))? else {
                continue;
            };
            let Some(&wanted) = field_counts.get(&note.notetype_id.0) else {
                continue;
            };
            if wanted == 0 || note.fields.len() == wanted {
                continue;
            }
            if note.fields.len() < wanted {
                note.fields.resize(wanted, String::new());
            } else {
                let extra = note.fields.split_off(wanted);
                if let Some(last) = note.fields.last_mut() {
                    for text in extra {
                        last.push_str("; ");
                        last.push_str(&text);
                    }
                }
            }
            note.mtime = self.now_secs();
            note.usn = Usn::PENDING;
            self.update_note_only(&note)?;
            fixed += 1;
        }
        tally.add(keys::FIELD_COUNT_FIXED, fixed);
        Ok(())
    }

    // ---- cards ----------------------------------------------------------------------------

    /// Anki's `update_next_new_position` (`dbcheck.rs`): `nextPos` =
    /// `max_new_card_position().unwrap_or(0)` = `select max(due)+1 from cards where type=0`
    /// (no range filter, `odue` ignored), set on every run, so it can go down as well as up. The
    /// query yields an error (hence `0`) for no new card (NULL) and for a negative result,
    /// because Anki reads it as `u32`. Like Anki, the update is silent: it is not reported as a
    /// problem (`keys::NEXT_POSITION_FIXED` is never emitted).
    fn check_next_position(&mut self) -> Result<()> {
        let max: Option<i64> = self.storage.db().query_row(
            "SELECT CAST(max(due) AS INTEGER) FROM cards WHERE type = 0",
            [],
            |row| row.get(0),
        )?;
        let needed = max.map_or(0, |m| (m + 1).clamp(0, i64::from(u32::MAX)));
        self.put_config_json_if_changed(ConfigKey::NextNewCardPosition.as_str(), &json!(needed))?;
        Ok(())
    }

    /// Anki's `check_card_properties` (`dbcheck.rs`): `fix_card_properties` over every card.
    /// A card whose due/odue changed counts under `dbcheck.invalidDue`, one whose interval
    /// changed under `dbcheck.invalidInterval`, a fixed `mod`/`ord` under
    /// `dbcheck.invalidCardType`.
    fn check_card_properties(&mut self, job: &JobContext, tally: &mut Tally) -> Result<()> {
        let today = i64::from(self.timing_today()?.days_elapsed);
        let ids = self.raw_ids("SELECT id FROM cards ORDER BY id")?;
        let (mut due_fixed, mut ivl_fixed, mut other_fixed) = (0, 0, 0);
        for (i, id) in ids.iter().enumerate() {
            if i % PROGRESS_EVERY == 0 {
                job.check_cancelled()?;
            }
            let Some(mut row) = self.storage.get_row(Table::Cards, &[Value::Integer(*id)])? else {
                continue;
            };
            let ctype = as_int(row.get(C_TYPE)).unwrap_or(-1);
            let queue = as_int(row.get(C_QUEUE)).unwrap_or(-100);
            let home_deck = as_int(row.get(C_ODID)) == Some(0);
            let (due, ivl, other) = fix_card_properties(&mut row, ctype, queue, today, home_deck);
            if !(due || ivl || other) {
                continue;
            }
            due_fixed += u32::from(due);
            ivl_fixed += u32::from(ivl);
            other_fixed += u32::from(other);
            // Each fixing statement sets `mod`/`usn` (Jade also does so for the `mod` cast).
            row[C_MOD] = Value::Integer(self.now_secs().0);
            row[C_USN] = Value::Integer(i64::from(Usn::PENDING.0));
            self.storage.put_row(Table::Cards, &row)?;
        }
        tally.add(keys::INVALID_DUE, due_fixed);
        tally.add(keys::INVALID_INTERVAL, ivl_fixed);
        tally.add(keys::INVALID_CARD_TYPE, other_fixed);
        self.fix_last_review_times(job, tally)
    }

    /// The tail of Anki's `fix_card_properties` (`storage/card/mod.rs`): for every card with
    /// revlog entries (`get_last_revlog_info`, `scheduler/fsrs/memory_state.rs`), `lrt` in
    /// `cards.data` becomes the id (seconds) of its last entry that has a rating and is not
    /// cramming; an unrated Manual entry with `factor = 0` (a reset) clears it. Cards of type
    /// new are skipped. Like Anki's `update_card`, `mod` and `usn` are not touched; a fix marks
    /// the schema modified (`dbcheck.rs` `check_card_properties`: one-way sync).
    fn fix_last_review_times(&mut self, job: &JobContext, tally: &mut Tally) -> Result<()> {
        let mut stmt = self
            .storage
            .db()
            .prepare("SELECT id, cid, ease, factor, type FROM revlog ORDER BY cid, id")?;
        let entries = stmt
            .query_map([], |row| {
                Ok([0, 1, 2, 3, 4].map(|i| row.get::<_, Value>(i).ok()))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        // (cid, last reviewed at), in card order.
        let mut last: Vec<(i64, Option<i64>)> = Vec::new();
        for [id, cid, ease, factor, kind] in &entries {
            let (Some(id), Some(cid)) = (as_int(id.as_ref()), as_int(cid.as_ref())) else {
                continue;
            };
            let ease = as_int(ease.as_ref()).unwrap_or(0);
            let factor = as_int(factor.as_ref()).unwrap_or(0);
            let kind = as_int(kind.as_ref()).unwrap_or(0);
            if last.last().map(|(c, _)| *c) != Some(cid) {
                last.push((cid, None));
            }
            let Some((_, at)) = last.last_mut() else {
                continue;
            };
            let cramming = kind == RevlogReviewKind::Filtered as i64 && factor == 0;
            if ease > 0 && !cramming {
                *at = Some(id / 1000);
            } else if kind == RevlogReviewKind::Manual as i64 && factor == 0 {
                *at = None;
            }
        }
        let mut fixed = 0;
        for (i, (cid, at)) in last.into_iter().enumerate() {
            if i % PROGRESS_EVERY == 0 {
                job.check_cancelled()?;
            }
            let Some(mut row) = self.storage.get_row(Table::Cards, &[Value::Integer(cid)])? else {
                continue;
            };
            if as_int(row.get(C_TYPE)) == Some(CardType::New as i64) {
                continue;
            }
            let text = match row.get(C_DATA) {
                Some(Value::Text(t)) => t.clone(),
                _ => String::new(),
            };
            let mut data = CardData::from_json(&text);
            let at = at.map(TimestampSecs);
            if data.last_review_time == at {
                continue;
            }
            data.last_review_time = at;
            row[C_DATA] = Value::Text(data.to_json());
            self.storage.put_row(Table::Cards, &row)?;
            fixed += 1;
        }
        if fixed > 0 {
            self.set_schema_modified()?;
            tally.add(keys::LAST_REVIEW_TIME_FIXED, fixed);
        }
        Ok(())
    }

    /// Cards without notes are deleted; invalid type/queue, due, ivl and odid are fixed;
    /// missing decks are recreated; cards whose template is gone and duplicate ords (same
    /// note, same ord; the oldest card is kept) are deleted.
    fn check_cards(&mut self, job: &JobContext, tally: &mut Tally) -> Result<()> {
        // Anki's order (`check_database_inner`): `check_card_properties` first, over every
        // card, then orphans, missing decks, filtered cards, templates and duplicate ords.
        self.check_card_properties(job, tally)?;
        let orphans =
            self.raw_ids("SELECT id FROM cards WHERE nid NOT IN (SELECT id FROM notes)")?;
        for &id in &orphans {
            self.storage
                .remove_card_with_grave(CardId(id), Usn::PENDING)?;
        }
        tally.add(keys::CARDS_WITHOUT_NOTES, count(orphans.len()));

        let mut created_decks = HashSet::new();
        let ids = self.raw_ids("SELECT id FROM cards ORDER BY id")?;
        for (i, id) in ids.iter().enumerate() {
            if i % PROGRESS_EVERY == 0 {
                job.check_cancelled()?;
                job.report("dbcheck.progress.cards", count(i), Some(count(ids.len())));
            }
            let Some(mut row) = self.storage.get_row(Table::Cards, &[Value::Integer(*id)])? else {
                continue;
            };
            let original = row.clone();
            let did = as_int(row.get(C_DID)).unwrap_or(0);
            if !self.storage.deck_exists(did)? {
                if did > 0 && created_decks.insert(did) {
                    self.recreate_deck(DeckId(did))?;
                    tally.add(keys::MISSING_DECKS, 1);
                } else if did <= 0 {
                    row[C_DID] = Value::Integer(DeckId::DEFAULT.0);
                    tally.add(keys::MISSING_DECKS, 1);
                }
            }
            let did = as_int(row.get(C_DID)).unwrap_or(DeckId::DEFAULT.0);

            // Original deck: must exist and differ from the current deck.
            let odid = as_int(row.get(C_ODID));
            let odue = as_int(row.get(C_ODUE));
            match odid {
                // Home-deck card: `odue` is `fix_odue.sql`'s business (see
                // `check_card_properties`); Anki does not reset it otherwise.
                Some(0) => {}
                Some(o) if o != did && self.storage.deck_exists(o)? => {}
                _ => {
                    if let Some(d) = odue.filter(|&d| d != 0) {
                        row[C_DUE] = Value::Integer(d);
                    }
                    row[C_ODID] = Value::Integer(0);
                    row[C_ODUE] = Value::Integer(0);
                    tally.add(keys::INVALID_ORIGINAL_DECK, 1);
                }
            }

            // Type and queue.
            let ctype = as_int(row.get(C_TYPE))
                .filter(|t| crate::storage::card_type_from_i64(*t).is_some());
            let ctype = match ctype {
                Some(t) => t,
                None => {
                    row[C_TYPE] = Value::Integer(CardType::New as i64);
                    row[C_QUEUE] = Value::Integer(CardQueue::New as i64);
                    // Jade-only: Anki cannot even load such a card. Put it at the end of
                    // the new queue.
                    row[C_DUE] = Value::Integer(i64::from(self.next_new_card_position()?));
                    tally.add(keys::INVALID_CARD_TYPE, 1);
                    CardType::New as i64
                }
            };
            let queue_valid = as_int(row.get(C_QUEUE))
                .is_some_and(|q| crate::storage::card_queue_from_i64(q).is_some());
            if !queue_valid {
                let queue = match ctype {
                    1 | 3 => CardQueue::Learn,
                    2 => CardQueue::Review,
                    _ => CardQueue::New,
                };
                row[C_QUEUE] = Value::Integer(queue as i64);
                tally.add(keys::INVALID_CARD_TYPE, 1);
            }
            if row != original {
                row[C_MOD] = Value::Integer(self.now_secs().0);
                row[C_USN] = Value::Integer(i64::from(Usn::PENDING.0));
                self.storage.put_row(Table::Cards, &row)?;
            }
        }

        // Cards whose template is gone.
        let templates = self.template_counts()?;
        let mut missing_template = 0;
        let mut stmt = self.storage.db().prepare(
            "SELECT c.id, c.ord, n.mid FROM cards c JOIN notes n ON n.id = c.nid ORDER BY c.id",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, Value>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        for (id, ord, mid) in rows {
            let Some(&(cloze, n)) = templates.get(&mid) else {
                continue;
            };
            // Anki's `remove_cards_without_template` returns early for cloze note types: their
            // cards are never deleted for their ord.
            if cloze {
                continue;
            }
            if !as_int(Some(&ord)).is_some_and(|o| (0..n).contains(&o)) {
                self.storage
                    .remove_card_with_grave(CardId(id), Usn::PENDING)?;
                missing_template += 1;
            }
        }
        tally.add(keys::CARDS_WITH_MISSING_TEMPLATE, missing_template);

        let duplicates = self.raw_ids(
            "SELECT c.id FROM cards c WHERE EXISTS (SELECT 1 FROM cards d \
             WHERE d.nid = c.nid AND d.ord = c.ord AND d.id < c.id)",
        )?;
        for &id in &duplicates {
            self.storage
                .remove_card_with_grave(CardId(id), Usn::PENDING)?;
        }
        tally.add(keys::DUPLICATE_ORDS, count(duplicates.len()));
        Ok(())
    }

    /// Generates every note's missing cards, as Anki's `check_notetypes` does for each note
    /// (`update_note_inner_generating_cards`, rslib/src/dbcheck.rs:242-308, ->
    /// `generate_cards_for_existing_note`, rslib/src/notetype/cardgen.rs:243-250). Deck per
    /// card: template override -> the deck all the note's cards share -> the note type's
    /// `_nt_<ntid>_lastDeck` (rslib/src/config/notetype.rs:61-64) -> Default; a missing or
    /// filtered deck means Default. Silent, like Anki, except the Jade-only
    /// `dbcheck.notesWithoutCards` line for notes that had no card at all. Returns the number of
    /// cards added.
    fn check_missing_cards(&mut self, job: &JobContext, tally: &mut Tally) -> Result<u32> {
        let mut added = 0u32;
        let mut without_cards = 0u32;
        let mut seen = 0usize;
        let mut skipped = 0u32;
        for ntid in self.raw_ids("SELECT id FROM notetypes ORDER BY id")? {
            let ntid = NotetypeId(ntid);
            let note_ids = self.raw_note_ids_of_notetype(ntid)?;
            if note_ids.is_empty() {
                continue;
            }
            // A note type that can't be decoded is skipped (and reported), as
            // `check_notetype_ords` and `template_counts` skip it: one bad row must not roll
            // back every other repair. A real database error still stops the check.
            let notetype = match self.get_notetype(ntid) {
                Ok(Some(notetype)) => notetype,
                Ok(None) => continue,
                Err(err) => {
                    self.skip_if_decode_error(err, ntid, NOTETYPE_ROWS)?;
                    skipped += 1;
                    continue;
                }
            };
            let last_deck = self
                .last_deck_added_to_for_notetype(ntid)?
                .unwrap_or(DeckId::DEFAULT);
            let ctx = CardGenContext::new(&notetype);
            let templates = notetype.templates.len();
            // A card row that doesn't decode skips the note type the same way.
            let existing = match self.existing_cards_for_notetype(ntid) {
                Ok(existing) => existing,
                Err(err) => {
                    self.skip_if_decode_error(err, ntid, NOTETYPE_CARD_ROWS)?;
                    skipped += 1;
                    continue;
                }
            };
            let mut existing = existing.into_iter().peekable();
            for nid in note_ids {
                if seen.is_multiple_of(PROGRESS_EVERY) {
                    job.check_cancelled()?;
                }
                seen += 1;
                // Both lists are in note id order; notes without cards are not in `existing`.
                while existing.next_if(|(id, _)| id.0 < nid.0).is_some() {}
                let cards = existing
                    .next_if(|(id, _)| *id == nid)
                    .map(|(_, cards)| cards)
                    .unwrap_or_default();
                // As Anki's `generate_cards_for_notetype`: after `check_cards` a normal note
                // has one card per ord, so as many cards as templates means none is missing.
                // Not with no templates: a note without cards still gets card 0.
                if !notetype.is_cloze() && templates > 0 && cards.len() == templates {
                    continue;
                }
                let Some(note) = self.storage.get_note(nid)? else {
                    continue;
                };
                let n = self.generate_cards_for_note_with(&ctx, &note, &cards, last_deck)?;
                if n > 0 && cards.is_empty() {
                    without_cards += 1;
                }
                added = added.saturating_add(n);
            }
        }
        tally.add(keys::NOTES_WITHOUT_CARDS, without_cards);
        tally.add(keys::NOTETYPES_SKIPPED, skipped);
        Ok(added)
    }

    /// Anki's `check_revlog` (dbcheck.rs:421-428) running `storage/revlog/fix_props.sql`:
    /// `ivl`/`lastIvl` rounded and clamped to i32, `time` to `0..=i32::MAX`, and a learning
    /// (type 0) row with `time = 0 AND ease = 0` becomes Rescheduled (5). The WHERE and the new
    /// values are Anki's own expressions, evaluated by SQLite (every CASE reads the old values,
    /// so a `time` of 0.3 keeps type 0). One query reads each changed row whole, in
    /// `Table::Revlog` column order, and it is written back through `put_row` for undo. `usn` is
    /// left alone, as in Anki (revlog has no `mod`); a fix marks the schema modified.
    fn check_revlog(&mut self, job: &JobContext, tally: &mut Tally) -> Result<()> {
        const IVL: &str = "min(max(round(ivl), -2147483648), 2147483647)";
        const LAST_IVL: &str = "min(max(round(lastIvl), -2147483648), 2147483647)";
        const TIME: &str = "min(max(round(time), 0), 2147483647)";
        const KIND: &str = "(CASE WHEN type = 0 AND time = 0 AND ease = 0 THEN 5 ELSE type END)";
        // `round()` returns a REAL, which the integer column stores as an INTEGER: the CASTs
        // make the undo after-image what is stored. `type` is either 5 or the stored value.
        let sql = format!(
            "SELECT id, cid, usn, ease, CAST({IVL} AS INTEGER), CAST({LAST_IVL} AS INTEGER), \
             factor, CAST({TIME} AS INTEGER), {KIND} FROM revlog \
             WHERE ivl != {IVL} OR lastIvl != {LAST_IVL} OR time != {TIME} OR type != {KIND} \
             ORDER BY id"
        );
        let width = Table::Revlog.columns().len();
        let mut stmt = self.storage.db().prepare(&sql)?;
        let rows = stmt
            .query_map([], |row| {
                (0..width)
                    .map(|i| row.get::<_, Value>(i))
                    .collect::<rusqlite::Result<Vec<_>>>()
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        for (i, row) in rows.iter().enumerate() {
            if i % PROGRESS_EVERY == 0 {
                job.check_cancelled()?;
            }
            self.storage.put_row(Table::Revlog, row)?;
        }
        if !rows.is_empty() {
            self.set_schema_modified()?;
            tally.add(keys::REVLOG_PROPERTIES_FIXED, count(rows.len()));
        }
        Ok(())
    }

    /// `Ok(())` when `err` is a decode error (the stored values don't make a valid note type or
    /// card), so the caller may skip the note type; otherwise the error to stop the check with.
    /// Every storage error is an `AppErrorKind::Db` with SQLite's or the decoder's text, so the
    /// two are told apart by reading the same rows again as plain SQLite values (no decoding):
    /// if that read fails too, its error (I/O, corruption, ...) is returned.
    pub(super) fn skip_if_decode_error(
        &self,
        err: AppError,
        ntid: NotetypeId,
        probes: &[&str],
    ) -> Result<()> {
        if err.kind != AppErrorKind::Db {
            return Err(err);
        }
        for sql in probes {
            let mut stmt = self.storage.db().prepare(sql)?;
            let columns = stmt.column_count();
            let mut rows = stmt.query([ntid.0])?;
            while let Some(row) = rows.next()? {
                for i in 0..columns {
                    row.get::<_, Value>(i)?;
                }
            }
        }
        Ok(())
    }

    // ---- tags -----------------------------------------------------------------------------

    /// Registers every tag used by a note and drops registry rows no note uses. Tags with too many
    /// levels are flattened first.
    fn check_tags(&mut self, tally: &mut Tally) -> Result<()> {
        tally.add(keys::TAGS_REMOVED, self.flatten_deep_tags()?);
        let mut used = Vec::new();
        {
            let mut stmt = self
                .storage
                .db()
                .prepare("SELECT DISTINCT tags FROM notes WHERE tags != ''")?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            for row in rows {
                used.extend(split_tags(&row?));
            }
        }
        let mut added = 0;
        for tag in used {
            if let Some((_, true)) = self.register_tag_inner(&tag, false)? {
                added += 1;
            }
        }
        tally.add(keys::TAGS_ADDED, added);
        let removed = self.clear_unused_tags_inner()?;
        tally.add(keys::TAGS_REMOVED, removed);
        Ok(())
    }

    // ---- raw helpers ----------------------------------------------------------------------

    fn raw_note_ids_of_notetype(&self, ntid: NotetypeId) -> Result<Vec<NoteId>> {
        let mut stmt = self
            .storage
            .db()
            .prepare("SELECT id FROM notes WHERE mid = ?1 ORDER BY id")?;
        let ids = stmt
            .query_map([ntid.0], |row| Ok(NoteId(row.get::<_, i64>(0)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ids)
    }

    fn raw_ids(&self, sql: &str) -> Result<Vec<i64>> {
        let mut stmt = self.storage.db().prepare(sql)?;
        let ids = stmt
            .query_map([], |row| row.get::<_, i64>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ids)
    }

    /// `(id, name)` rows; a name that isn't UTF-8 text reads as `None`.
    fn raw_id_names(&self, sql: &str) -> Result<Vec<(i64, Option<String>)>> {
        let mut stmt = self.storage.db().prepare(sql)?;
        let rows = stmt
            .query_map([], |row| {
                let name = match row.get::<_, Value>(1)? {
                    Value::Text(t) => Some(t),
                    Value::Blob(b) => String::from_utf8(b).ok(),
                    _ => None,
                };
                Ok((row.get::<_, i64>(0)?, name))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    fn raw_exists(&self, sql: &str, param: &str) -> Result<bool> {
        let mut stmt = self.storage.db().prepare(sql)?;
        Ok(stmt.exists([param])?)
    }

    fn raw_ords(&self, table: &str, ntid: NotetypeId) -> Result<Vec<i64>> {
        let mut stmt = self.storage.db().prepare(&format!(
            "SELECT ord FROM {table} WHERE ntid = ?1 ORDER BY ord"
        ))?;
        let ords = stmt
            .query_map([ntid.0], |row| row.get::<_, i64>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ords)
    }

    fn card_ords_of_notetype(&self, ntid: NotetypeId) -> Result<Vec<(CardId, i64)>> {
        let mut stmt = self.storage.db().prepare(
            "SELECT c.id, c.ord FROM cards c JOIN notes n ON n.id = c.nid WHERE n.mid = ?1 \
             ORDER BY c.id",
        )?;
        let rows = stmt
            .query_map([ntid.0], |row| {
                Ok((CardId(row.get::<_, i64>(0)?), row.get::<_, i64>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Note type id → (is cloze, template count), for readable note types with templates.
    fn template_counts(&self) -> Result<HashMap<i64, (bool, i64)>> {
        let mut out = HashMap::new();
        for id in self.raw_ids("SELECT id FROM notetypes")? {
            if let Ok(Some(nt)) = self.storage.get_notetype(NotetypeId(id))
                && !nt.templates.is_empty()
            {
                let n = i64::try_from(nt.templates.len()).unwrap_or(i64::MAX);
                out.insert(id, (nt.is_cloze(), n));
            }
        }
        Ok(out)
    }

    /// Rewrites one card row (mtime now, usn −1) through the row helpers.
    fn update_card_row(&mut self, id: CardId, edit: impl FnOnce(&mut Vec<Value>)) -> Result<()> {
        let Some(mut row) = self
            .storage
            .get_row(Table::Cards, &[Value::Integer(id.0)])?
        else {
            return Ok(());
        };
        edit(&mut row);
        row[C_MOD] = Value::Integer(self.now_secs().0);
        row[C_USN] = Value::Integer(i64::from(Usn::PENDING.0));
        self.storage.put_row(Table::Cards, &row)?;
        Ok(())
    }
}

impl crate::storage::SqliteStorage {
    /// True if `PRAGMA integrity_check` reports `ok`; false too when the file is too damaged for
    /// the check to finish.
    pub(crate) fn integrity_ok(&self) -> Result<bool> {
        let report = || {
            self.db()
                .prepare("PRAGMA integrity_check")?
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()
        };
        match report() {
            Ok(rows) => Ok(rows.len() == 1 && rows.first().is_some_and(|r| r == "ok")),
            Err(err) if means_damage(&err) => Ok(false),
            Err(err) => Err(err.into()),
        }
    }
}

fn is_contiguous(ords: &[i64]) -> bool {
    ords.iter()
        .enumerate()
        .all(|(i, &ord)| i64::try_from(i).is_ok_and(|i| i == ord))
}

fn recovered_deck(id: DeckId, now: crate::time::TimestampSecs) -> Deck {
    Deck {
        id,
        name: String::new(),
        mtime: now,
        usn: Usn::PENDING,
        common: DeckCommon::default(),
        kind: DeckKind::Normal(NormalDeck::default()),
    }
}

/// A plain note type with fields "1".."n" and `templates` cards showing field 1.
fn recovery_notetype(id: NotetypeId, fields: usize, templates: usize) -> Notetype {
    Notetype {
        id,
        name: RECOVERED_NAME.to_owned(),
        fields: (1..=fields.max(1))
            .map(|i| NoteField {
                name: i.to_string(),
                // Anki's `recover_notetype` adds through `add_field` / `add_template`, which give
                // random ids (rslib/src/dbcheck.rs:395-415; CCR-FIELD-ID).
                config: crate::notetype::NoteFieldConfig {
                    id: crate::notetype::config_id::random(),
                    ..Default::default()
                },
                ..NoteField::default()
            })
            .collect(),
        templates: (1..=templates.max(1))
            .map(|i| CardTemplate {
                name: format!("Card {i}"),
                config: CardTemplateConfig {
                    q_format: "{{1}}".to_owned(),
                    a_format: "{{FrontSide}}".to_owned(),
                    id: crate::notetype::config_id::random(),
                    ..CardTemplateConfig::default()
                },
                ..CardTemplate::default()
            })
            .collect(),
        config: crate::notetype::NotetypeConfig {
            kind: NotetypeKind::Normal,
            ..Default::default()
        },
        ..Notetype::default()
    }
}

/// Defaults of the config keys Check Database knows the type of (ANALYSIS §3.5).
fn config_defaults(local_offset: i32) -> HashMap<&'static str, serde_json::Value> {
    let mut map: HashMap<&'static str, serde_json::Value> = [
        (ConfigKey::Rollover, json!(4)),
        (ConfigKey::LearnAheadSecs, json!(1200)),
        (ConfigKey::CurrentDeckId, json!(DeckId::DEFAULT.0)),
        (ConfigKey::NextNewCardPosition, json!(1)),
        (ConfigKey::NewSpread, json!(0)),
        (ConfigKey::CreationOffset, json!(local_offset)),
        (ConfigKey::LocalOffset, json!(local_offset)),
        (ConfigKey::SchedulerVersion, json!(2)),
        (ConfigKey::AnswerTimeLimitSecs, json!(0)),
        (ConfigKey::BrowserSortColumn, json!("noteFld")),
        (ConfigKey::BrowserSortBackwards, json!(false)),
        (ConfigKey::Backups, BackupLimits::default().to_stored()),
    ]
    .into_iter()
    .map(|(k, v)| (k.as_str(), v))
    .collect();
    for (key, default) in [
        (BoolKey::Fsrs, true),
        (BoolKey::Sched2021, true),
        (BoolKey::AddToCurrentDeck, true),
        (BoolKey::NewCardsIgnoreReviewLimit, false),
        (BoolKey::ApplyAllParentLimits, false),
        (BoolKey::LoadBalancerEnabled, true),
        (BoolKey::FsrsShortTermWithStepsEnabled, false),
        (BoolKey::FsrsHealthCheck, true),
        (BoolKey::BrowserNotesMode, false),
        (BoolKey::HideAudioPlayButtons, false),
        (BoolKey::InterruptAudioWhenAnswering, true),
        (BoolKey::PasteImagesAsPng, false),
        (BoolKey::PasteStripsFormatting, false),
    ] {
        map.insert(key.as_str(), json!(default));
    }
    map.insert("activeDecks", json!([DeckId::DEFAULT.0]));
    map.insert("estTimes", json!(true));
    map.insert("dueCounts", json!(true));
    map.insert("dayLearnFirst", json!(false));
    map
}

/// True if `value` has the JSON type of `default` (integers must be integers; `backups` must
/// decode as [`BackupLimits`]).
fn same_json_kind(value: &serde_json::Value, default: &serde_json::Value, key: &str) -> bool {
    use serde_json::Value as J;
    if key == ConfigKey::Backups.as_str() {
        return BackupLimits::from_stored(value.clone()).is_some();
    }
    match (value, default) {
        (J::Bool(_), J::Bool(_)) | (J::String(_), J::String(_)) | (J::Array(_), J::Array(_)) => {
            true
        }
        (J::Number(n), J::Number(_)) => n.is_i64() || n.is_u64(),
        _ => false,
    }
}

#[cfg(test)]
mod damage_tests {
    use rusqlite::ffi;

    use super::means_damage;

    #[test]
    fn only_a_corrupt_file_counts_as_damaged() {
        let damage =
            |code| means_damage(&rusqlite::Error::SqliteFailure(ffi::Error::new(code), None));
        assert!(damage(ffi::SQLITE_CORRUPT) && damage(ffi::SQLITE_NOTADB));
        for other in [
            ffi::SQLITE_IOERR,
            ffi::SQLITE_NOMEM,
            ffi::SQLITE_BUSY,
            ffi::SQLITE_FULL,
            ffi::SQLITE_CANTOPEN,
        ] {
            assert!(!damage(other), "{other}");
        }
    }
}
