//! Cards: the reviewable unit; scheduling state lives here (ANALYSIS §2, §3.3).
//!
//! Owner: core-storage (P01.07). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId, NoteId, Usn};
use crate::time::TimestampSecs;

/// `cards.type` (exact integer values).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum CardType {
    #[default]
    New = 0,
    Learn = 1,
    Review = 2,
    Relearn = 3,
}

/// `cards.queue` (exact integer values).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
#[repr(i8)]
pub enum CardQueue {
    #[default]
    New = 0,
    /// Intraday learning: `due` is a unix timestamp (secs).
    Learn = 1,
    /// `due` is a day number.
    Review = 2,
    /// Interday learning: `due` is a day number.
    DayLearn = 3,
    /// Filtered-deck preview: `due` is a unix timestamp.
    PreviewRepeat = 4,
    Suspended = -1,
    SchedBuried = -2,
    UserBuried = -3,
}

/// Flag colour in the low 3 bits of `cards.flags`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum Flag {
    #[default]
    None = 0,
    Red = 1,
    Orange = 2,
    Green = 3,
    Blue = 4,
    Pink = 5,
    Turquoise = 6,
    Purple = 7,
}

/// FSRS memory state.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FsrsMemoryState {
    /// Stability, days.
    pub stability: f32,
    /// Difficulty 1–10.
    pub difficulty: f32,
}

/// `cards.data` JSON. Keys are omitted when unset; invalid values parse as `None`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct CardData {
    /// Original new-queue position (`pos`).
    #[serde(rename = "pos", default, skip_serializing_if = "Option::is_none")]
    pub original_position: Option<u32>,
    /// FSRS stability (`s`).
    #[serde(rename = "s", default, skip_serializing_if = "Option::is_none")]
    pub fsrs_stability: Option<f32>,
    /// FSRS difficulty (`d`).
    #[serde(rename = "d", default, skip_serializing_if = "Option::is_none")]
    pub fsrs_difficulty: Option<f32>,
    /// Desired retention override (`dr`).
    #[serde(rename = "dr", default, skip_serializing_if = "Option::is_none")]
    pub fsrs_desired_retention: Option<f32>,
    /// FSRS decay (`decay`).
    #[serde(rename = "decay", default, skip_serializing_if = "Option::is_none")]
    pub fsrs_decay: Option<f32>,
    /// Last review time, seconds (`lrt`).
    #[serde(rename = "lrt", default, skip_serializing_if = "Option::is_none")]
    pub last_review_time: Option<TimestampSecs>,
    /// Custom scheduling data (`cd`, P14.02).
    #[serde(rename = "cd", default, skip_serializing_if = "Option::is_none")]
    pub custom_data: Option<String>,
}

impl CardData {
    /// Tolerant parse of the `cards.data` column.
    pub fn from_json(text: &str) -> Self {
        // Like Anki's `default_on_invalid`: an unreadable document is empty, and each key that
        // doesn't hold a valid value of its type is dropped on its own.
        let Ok(serde_json::Value::Object(map)) = serde_json::from_str(text) else {
            return Self::default();
        };
        let float = |key: &str| {
            map.get(key)
                .and_then(serde_json::Value::as_f64)
                .map(|v| v as f32)
                .filter(|v| v.is_finite())
        };
        Self {
            original_position: map
                .get("pos")
                .and_then(serde_json::Value::as_u64)
                .and_then(|v| u32::try_from(v).ok()),
            fsrs_stability: float("s"),
            fsrs_difficulty: float("d"),
            fsrs_desired_retention: float("dr"),
            fsrs_decay: float("decay"),
            last_review_time: map
                .get("lrt")
                .and_then(serde_json::Value::as_i64)
                .map(TimestampSecs),
            custom_data: map
                .get("cd")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned),
        }
    }

    /// Serialises, omitting unset keys (`""` when nothing is set).
    pub fn to_json(&self) -> String {
        // Non-finite floats have no JSON form (they'd become `null`): omit them. Like Anki's
        // `convert_to_json`, every write rounds `s` to 4 places, `d` 3, `dr` 2 and `decay` 3
        // (rslib/src/storage/card/data.rs:93-112).
        let finite = |v: Option<f32>, places: i32| {
            v.filter(|v| v.is_finite())
                .map(|v| round_to_places(v, places))
        };
        let data = Self {
            fsrs_stability: finite(self.fsrs_stability, 4),
            fsrs_difficulty: finite(self.fsrs_difficulty, 3),
            fsrs_desired_retention: finite(self.fsrs_desired_retention, 2),
            fsrs_decay: finite(self.fsrs_decay, 3),
            ..self.clone()
        };
        match serde_json::to_string(&data) {
            Ok(json) if json != "{}" => json,
            _ => String::new(),
        }
    }

    /// Forgets the memory state, `dr` and `decay`; `lrt` stays (Anki `Card::clear_fsrs_data`,
    /// rslib/src/card/mod.rs:194-198).
    pub(crate) fn clear_fsrs(&mut self) {
        self.fsrs_stability = None;
        self.fsrs_difficulty = None;
        self.fsrs_desired_retention = None;
        self.fsrs_decay = None;
    }

    /// The memory state, when both `s` and `d` are set.
    pub fn memory_state(&self) -> Option<FsrsMemoryState> {
        Some(FsrsMemoryState {
            stability: self.fsrs_stability?,
            difficulty: self.fsrs_difficulty?,
        })
    }
}

/// `value` rounded to `places` decimal places, in f32 like Anki's `round_to_places`
/// (rslib/src/storage/card/data.rs:109-112).
pub(crate) fn round_to_places(value: f32, places: i32) -> f32 {
    let factor = 10f32.powi(places);
    (value * factor).round() / factor
}

/// A card row with every column (ANALYSIS §3.3).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: CardId,
    pub note_id: NoteId,
    /// Current deck (the filtered deck while borrowed).
    pub deck_id: DeckId,
    /// Template index (cloze: number − 1).
    pub template_idx: u16,
    pub mtime: TimestampSecs,
    pub usn: Usn,
    pub ctype: CardType,
    pub queue: CardQueue,
    /// Meaning depends on `queue` (ANALYSIS §3.3 RULE).
    pub due: i32,
    /// Interval in days.
    pub interval: u32,
    /// Ease in permille (2500 = 250%).
    pub ease_factor: u16,
    pub reps: u32,
    pub lapses: u32,
    /// Remaining learning steps; read as `left % 1000`.
    pub remaining_steps: u32,
    /// Original due while in a filtered deck, else 0.
    pub original_due: i32,
    /// Home deck while in a filtered deck, else 0.
    pub original_deck_id: DeckId,
    pub flags: u8,
    pub data: CardData,
}

impl Card {
    /// The flag colour (low 3 bits).
    pub fn flag(&self) -> Flag {
        match self.flags & 0b111 {
            1 => Flag::Red,
            2 => Flag::Orange,
            3 => Flag::Green,
            4 => Flag::Blue,
            5 => Flag::Pink,
            6 => Flag::Turquoise,
            7 => Flag::Purple,
            _ => Flag::None,
        }
    }

    /// The home deck: `original_deck_id` if in a filtered deck, else `deck_id`.
    pub fn home_deck_id(&self) -> DeckId {
        if self.original_deck_id.0 != 0 {
            self.original_deck_id
        } else {
            self.deck_id
        }
    }
}

impl Collection {
    /// A card by id.
    pub fn get_card(&self, id: CardId) -> Result<Option<Card>> {
        self.storage.get_card(id)
    }

    /// Cards of a note, ordered by template index.
    pub fn get_cards_of_note(&self, note_id: NoteId) -> Result<Vec<Card>> {
        self.storage.get_cards_of_note(note_id)
    }

    /// Card ids of `notes`, note by note in the given order (each note's cards by id), as
    /// Anki's `card_ids_of_notes`. The Browser uses it so notes-mode Reposition and Forget keep
    /// the table order. Repeats are kept; unknown notes give nothing.
    pub fn card_ids_of_notes(&self, notes: &[NoteId]) -> Result<Vec<CardId>> {
        self.storage.card_ids_of_notes(notes)
    }

    /// Inserts a new card (id assigned if 0). Call inside `transact`.
    ///
    /// Like Anki's `add_card_inner`, stamps `mtime = now` and `usn = -1` (also on `card`). An
    /// explicit id that is already taken is a `Conflict`.
    pub fn add_card(&mut self, card: &mut Card) -> Result<()> {
        let mut prepared = card.clone();
        if prepared.id.0 == 0 {
            let Collection {
                state,
                storage,
                clock,
                ..
            } = self;
            prepared.id = state
                .ids
                .next(clock.as_ref(), |candidate| storage.card_exists(candidate))?;
        } else if self.storage.card_exists(prepared.id.0)? {
            return Err(AppError::conflict(format!(
                "card {} already exists",
                prepared.id
            )));
        }
        prepared.mtime = self.now_secs();
        prepared.usn = Usn::PENDING;
        self.storage.put_card(&prepared)?;
        *card = prepared;
        Ok(())
    }

    /// Writes a changed card (bumps mtime, `usn = -1`). Call inside `transact`.
    ///
    /// The card must exist (`NotFound` otherwise). Like Anki, it is written even if unchanged.
    pub fn update_card(&mut self, card: &Card) -> Result<()> {
        if !self.storage.card_exists(card.id.0)? {
            return Err(AppError::not_found(format!("card {} not found", card.id)));
        }
        let mut prepared = card.clone();
        prepared.mtime = self.now_secs();
        prepared.usn = Usn::PENDING;
        self.storage.put_card(&prepared)
    }

    /// Deletes cards and writes graves. Call inside `transact`.
    ///
    /// Like Anki's `remove_cards_and_orphaned_notes`: each existing card gets a card grave
    /// (`usn = -1`); notes left without cards are deleted too, with a note grave. Missing ids are
    /// skipped. Their revlog rows are deleted too (Jade departs from Anki).
    pub fn remove_cards(&mut self, ids: &[CardId]) -> Result<()> {
        let usn = Usn::PENDING;
        let mut notes = std::collections::BTreeSet::new();
        for &id in ids {
            if let Some(note) = self.storage.remove_card_with_grave(id, usn)? {
                notes.insert(note);
            }
        }
        for note in notes {
            self.storage.remove_note_if_orphaned(note, usn)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod lifecycle_tests;
