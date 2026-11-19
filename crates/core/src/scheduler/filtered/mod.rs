//! Filtered decks and Custom Study (ANALYSIS §18 RULE).
//!
//! Owner: scheduler (P12.01). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::decks::FilteredDeck;
use crate::error::Result;
use crate::ids::DeckId;
use crate::ops::OpOutput;

/// A filtered deck being created (id 0) or edited.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FilteredDeckForUpdate {
    pub id: DeckId,
    pub name: String,
    pub config: FilteredDeck,
}

/// Custom Study choices (ANALYSIS §18).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CustomStudyRequest {
    /// Increase (or decrease) today's new limit.
    NewLimitDelta(i32),
    /// Increase (or decrease) today's review limit.
    ReviewLimitDelta(i32),
    /// Review cards forgotten in the last n days.
    ForgotDays(u32),
    /// Review ahead by n days.
    ReviewAheadDays(u32),
    /// Preview new cards added in the last n days.
    PreviewDays(u32),
    /// Study by card state or tag.
    Cram(CustomStudyCram),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CramKind {
    New,
    Due,
    Review,
    All,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CustomStudyCram {
    pub kind: CramKind,
    pub card_limit: u32,
    pub tags_to_include: Vec<String>,
    pub tags_to_exclude: Vec<String>,
}

/// Values shown when the Custom Study sheet opens.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CustomStudyDefaults {
    pub extend_new: u32,
    pub extend_review: u32,
    pub available_new: u32,
    pub available_review: u32,
    pub tags: Vec<String>,
}

impl Collection {
    /// Defaults for a new filtered deck (id 0), or the existing deck's settings.
    pub fn get_or_create_filtered_deck(&self, id: DeckId) -> Result<FilteredDeckForUpdate> {
        crate::stub!("P12.01", id)
    }

    /// Saves and rebuilds a filtered deck. Returns its id.
    pub fn add_or_update_filtered_deck(
        &mut self,
        deck: FilteredDeckForUpdate,
    ) -> Result<OpOutput<DeckId>> {
        crate::stub!("P12.01", deck)
    }

    /// Empties then fills; returns cards pulled in.
    pub fn rebuild_filtered_deck(&mut self, id: DeckId) -> Result<OpOutput<u32>> {
        crate::stub!("P12.01", id)
    }

    /// Returns all cards to their home decks.
    pub fn empty_filtered_deck(&mut self, id: DeckId) -> Result<OpOutput<()>> {
        crate::stub!("P12.01", id)
    }

    /// Defaults for the Custom Study sheet.
    pub fn custom_study_defaults(&self, deck_id: DeckId) -> Result<CustomStudyDefaults> {
        crate::stub!("P12.01", deck_id)
    }

    /// Applies a Custom Study choice (limit change or a "Custom Study Session" filtered deck).
    pub fn custom_study(
        &mut self,
        deck_id: DeckId,
        request: CustomStudyRequest,
    ) -> Result<OpOutput<()>> {
        crate::stub!("P12.01", deck_id, request)
    }
}
