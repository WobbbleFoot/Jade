//! The search language → SQL (ANALYSIS §16 RULE). One engine for the browser, filtered decks,
//! FSRS scopes and duplicate checks.
//!
//! Owner: queues-search (P06.01 parser, P06.02 SQL writer). Contract: master. The AST
//! (`SearchNode`) is the owner's to design; other agents pass search strings.

mod builder;
mod parser;
#[cfg(test)]
mod tests;
mod writer;

use serde::{Deserialize, Serialize};

use crate::browser::BrowserColumn;
use crate::cards::Flag;
use crate::collection::Collection;
use crate::decks::FilteredSearchOrder;
use crate::error::Result;
use crate::ids::{CardId, NoteId};

/// Result order for `search_cards` / `search_notes`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SearchOrder {
    /// Database order (fastest).
    None,
    /// A browser column.
    Column {
        column: BrowserColumn,
        reverse: bool,
    },
    /// A filtered-deck order (P12.01).
    Filtered(FilteredSearchOrder),
}

/// Card states for `is:`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum StateSearch {
    New,
    Learn,
    Review,
    Due,
    Suspended,
    Buried,
}

/// A structured term the UI builds (sidebar clicks, filters); converted to search text by core.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SearchTerm {
    /// Raw user text, parsed as-is.
    Text(String),
    /// `deck:"Name"` (children included).
    Deck(String),
    /// `tag:"name"` (children included).
    Tag(String),
    /// `note:"Type"`.
    Notetype(String),
    /// `flag:n`.
    Flag(Flag),
    /// `is:…`.
    State(StateSearch),
    /// `added:n`.
    AddedInDays(u32),
    /// `rated:n`.
    RatedInDays(u32),
    /// `-(…)`.
    Not(Box<SearchTerm>),
}

/// How terms are combined.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SearchJoiner {
    And,
    Or,
}

/// Normalises a search (parse + `write_search`); `SearchError` with position on bad input.
pub fn normalize_search(text: &str) -> Result<String> {
    let nodes = parser::parse(text).map_err(|err| err.into_app_error(text))?;
    Ok(writer::write_nodes(&nodes))
}

/// Builds normalised search text from structured terms (correct quoting/escaping).
///
/// Deck, tag and note type names are matched literally (`*`, `_` and `\\` are escaped); an
/// empty term list is the whole collection (`deck:*`). `Text` terms that parse to more than
/// one node are parenthesised so the joiner cannot change their meaning.
pub fn build_search(terms: &[SearchTerm], joiner: SearchJoiner) -> Result<String> {
    builder::build_search(terms, joiner)
}

impl Collection {
    /// Card ids matching `search`.
    pub fn search_cards(&mut self, search: &str, order: SearchOrder) -> Result<Vec<CardId>> {
        crate::stub!("P06.02", search, order)
    }

    /// Note ids matching `search`.
    pub fn search_notes(&mut self, search: &str, order: SearchOrder) -> Result<Vec<NoteId>> {
        crate::stub!("P06.02", search, order)
    }
}
