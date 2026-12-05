//! Browser table backend and bulk operations (ANALYSIS §17).
//!
//! Owner: queues-search (P06.03 table, P06.04 bulk ops). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{CardId, DeckId, NoteId};
use crate::ops::{Op, OpOutput};

mod bulk;
#[cfg(test)]
mod bulk_tests;

mod table;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BrowserMode {
    Cards,
    Notes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BrowserColumn {
    SortField,
    Question,
    Answer,
    Deck,
    Due,
    Interval,
    /// Ease (SM-2) or difficulty (FSRS).
    Ease,
    Stability,
    Retrievability,
    Reps,
    Lapses,
    CardCreated,
    CardModified,
    NoteModified,
    Notetype,
    Template,
    Tags,
    Position,
    Flag,
    OriginalPosition,
    /// Notes mode: number of cards.
    CardCount,
}

/// Column metadata for the header and column picker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BrowserColumnInfo {
    pub column: BrowserColumn,
    /// i18n key of the header label.
    pub label_key: String,
    pub sortable: bool,
    /// Which modes show it.
    pub cards_mode: bool,
    pub notes_mode: bool,
}

/// Row tint (DESIGN_SYSTEM tokens map these).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RowState {
    Default,
    Marked,
    Suspended,
    Buried,
    Flagged(crate::cards::Flag),
}

/// A typed cell value (A-P06.03): the UI formats and styles it through i18n. Serialised as
/// `{ kind, value }`, e.g. `{ "kind": "new", "value": { "position": 12, "hidden": false } }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum CellValue {
    /// Nothing to show.
    Empty,
    /// Plain text, HTML stripped, one line, truncated (sort field, question, answer, deck,
    /// note type, template, tags).
    Text(String),
    /// A count or position (reps, lapses, cards, position, original position).
    Number(u32),
    /// A local calendar date `YYYY-MM-DD` (created, modified).
    Date(String),
    /// Due column of a new card: its new-queue position. `hidden` when suspended or buried
    /// (Anki `is_undue_queue`; shown in parentheses, "(New #12)", CCR-BROWSER-HIDDEN-1).
    New { position: i32, hidden: bool },
    /// Interval / ease columns of a card that was never studied.
    NotStudied,
    /// In intraday learning (due and interval columns).
    Learning,
    /// Due column of a card in a filtered deck. `hidden` when suspended or buried (Anki
    /// `is_undue_queue`; Anki wraps its "(filtered)" text again: "((filtered))",
    /// CCR-BROWSER-HIDDEN-1).
    Filtered { hidden: bool },
    /// A due date (`YYYY-MM-DD`); `hidden` when suspended or buried (Anki: in parentheses).
    Due { date: String, hidden: bool },
    /// An interval in days (notes mode: the average, rounded).
    Interval { days: u32 },
    /// SM-2 ease in percent.
    Ease { percent: u32 },
    /// FSRS difficulty in percent (0–100).
    Difficulty { percent: u32 },
    /// FSRS stability in days.
    Stability { days: u32 },
    /// FSRS retrievability in percent.
    Retrievability { percent: u32 },
    /// A flag colour.
    Flag(crate::cards::Flag),
    /// Notes mode deck column: the cards are in this many decks.
    Decks { count: u32 },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BrowserCell {
    pub value: CellValue,
    pub is_rtl: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BrowserRow {
    /// Card id (cards mode) or note id (notes mode).
    pub id: i64,
    pub cells: Vec<BrowserCell>,
    pub state: RowState,
}

/// One page of ids from `browser_search_page` and the total number of matches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BrowserPage {
    pub ids: Vec<i64>,
    pub total: u32,
}

/// Where some ids sit in a sorted search (`browser_index_of`): `positions[i]` is the 0-based
/// row of `ids[i]`, `None` when it does not match; `total` is the match count.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BrowserPositions {
    pub positions: Vec<Option<u32>>,
    pub total: u32,
}

/// Find & Replace (P06.04).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FindReplaceRequest {
    pub note_ids: Vec<NoteId>,
    pub search: String,
    pub replacement: String,
    pub regex: bool,
    pub match_case: bool,
    /// Field name, or `None` for all fields; `"tags"` is not a field (use tag ops).
    pub field_name: Option<String>,
}

impl Collection {
    /// Available columns.
    pub fn browser_columns(&self) -> Vec<BrowserColumnInfo> {
        table::ALL_COLUMNS
            .iter()
            .map(|&c| table::column_info(c))
            .collect()
    }

    /// Ids matching `search`, sorted in SQL by `column`.
    pub fn browser_search(
        &mut self,
        search: &str,
        mode: BrowserMode,
        column: BrowserColumn,
        reverse: bool,
    ) -> Result<Vec<i64>> {
        self.browser_search_inner(search, mode, column, reverse)
    }

    /// One page (`offset`, `limit`) of the sorted search plus the total match count, so the
    /// Browser never materialises every id (CCR-25). Feed `ids` to `browser_rows`.
    pub fn browser_search_page(
        &mut self,
        search: &str,
        mode: BrowserMode,
        column: BrowserColumn,
        reverse: bool,
        offset: u32,
        limit: u32,
    ) -> Result<BrowserPage> {
        let order = crate::search::SearchOrder::Column { column, reverse };
        let (ids, total) = self.search_ids_page(search, mode.into(), &order, offset, limit)?;
        Ok(BrowserPage { ids, total })
    }

    /// Positions of `ids` in the search as `browser_search` / `browser_search_page` sort it,
    /// plus the match count, without materialising the id list (CCR-BROWSER-INDEX-OF-1). Ids
    /// that do not match (or do not exist) get `None`; they are never an error.
    pub fn browser_index_of(
        &mut self,
        search: &str,
        mode: BrowserMode,
        column: BrowserColumn,
        reverse: bool,
        ids: &[i64],
    ) -> Result<BrowserPositions> {
        let (positions, total) =
            self.search_positions(search, mode.into(), column, reverse, ids, None)?;
        Ok(BrowserPositions { positions, total })
    }

    /// Rows for a visible slice of ids (virtualised table).
    pub fn browser_rows(
        &mut self,
        ids: &[i64],
        mode: BrowserMode,
        columns: &[BrowserColumn],
    ) -> Result<Vec<BrowserRow>> {
        self.browser_rows_inner(ids, mode, columns)
    }

    /// Moves cards to a deck (filtered-deck rules apply).
    pub fn set_deck(&mut self, card_ids: &[CardId], deck_id: DeckId) -> Result<OpOutput<u32>> {
        self.transact(Op::SetDeck, |col| col.set_deck_inner(card_ids, deck_id))
    }

    /// Adds space-separated tags to notes.
    pub fn add_tags_to_notes(&mut self, note_ids: &[NoteId], tags: &str) -> Result<OpOutput<u32>> {
        self.transact(Op::AddTags, |col| col.add_tags_inner(note_ids, tags))
    }

    /// Removes space-separated tags from notes.
    pub fn remove_tags_from_notes(
        &mut self,
        note_ids: &[NoteId],
        tags: &str,
    ) -> Result<OpOutput<u32>> {
        self.transact(Op::RemoveTagsFromNotes, |col| {
            col.remove_tags_inner_notes(note_ids, tags)
        })
    }

    /// Removes all tags from notes.
    pub fn clear_note_tags(&mut self, note_ids: &[NoteId]) -> Result<OpOutput<u32>> {
        self.transact(Op::ClearTags, |col| col.clear_tags_inner(note_ids))
    }

    /// Find & replace in tags (literal or regex).
    pub fn find_and_replace_tag(
        &mut self,
        note_ids: &[NoteId],
        search: &str,
        replacement: &str,
        regex: bool,
        match_case: bool,
    ) -> Result<OpOutput<u32>> {
        self.transact(Op::ReplaceTags, |col| {
            col.find_and_replace_tag_inner(note_ids, search, replacement, regex, match_case)
        })
    }

    /// Toggles the `marked` tag (marks all if any is unmarked).
    pub fn toggle_mark_notes(&mut self, note_ids: &[NoteId]) -> Result<OpOutput<u32>> {
        self.transact(Op::ToggleMark, |col| col.toggle_mark_inner(note_ids))
    }

    /// Find & replace in fields.
    pub fn find_and_replace(&mut self, request: FindReplaceRequest) -> Result<OpOutput<u32>> {
        self.transact(Op::FindAndReplace, |col| {
            col.find_and_replace_inner(&request)
        })
    }
}
