//! Typed access to the `config` table (ANALYSIS §3.5). Values are JSON.
//!
//! Owner: core-storage (P01.03). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::edits::apply_edits;
use crate::error::{AppError, Result};
use crate::ids::{DeckId, NotetypeId, Usn};
use crate::ops::{Op, OpChanges, OpOutput};

/// Non-boolean config keys with their exact JSON key names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ConfigKey {
    /// `rollover`: hour (0–23) a study day starts. Default 4.
    Rollover,
    /// `collapseTime`: learn-ahead limit, seconds. Default 1200.
    LearnAheadSecs,
    /// `curDeck`: selected deck. Default 1.
    CurrentDeckId,
    /// `curModel`: last used note type.
    CurrentNotetypeId,
    /// `nextPos`: next new-card position. Default 1.
    NextNewCardPosition,
    /// `newSpread`: legacy new/review mix. Default 0.
    NewSpread,
    /// `creationOffset`: UTC offset at creation, minutes west.
    CreationOffset,
    /// `localOffset`: current UTC offset, minutes west.
    LocalOffset,
    /// `schedVer`: scheduler version. Default 2.
    SchedulerVersion,
    /// `timeLim`: session time limit, seconds (0 = off).
    AnswerTimeLimitSecs,
    /// `sortType`: browser sort column.
    BrowserSortColumn,
    /// `sortBackwards`: browser sort direction.
    BrowserSortBackwards,
    /// `lastUnburied`: day number of the last automatic unbury.
    LastUnburiedDay,
    /// `backups`: retention limits.
    Backups,
    /// `lastSyncUsn` / media usn bookkeeping is owned by sync (P13.06).
    LastSyncUsn,
}

impl ConfigKey {
    /// The JSON key stored in the `config` table.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Rollover => "rollover",
            Self::LearnAheadSecs => "collapseTime",
            Self::CurrentDeckId => "curDeck",
            Self::CurrentNotetypeId => "curModel",
            Self::NextNewCardPosition => "nextPos",
            Self::NewSpread => "newSpread",
            Self::CreationOffset => "creationOffset",
            Self::LocalOffset => "localOffset",
            Self::SchedulerVersion => "schedVer",
            Self::AnswerTimeLimitSecs => "timeLim",
            Self::BrowserSortColumn => "sortType",
            Self::BrowserSortBackwards => "sortBackwards",
            Self::LastUnburiedDay => "lastUnburied",
            Self::Backups => "backups",
            Self::LastSyncUsn => "lastSyncUsn",
        }
    }
}

/// Boolean config keys with their exact JSON key names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BoolKey {
    /// `fsrs`: global FSRS switch. Default `true` for new collections (owner decision).
    Fsrs,
    /// `sched2021`: v3 scheduler marker. Default true.
    Sched2021,
    /// `addToCur`: add cards to the current deck. Default true.
    AddToCurrentDeck,
    /// `newCardsIgnoreReviewLimit`. Default false.
    NewCardsIgnoreReviewLimit,
    /// `applyAllParentLimits`. Default false.
    ApplyAllParentLimits,
    /// `loadBalancerEnabled` (P04.05). Default true (A-Q14: Anki 26.09.4 reads a missing key as true).
    LoadBalancerEnabled,
    /// `fsrsShortTermWithStepsEnabled`. Default false.
    FsrsShortTermWithStepsEnabled,
    /// `fsrsHealthCheck`. Default true.
    FsrsHealthCheck,
    /// `browserTableShowNotesMode`: browser in notes mode. Default false.
    BrowserNotesMode,
    /// `hideAudioPlayButtons`. Default false.
    HideAudioPlayButtons,
    /// `interruptAudioWhenAnswering`. Default true.
    InterruptAudioWhenAnswering,
    /// `pasteImagesAsPng`. Default false.
    PasteImagesAsPng,
    /// `pasteStripsFormatting`. Default false.
    PasteStripsFormatting,
    /// `ignoreAccentsInSearch`: unqualified, `sc:` and `w:` searches ignore accents
    /// (ANALYSIS §16). Default false.
    IgnoreAccentsInSearch,
}

impl BoolKey {
    /// The JSON key stored in the `config` table.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Fsrs => "fsrs",
            Self::Sched2021 => "sched2021",
            Self::AddToCurrentDeck => "addToCur",
            Self::NewCardsIgnoreReviewLimit => "newCardsIgnoreReviewLimit",
            Self::ApplyAllParentLimits => "applyAllParentLimits",
            Self::LoadBalancerEnabled => "loadBalancerEnabled",
            Self::FsrsShortTermWithStepsEnabled => "fsrsShortTermWithStepsEnabled",
            Self::FsrsHealthCheck => "fsrsHealthCheck",
            Self::BrowserNotesMode => "browserTableShowNotesMode",
            Self::HideAudioPlayButtons => "hideAudioPlayButtons",
            Self::InterruptAudioWhenAnswering => "interruptAudioWhenAnswering",
            Self::PasteImagesAsPng => "pasteImagesAsPng",
            Self::PasteStripsFormatting => "pasteStripsFormatting",
            Self::IgnoreAccentsInSearch => "ignoreAccentsInSearch",
        }
    }
}

/// Backup retention (ANALYSIS §3.5 `backups`, ADR-0008).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BackupLimits {
    /// Daily backups kept. Default 12.
    pub daily: u32,
    /// Weekly backups kept. Default 10.
    pub weekly: u32,
    /// Monthly backups kept. Default 9.
    pub monthly: u32,
    /// Minimum minutes between automatic backups. Default 30.
    pub minimum_interval_mins: u32,
}

impl Default for BackupLimits {
    fn default() -> Self {
        Self {
            daily: 12,
            weekly: 10,
            monthly: 9,
            minimum_interval_mins: 30,
        }
    }
}

/// [`BackupLimits`] as the collection stores them: Anki's field names (checked with 26.09.4, which
/// ignores the whole value when one is missing). Jade wrote `minimumIntervalMins` at first.
#[derive(Serialize, Deserialize)]
struct StoredBackupLimits {
    daily: u32,
    weekly: u32,
    monthly: u32,
    #[serde(alias = "minimumIntervalMins")]
    minimum_interval_mins: u32,
}

impl BackupLimits {
    /// The `backups` config value. The `Serialize` of this type is the IPC shape.
    pub(crate) fn to_stored(self) -> serde_json::Value {
        serde_json::json!(StoredBackupLimits {
            daily: self.daily,
            weekly: self.weekly,
            monthly: self.monthly,
            minimum_interval_mins: self.minimum_interval_mins,
        })
    }

    /// Reads a `backups` config value; `None` when it isn't one.
    pub(crate) fn from_stored(value: serde_json::Value) -> Option<Self> {
        let stored: StoredBackupLimits = serde_json::from_value(value).ok()?;
        Some(Self {
            daily: stored.daily,
            weekly: stored.weekly,
            monthly: stored.monthly,
            minimum_interval_mins: stored.minimum_interval_mins,
        })
    }
}

/// Settings shown in the Preferences window (P11.15), read and written as one object.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    /// Rollover hour 0–23.
    pub rollover: u8,
    /// Learn-ahead limit in minutes.
    pub learn_ahead_mins: u32,
    /// Session time limit in minutes (0 = off).
    pub time_limit_mins: u32,
    /// Add cards to the current deck rather than the note type's last deck.
    pub add_to_current_deck: bool,
    /// New cards ignore the review limit.
    pub new_cards_ignore_review_limit: bool,
    /// Apply all parent limits.
    pub apply_all_parent_limits: bool,
    /// FSRS on for the collection.
    pub fsrs: bool,
    /// Load balancer on.
    pub load_balancer: bool,
    /// Backup retention.
    pub backups: BackupLimits,
}

impl Collection {
    /// Raw JSON value of `key`, or `None` if unset.
    ///
    /// A stored value that is not valid JSON also reads as `None` (tolerant, like Anki).
    pub fn get_config_json(&self, key: &str) -> Result<Option<serde_json::Value>> {
        Ok(self
            .storage
            .get_config_text(key)?
            .and_then(|text| serde_json::from_str(&text).ok()))
    }

    /// Sets a raw JSON value under any key (UI-only keys such as `savedSearches`); undoable op.
    pub fn set_config_json(&mut self, key: &str, value: serde_json::Value) -> Result<OpOutput<()>> {
        check_config_key(key)?;
        self.config_op(|col| col.put_config_json(key, &value))
    }

    /// [`Collection::set_config_json`] without an undo entry (Anki: `undoable: false`), for UI
    /// memory such as the Add window's pins. Unlike Anki's it leaves both undo stacks alone.
    pub fn set_config_json_no_undo(
        &mut self,
        key: &str,
        value: serde_json::Value,
    ) -> Result<OpOutput<()>> {
        check_config_key(key)?;
        self.transact_keeping_undo(Op::UpdateConfig, |col| {
            let changes = col.put_config_json(key, &value)?;
            col.mark_changes(&changes);
            Ok(())
        })
    }

    /// Writes a changed value and reports the flags of the change.
    fn put_config_json(&mut self, key: &str, value: &serde_json::Value) -> Result<OpChanges> {
        let changed = self.put_config_json_if_changed(key, value)?;
        Ok(config_changes(changed, affects_study_queues(key)))
    }

    /// Removes a key; undoable op.
    pub fn remove_config(&mut self, key: &str) -> Result<OpOutput<()>> {
        let key = key.to_owned();
        self.config_op(move |col| {
            let removed = col.storage.remove_config_key(&key)?;
            Ok(config_changes(removed, affects_study_queues(&key)))
        })
    }

    /// Typed getter; missing or invalid values yield `None` (callers apply defaults).
    pub fn get_config<T: serde::de::DeserializeOwned>(&self, key: ConfigKey) -> Result<Option<T>> {
        Ok(self
            .get_config_json(key.as_str())?
            .and_then(|value| serde_json::from_value(value).ok()))
    }

    /// Sets `key` (marks `usn = -1`, bumps `mtime_secs`). Call inside `transact`.
    pub fn set_config<T: Serialize>(&mut self, key: ConfigKey, value: &T) -> Result<()> {
        let json = serde_json::to_string(value)?;
        self.write_config_text(key.as_str(), &json)
    }

    /// Boolean getter with the documented default.
    pub fn get_bool(&self, key: BoolKey) -> Result<bool> {
        Ok(self
            .get_config_json(key.as_str())?
            .and_then(|value| value.as_bool())
            .unwrap_or_else(|| key.default_value()))
    }

    /// Sets a boolean key as an undoable op.
    pub fn set_bool(&mut self, key: BoolKey, value: bool) -> Result<OpOutput<()>> {
        self.config_op(move |col| {
            let changed = col.put_config_json_if_changed(key.as_str(), &value.into())?;
            if changed && key == BoolKey::Fsrs {
                // Deferred: toggling FSRS fills or clears every card's memory state, which the
                // app runs as a job (A-HOOK-FSRS); only the marker joins this op.
                col.mark_fsrs_recompute_all()?;
            }
            Ok(config_changes(changed, affects_study_queues(key.as_str())))
        })
    }

    /// Rollover hour, default 4, clamped to 0–23.
    ///
    /// Like Anki's `get_rollover`: values above 23 read as 23; values that are not a `u8`
    /// (negative, fractional, text) read as the default.
    pub fn rollover_hour(&self) -> Result<u8> {
        Ok(self
            .get_config::<u8>(ConfigKey::Rollover)?
            .map_or(DEFAULT_ROLLOVER_HOUR, |hour| hour.min(MAX_ROLLOVER_HOUR)))
    }

    /// Learn-ahead limit in seconds, default 1200.
    pub fn learn_ahead_secs(&self) -> Result<u32> {
        Ok(self
            .get_config(ConfigKey::LearnAheadSecs)?
            .unwrap_or(DEFAULT_LEARN_AHEAD_SECS))
    }

    /// Currently selected deck, default `DeckId::DEFAULT`.
    pub fn current_deck_id(&self) -> Result<DeckId> {
        Ok(self
            .get_config(ConfigKey::CurrentDeckId)?
            .unwrap_or(DeckId::DEFAULT))
    }

    /// Last used note type, if any.
    pub fn current_notetype_id(&self) -> Result<Option<NotetypeId>> {
        self.get_config(ConfigKey::CurrentNotetypeId)
    }

    /// Returns `nextPos` and increments it (new-card positions). Call inside `transact`.
    pub fn next_new_card_position(&mut self) -> Result<u32> {
        let position: u32 = self
            .get_config(ConfigKey::NextNewCardPosition)?
            .unwrap_or(DEFAULT_NEXT_POSITION);
        // Anki wraps rather than failing; 4 billion new cards is not a practical concern.
        self.set_config(ConfigKey::NextNewCardPosition, &position.wrapping_add(1))?;
        Ok(position)
    }

    /// Backup retention, default 12/10/9/30.
    pub fn backup_limits(&self) -> Result<BackupLimits> {
        Ok(self
            .get_config_json(ConfigKey::Backups.as_str())?
            .and_then(BackupLimits::from_stored)
            .unwrap_or_default())
    }

    /// All Preferences-window settings.
    pub fn get_preferences(&self) -> Result<Preferences> {
        Ok(Preferences {
            rollover: self.rollover_hour()?,
            learn_ahead_mins: self.learn_ahead_secs()? / 60,
            time_limit_mins: self
                .get_config::<u32>(ConfigKey::AnswerTimeLimitSecs)?
                .unwrap_or(0)
                / 60,
            add_to_current_deck: self.get_bool(BoolKey::AddToCurrentDeck)?,
            new_cards_ignore_review_limit: self.get_bool(BoolKey::NewCardsIgnoreReviewLimit)?,
            apply_all_parent_limits: self.get_bool(BoolKey::ApplyAllParentLimits)?,
            fsrs: self.get_bool(BoolKey::Fsrs)?,
            load_balancer: self.get_bool(BoolKey::LoadBalancerEnabled)?,
            backups: self.backup_limits()?,
        })
    }

    /// [`Self::set_preferences`] for a window that read them as `base` a while ago: only what
    /// `prefs` changed from `base` is saved, so a setting changed elsewhere meanwhile stays.
    pub fn save_preferences_edits(
        &mut self,
        prefs: Preferences,
        base: &Preferences,
    ) -> Result<OpOutput<()>> {
        let mut current = self.get_preferences()?;
        // Each backup limit is a setting of its own on the screen.
        apply_edits!(
            BackupLimits { daily, weekly, monthly, minimum_interval_mins },
            prefs.backups, base.backups => current.backups
        );
        let prefs = Preferences {
            backups: base.backups,
            ..prefs
        };
        apply_edits!(
            Preferences {
                rollover,
                learn_ahead_mins,
                time_limit_mins,
                add_to_current_deck,
                new_cards_ignore_review_limit,
                apply_all_parent_limits,
                fsrs,
                load_balancer,
                backups,
            },
            prefs, base => current
        );
        self.set_preferences(current)
    }

    /// Saves Preferences-window settings as one undoable op.
    ///
    /// Only settings that differ from the current (effective) preferences are written, so an
    /// unchanged save reports no changes and leaves sync state (`usn`) untouched. A rollover
    /// above 23, or minute values that overflow when converted to seconds, are rejected with
    /// `InvalidInput` before anything is written.
    pub fn set_preferences(&mut self, prefs: Preferences) -> Result<OpOutput<()>> {
        if prefs.rollover > MAX_ROLLOVER_HOUR {
            return Err(AppError::invalid_input(format!(
                "rollover hour must be 0–23, got {}",
                prefs.rollover
            )));
        }
        let to_secs = |mins: u32, what: &str| {
            mins.checked_mul(60)
                .ok_or_else(|| AppError::invalid_input(format!("{what} is too large: {mins} min")))
        };
        let learn_ahead_secs = to_secs(prefs.learn_ahead_mins, "learn-ahead limit")?;
        let time_limit_secs = to_secs(prefs.time_limit_mins, "time limit")?;
        let old = self.get_preferences()?;
        let candidates: [(bool, &str, serde_json::Value); 9] = [
            (
                old.rollover != prefs.rollover,
                ConfigKey::Rollover.as_str(),
                prefs.rollover.into(),
            ),
            (
                old.learn_ahead_mins != prefs.learn_ahead_mins,
                ConfigKey::LearnAheadSecs.as_str(),
                learn_ahead_secs.into(),
            ),
            (
                old.time_limit_mins != prefs.time_limit_mins,
                ConfigKey::AnswerTimeLimitSecs.as_str(),
                time_limit_secs.into(),
            ),
            (
                old.add_to_current_deck != prefs.add_to_current_deck,
                BoolKey::AddToCurrentDeck.as_str(),
                prefs.add_to_current_deck.into(),
            ),
            (
                old.new_cards_ignore_review_limit != prefs.new_cards_ignore_review_limit,
                BoolKey::NewCardsIgnoreReviewLimit.as_str(),
                prefs.new_cards_ignore_review_limit.into(),
            ),
            (
                old.apply_all_parent_limits != prefs.apply_all_parent_limits,
                BoolKey::ApplyAllParentLimits.as_str(),
                prefs.apply_all_parent_limits.into(),
            ),
            (
                old.fsrs != prefs.fsrs,
                BoolKey::Fsrs.as_str(),
                prefs.fsrs.into(),
            ),
            (
                old.load_balancer != prefs.load_balancer,
                BoolKey::LoadBalancerEnabled.as_str(),
                prefs.load_balancer.into(),
            ),
            (
                old.backups != prefs.backups,
                ConfigKey::Backups.as_str(),
                prefs.backups.to_stored(),
            ),
        ];
        self.config_op(move |col| {
            let mut changes = OpChanges::none();
            for (_, key, value) in candidates.iter().filter(|(differs, ..)| *differs) {
                let changed = col.put_config_json_if_changed(key, value)?;
                changes = changes.merged(&config_changes(changed, affects_study_queues(key)));
            }
            if old.fsrs != prefs.fsrs {
                // Deferred, as in `set_bool` (A-HOOK-FSRS).
                col.mark_fsrs_recompute_all()?;
            }
            Ok(changes)
        })
    }

    /// The deck the note type's notes were last added to (`_nt_<id>_lastDeck`), as Anki's
    /// `get_last_deck_added_to_for_notetype` (rslib/src/config/notetype.rs:61-64). Card
    /// generation falls back on Default when it is unset or not a normal deck.
    pub(crate) fn last_deck_added_to_for_notetype(&self, id: NotetypeId) -> Result<Option<DeckId>> {
        Ok(self
            .get_config_json(&format!("_nt_{}_lastDeck", id.0))?
            .and_then(|value| value.as_i64())
            .map(DeckId))
    }

    /// The note type last added to the deck (`_deck_<did>_lastNotetype`), as the reference
    /// `get_last_notetype_for_deck` (rslib/src/config/deck.rs:28-31). A value that isn't a number
    /// reads as unset (`get_config_optional`, rslib/src/config/mod.rs:109-120).
    pub(crate) fn last_notetype_for_deck(&self, did: DeckId) -> Result<Option<NotetypeId>> {
        Ok(self
            .get_config_json(&format!("_deck_{}_lastNotetype", did.0))?
            .and_then(|value| value.as_i64())
            .map(NotetypeId))
    }

    /// Records an add of a note of type `ntid` to `did`, as Anki's `add_note_inner`
    /// (rslib/src/notes/mod.rs:389-391): the note type's last deck, the deck's last note type
    /// (`_deck_<did>_lastNotetype`, config/deck.rs:33-40) and the current note type. Each key is
    /// written only if it changes (Anki `set_config_undoable`). Call inside `transact`.
    pub(crate) fn record_note_added(&mut self, ntid: NotetypeId, did: DeckId) -> Result<()> {
        let ntid_json = serde_json::json!(ntid.0);
        self.put_config_json_if_changed(
            &format!("_nt_{}_lastDeck", ntid.0),
            &serde_json::json!(did.0),
        )?;
        self.put_config_json_if_changed(&format!("_deck_{}_lastNotetype", did.0), &ntid_json)?;
        self.put_config_json_if_changed(ConfigKey::CurrentNotetypeId.as_str(), &ntid_json)?;
        Ok(())
    }

    /// Removes a deleted note type's aux config: the `_nt_<id>_*` keys, as Anki's
    /// `clear_aux_config_for_notetype` (rslib/src/config/notetype.rs:57-59, strict bounds per
    /// storage/config/mod.rs:59-67, so the exact key `_nt_<id>_` stays), and its add-on blob,
    /// which Anki keeps in the note type row. Call inside `transact`; each delete is undoable.
    pub(crate) fn clear_aux_config_for_notetype(&mut self, id: NotetypeId) -> Result<()> {
        let prefix = format!("_nt_{}_", id.0);
        for key in self.storage.config_keys_with_prefix(&prefix)? {
            if key != prefix {
                self.storage.remove_config_key(&key)?;
            }
        }
        // `import_export/other_store.rs` `key(OtherKind::Notetype, id)`; its module is private
        // to `import_export`, so the key is spelt here (merge_tests pins the two together).
        let other = format!("athena.interop.other.notetype.{}", id.0);
        self.storage.remove_config_key(&other).map(|_| ())
    }

    /// Removes a deleted deck's aux config: the `_deck_<id>_*` keys, as Anki's
    /// `clear_aux_config_for_deck` (rslib/src/config/deck.rs:24-26 and :43-45, strict bounds per
    /// storage/config/mod.rs:59-67, so the exact key `_deck_<id>_` stays), and, when the deck row
    /// itself goes (`row_removed`), its add-on blob, which Anki keeps in the deck row. The Default
    /// deck is reset rather than removed and Anki keeps its row's add-on data (decks/remove.rs:39),
    /// so its blob stays. Returns true if anything was removed. Call inside `transact`; each
    /// delete is undoable.
    pub(crate) fn clear_aux_config_for_deck(
        &mut self,
        id: DeckId,
        row_removed: bool,
    ) -> Result<bool> {
        let prefix = format!("_deck_{}_", id.0);
        let mut removed = false;
        for key in self.storage.config_keys_with_prefix(&prefix)? {
            if key != prefix {
                removed |= self.storage.remove_config_key(&key)?;
            }
        }
        if row_removed {
            // `import_export/other_store.rs` `key(OtherKind::Deck, id)`; its module is private to
            // `import_export`, so the key is spelt here (other_store's tests pin the two together).
            let other = format!("athena.interop.other.deck.{}", id.0);
            removed |= self.storage.remove_config_key(&other)?;
        }
        Ok(removed)
    }

    /// Writes `json` under `key` as a local change (`usn = -1`, `mtime_secs` = now).
    fn write_config_text(&mut self, key: &str, json: &str) -> Result<()> {
        let mtime = self.now_secs();
        self.storage.set_config_text(key, json, Usn::PENDING, mtime)
    }

    /// Writes `value` under `key` unless the stored value is already equal. Returns true if it
    /// wrote. An undecodable stored value counts as different.
    pub(crate) fn put_config_json_if_changed(
        &mut self,
        key: &str,
        value: &serde_json::Value,
    ) -> Result<bool> {
        if self.get_config_json(key)?.as_ref() == Some(value) {
            return Ok(false);
        }
        self.write_config_text(key, &value.to_string())?;
        Ok(true)
    }

    /// Runs a config op (`Op::UpdateConfig`) through `transact`; `f` reports the explicit flags
    /// (`study_queues` for scheduling keys).
    fn config_op(
        &mut self,
        f: impl FnOnce(&mut Collection) -> Result<OpChanges>,
    ) -> Result<OpOutput<()>> {
        self.transact_reporting(Op::UpdateConfig, |col| f(col).map(|changes| ((), changes)))
    }
}

/// `rollover` default (ANALYSIS §3.5).
pub(crate) const DEFAULT_ROLLOVER_HOUR: u8 = 4;
/// Highest valid rollover hour.
const MAX_ROLLOVER_HOUR: u8 = 23;
/// `collapseTime` default: 20 minutes (ANALYSIS §3.5).
const DEFAULT_LEARN_AHEAD_SECS: u32 = 1200;
/// `nextPos` default (ANALYSIS §3.5).
const DEFAULT_NEXT_POSITION: u32 = 1;

impl BoolKey {
    /// The value used when the key is missing or not a JSON boolean (contract doc comments).
    const fn default_value(self) -> bool {
        match self {
            Self::Fsrs
            | Self::Sched2021
            | Self::AddToCurrentDeck
            | Self::FsrsHealthCheck
            | Self::InterruptAudioWhenAnswering
            | Self::LoadBalancerEnabled => true,
            Self::NewCardsIgnoreReviewLimit
            | Self::ApplyAllParentLimits
            | Self::FsrsShortTermWithStepsEnabled
            | Self::BrowserNotesMode
            | Self::HideAudioPlayButtons
            | Self::PasteImagesAsPng
            | Self::PasteStripsFormatting
            | Self::IgnoreAccentsInSearch => false,
        }
    }
}

/// Config keys whose value changes what is due, the limits or the order of the study queues.
pub(crate) fn affects_study_queues(key: &str) -> bool {
    const KEYS: [&str; 16] = [
        ConfigKey::Rollover.as_str(),
        ConfigKey::LearnAheadSecs.as_str(),
        ConfigKey::CurrentDeckId.as_str(),
        ConfigKey::NewSpread.as_str(),
        ConfigKey::CreationOffset.as_str(),
        ConfigKey::LocalOffset.as_str(),
        ConfigKey::SchedulerVersion.as_str(),
        ConfigKey::LastUnburiedDay.as_str(),
        BoolKey::Fsrs.as_str(),
        BoolKey::Sched2021.as_str(),
        BoolKey::NewCardsIgnoreReviewLimit.as_str(),
        BoolKey::ApplyAllParentLimits.as_str(),
        BoolKey::LoadBalancerEnabled.as_str(),
        BoolKey::FsrsShortTermWithStepsEnabled.as_str(),
        "activeDecks",
        "dayLearnFirst",
    ];
    KEYS.contains(&key)
}

fn check_config_key(key: &str) -> Result<()> {
    if key.is_empty() {
        return Err(AppError::invalid_input("config key must not be empty"));
    }
    Ok(())
}

/// The change set of one config write: nothing if it was a no-op.
fn config_changes(changed: bool, study_queues: bool) -> OpChanges {
    OpChanges {
        config: changed,
        study_queues: changed && study_queues,
        ..OpChanges::none()
    }
}

// Keep tests last: the public-API snapshot stops reading a file at its first test attribute.
#[cfg(test)]
mod tests;
