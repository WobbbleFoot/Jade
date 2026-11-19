//! Typed access to the `config` table (ANALYSIS §3.5). Values are JSON.
//!
//! Owner: core-storage (P01.03). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{DeckId, NotetypeId};
use crate::ops::OpOutput;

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
    /// `loadBalancerEnabled` (P04.05). Default false (parity).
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
    pub fn get_config_json(&self, key: &str) -> Result<Option<serde_json::Value>> {
        crate::stub!("P01.03", key)
    }

    /// Sets a raw JSON value under any key (UI-only keys such as `savedSearches`); undoable op.
    pub fn set_config_json(&mut self, key: &str, value: serde_json::Value) -> Result<OpOutput<()>> {
        crate::stub!("P01.03", key, value)
    }

    /// Removes a key; undoable op.
    pub fn remove_config(&mut self, key: &str) -> Result<OpOutput<()>> {
        crate::stub!("P01.03", key)
    }

    /// Typed getter; missing or invalid values yield `None` (callers apply defaults).
    pub fn get_config<T: serde::de::DeserializeOwned>(&self, key: ConfigKey) -> Result<Option<T>> {
        crate::stub!("P01.03", key)
    }

    /// Sets `key` (marks `usn = -1`, bumps `mtime_secs`). Call inside `transact`.
    pub fn set_config<T: Serialize>(&mut self, key: ConfigKey, value: &T) -> Result<()> {
        crate::stub!("P01.03", key, value)
    }

    /// Boolean getter with the documented default.
    pub fn get_bool(&self, key: BoolKey) -> Result<bool> {
        crate::stub!("P01.03", key)
    }

    /// Sets a boolean key as an undoable op.
    pub fn set_bool(&mut self, key: BoolKey, value: bool) -> Result<OpOutput<()>> {
        crate::stub!("P01.03", key, value)
    }

    /// Rollover hour, default 4, clamped to 0–23.
    pub fn rollover_hour(&self) -> Result<u8> {
        crate::stub!("P01.03")
    }

    /// Learn-ahead limit in seconds, default 1200.
    pub fn learn_ahead_secs(&self) -> Result<u32> {
        crate::stub!("P01.03")
    }

    /// Currently selected deck, default `DeckId::DEFAULT`.
    pub fn current_deck_id(&self) -> Result<DeckId> {
        crate::stub!("P01.03")
    }

    /// Last used note type, if any.
    pub fn current_notetype_id(&self) -> Result<Option<NotetypeId>> {
        crate::stub!("P01.03")
    }

    /// Returns `nextPos` and increments it (new-card positions). Call inside `transact`.
    pub fn next_new_card_position(&mut self) -> Result<u32> {
        crate::stub!("P01.03")
    }

    /// Backup retention, default 12/10/9/30.
    pub fn backup_limits(&self) -> Result<BackupLimits> {
        crate::stub!("P01.03")
    }

    /// All Preferences-window settings.
    pub fn get_preferences(&self) -> Result<Preferences> {
        crate::stub!("P01.03")
    }

    /// Saves Preferences-window settings as one undoable op.
    pub fn set_preferences(&mut self, prefs: Preferences) -> Result<OpOutput<()>> {
        crate::stub!("P01.03", prefs)
    }
}
