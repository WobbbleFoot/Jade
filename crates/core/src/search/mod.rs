//! The search language → SQL (ANALYSIS §16 RULE). One engine for the browser, filtered decks,
//! FSRS scopes and duplicate checks.
//!
//! Owner: queues-search (P06.01 parser, P06.02 SQL writer). Contract: master. The AST
//! (`SearchNode`) is the owner's to design; other agents pass search strings.

mod builder;
#[cfg(test)]
mod column_sort_tests;
#[cfg(test)]
mod excluded_fields_tests;
#[cfg(test)]
mod ignore_accents_tests;
#[cfg(test)]
mod nfc_tests;
pub(crate) mod parser;
pub(crate) mod positions;
#[cfg(test)]
mod positions_tests;
pub(crate) mod sqlfuncs;
pub(crate) mod sqlwriter;
#[cfg(test)]
mod sqlwriter_tests;
#[cfg(test)]
mod tests;
mod writer;

pub(crate) use sqlfuncs::register_search_functions;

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

/// A stored search as it leaves for Anki, which reads ASCII digits only: one with local digits
/// (or the Arabic decimal sign) is normalised, so its numbers are Western. One without any, or
/// one that doesn't parse, leaves as it is stored.
pub(crate) fn search_for_anki(text: &str) -> String {
    if parser::western_digits(text) == text {
        return text.to_string();
    }
    normalize_search(text).unwrap_or_else(|_| text.to_string())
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
        Ok(self
            .search_ids(search, sqlwriter::SearchMode::Cards, &order)?
            .into_iter()
            .map(CardId)
            .collect())
    }

    /// Note ids matching `search`.
    pub fn search_notes(&mut self, search: &str, order: SearchOrder) -> Result<Vec<NoteId>> {
        Ok(self
            .search_ids(search, sqlwriter::SearchMode::Notes, &order)?
            .into_iter()
            .map(NoteId)
            .collect())
    }

    /// Parses `search`, writes the SQL and runs it (ANALYSIS §16).
    pub(crate) fn search_ids(
        &self,
        search: &str,
        mode: sqlwriter::SearchMode,
        order: &SearchOrder,
    ) -> Result<Vec<i64>> {
        let nodes = parser::parse(search).map_err(|err| err.into_app_error(search))?;
        let (sql, args) = sqlwriter::build_query(self, &nodes, mode, order)?;
        let mut stmt = self.storage.db().prepare(&sql)?;
        let ids = stmt
            .query_map(rusqlite::params_from_iter(args.iter()), |row| row.get(0))?
            .collect::<std::result::Result<Vec<i64>, _>>()?;
        Ok(ids)
    }

    /// One page of `search_ids` (`LIMIT/OFFSET` are integers, inlined) plus the match count.
    pub(crate) fn search_ids_page(
        &self,
        search: &str,
        mode: sqlwriter::SearchMode,
        order: &SearchOrder,
        offset: u32,
        limit: u32,
    ) -> Result<(Vec<i64>, u32)> {
        let nodes = parser::parse(search).map_err(|err| err.into_app_error(search))?;
        let db = self.storage.db();
        let (sql, args) = sqlwriter::build_query(self, &nodes, mode, order)?;
        let ids = db
            .prepare(&format!("{sql} LIMIT {limit} OFFSET {offset}"))?
            .query_map(rusqlite::params_from_iter(args.iter()), |row| row.get(0))?
            .collect::<std::result::Result<Vec<i64>, _>>()?;
        let (sql, args) = sqlwriter::build_query(self, &nodes, mode, &SearchOrder::None)?;
        let total = db.query_row(
            &format!("SELECT COUNT(*) FROM ({sql})"),
            rusqlite::params_from_iter(args.iter()),
            |row| row.get(0),
        )?;
        Ok((ids, total))
    }
}
