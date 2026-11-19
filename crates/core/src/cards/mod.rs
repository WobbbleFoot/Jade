//! Cards: the reviewable unit; scheduling state lives here (ANALYSIS §2, §3.3).
//!
//! Owner: core-storage (P01.07). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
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
        let _ = text;
        Self::default() // STUB(P01.07)
    }

    /// Serialises, omitting unset keys (`""` when nothing is set).
    pub fn to_json(&self) -> String {
        String::new() // STUB(P01.07)
    }

    /// The memory state, when both `s` and `d` are set.
    pub fn memory_state(&self) -> Option<FsrsMemoryState> {
        Some(FsrsMemoryState {
            stability: self.fsrs_stability?,
            difficulty: self.fsrs_difficulty?,
        })
    }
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
        crate::stub!("P01.07", id)
    }

    /// Cards of a note, ordered by template index.
    pub fn get_cards_of_note(&self, note_id: NoteId) -> Result<Vec<Card>> {
        crate::stub!("P01.07", note_id)
    }

    /// Inserts a new card (id assigned if 0). Call inside `transact`.
    pub fn add_card(&mut self, card: &mut Card) -> Result<()> {
        crate::stub!("P01.07", card)
    }

    /// Writes a changed card (bumps mtime, `usn = -1`). Call inside `transact`.
    pub fn update_card(&mut self, card: &Card) -> Result<()> {
        crate::stub!("P01.07", card)
    }

    /// Deletes cards and writes graves. Call inside `transact`.
    pub fn remove_cards(&mut self, ids: &[CardId]) -> Result<()> {
        crate::stub!("P01.09", ids)
    }
}
