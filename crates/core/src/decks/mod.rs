//! Decks: normal and filtered, hierarchy via `::` (ANALYSIS §2, §3.7).
//!
//! Owner: core-storage (P01.04); filtered-deck building: scheduler (P12.01). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::deckconfig::DESIRED_RETENTION_RANGE;
use crate::edits::apply_edits;
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId, Usn};
use crate::limits::cut_name;
use crate::ops::{Op, OpChanges, OpOutput};
use crate::time::TimestampSecs;

mod name;
mod tree;
mod update;

/// Separator used in the API and UI.
pub const DECK_NAME_SEPARATOR: &str = "::";
/// Separator used in storage (`decks.name`).
pub const NATIVE_DECK_NAME_SEPARATOR: char = '\x1f';

/// A deck name in storage form (components joined by `\x1f`). Convert at the boundary.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct NativeDeckName(pub String);

impl NativeDeckName {
    /// From a human name (`A::B`): trims components, drops empty ones. Empty → `InvalidInput`.
    pub fn from_human_name(name: &str) -> Result<Self> {
        name::native_from_human(name)
    }

    /// The human form (`A::B`).
    pub fn human_name(&self) -> String {
        self.0
            .replace(NATIVE_DECK_NAME_SEPARATOR, DECK_NAME_SEPARATOR)
    }

    /// Name components (`["A", "B"]`).
    pub fn components(&self) -> impl Iterator<Item = &str> {
        self.0.split(NATIVE_DECK_NAME_SEPARATOR)
    }

    /// The parent's name, if any.
    pub fn parent(&self) -> Option<NativeDeckName> {
        self.0
            .rsplit_once(NATIVE_DECK_NAME_SEPARATOR)
            .map(|(p, _)| NativeDeckName(p.to_owned()))
    }
}

/// Today's study counters kept on each deck (`decks.common`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckCommon {
    /// Collapsed in the study (home) tree.
    pub study_collapsed: bool,
    /// Collapsed in the browser sidebar.
    pub browser_collapsed: bool,
    /// Day number the counters below belong to; counters reset when it isn't today.
    pub last_day_studied: u32,
    /// New cards studied that day (may be negative after "extend limits").
    pub new_studied: i32,
    /// Reviews studied that day.
    pub review_studied: i32,
    /// Learning cards studied that day.
    pub learning_studied: i32,
    /// Milliseconds studied that day.
    pub milliseconds_studied: i32,
}

/// Settings of a normal deck.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NormalDeck {
    /// Linked options preset.
    pub config_id: DeckConfigId,
    /// Legacy "extend new limit" amount.
    pub extend_new: u32,
    /// Legacy "extend review limit" amount.
    pub extend_review: u32,
    /// Description shown on the overview.
    pub description: String,
    /// Description is Markdown rather than HTML.
    pub markdown_description: bool,
    /// This-deck-only review limit override.
    pub review_limit: Option<u32>,
    /// This-deck-only new limit override.
    pub new_limit: Option<u32>,
    /// Today-only review limit override.
    pub review_limit_today: Option<DayLimit>,
    /// Today-only new limit override.
    pub new_limit_today: Option<DayLimit>,
    /// Per-deck FSRS desired retention override.
    pub desired_retention: Option<f32>,
}

impl Default for NormalDeck {
    fn default() -> Self {
        Self {
            config_id: DeckConfigId::DEFAULT,
            extend_new: 0,
            extend_review: 0,
            description: String::new(),
            markdown_description: false,
            review_limit: None,
            new_limit: None,
            review_limit_today: None,
            new_limit_today: None,
            desired_retention: None,
        }
    }
}

/// A limit that only applies on one study day.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DayLimit {
    /// The limit.
    pub limit: u32,
    /// The day number it applies to.
    pub today: u32,
}

/// Card order for a filtered-deck search term (ANALYSIS §18).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FilteredSearchOrder {
    OldestReviewedFirst,
    Random,
    IntervalsAscending,
    IntervalsDescending,
    Lapses,
    Added,
    Due,
    ReverseAdded,
    RetrievabilityAscending,
    RetrievabilityDescending,
    RelativeOverdueness,
}

/// One search term of a filtered deck.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FilteredSearchTerm {
    /// Search string (ANALYSIS §16).
    pub search: String,
    /// Maximum cards pulled in.
    pub limit: u32,
    /// Order cards are picked in.
    pub order: FilteredSearchOrder,
}

/// Settings of a filtered deck (ANALYSIS §18).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FilteredDeck {
    /// Answers affect scheduling (true) or are previews (false).
    pub reschedule: bool,
    /// One or two search terms.
    pub search_terms: Vec<FilteredSearchTerm>,
    /// Preview delay for Again, seconds (0 = return home).
    pub preview_again_secs: u32,
    /// Preview delay for Hard, seconds.
    pub preview_hard_secs: u32,
    /// Preview delay for Good, seconds.
    pub preview_good_secs: u32,
}

/// Normal or filtered.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum DeckKind {
    Normal(NormalDeck),
    Filtered(FilteredDeck),
}

/// A deck row.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Deck {
    pub id: DeckId,
    /// Human name (`A::B`); storage uses `\x1f`.
    pub name: String,
    pub mtime: TimestampSecs,
    pub usn: Usn,
    pub common: DeckCommon,
    pub kind: DeckKind,
}

impl Deck {
    /// True for filtered decks.
    pub fn is_filtered(&self) -> bool {
        matches!(self.kind, DeckKind::Filtered(_))
    }

    /// The deck's own desired retention, which goes before its preset's. One out of a preset's
    /// range counts as not set (ANALYSIS §3.6; Anki uses it as it is).
    pub(crate) fn own_desired_retention(&self) -> Option<f32> {
        match &self.kind {
            DeckKind::Normal(normal) => normal
                .desired_retention
                .filter(|own| DESIRED_RETENTION_RANGE.contains(own)),
            DeckKind::Filtered(_) => None,
        }
    }

    /// The deck for the UI: a name past the length limit is shortened (NAME-CAP). Saving takes it
    /// back: `save_deck_edits` writes only what differs from its base, and `update_deck` and
    /// `rename_deck` look up the real name.
    pub fn shown(mut self) -> Self {
        if let Some(cut) = cut_name(&self.name) {
            self.name = cut;
        }
        self
    }

    /// [`Self::shown`] for the list of all decks, which has a filtered deck's searches empty: they
    /// have no length limit and nothing reads them there (`get_or_create_filtered_deck` has them).
    /// Don't save a filtered deck from the list.
    pub fn listed(self) -> Self {
        let mut deck = self.shown();
        if let DeckKind::Filtered(filtered) = &mut deck.kind {
            for term in &mut filtered.search_terms {
                term.search.clear();
            }
        }
        deck
    }
}

/// A node of the deck hierarchy (no counts; see `scheduler::queue::DeckTreeNodeWithCounts`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckTreeNode {
    pub deck_id: DeckId,
    /// Last name component. A deck past the nesting limit has all the levels below its parent node.
    pub name: String,
    /// Depth from the root (top-level decks are 0).
    pub level: u32,
    pub collapsed: bool,
    pub filtered: bool,
    /// Children sorted by name (unicase).
    pub children: Vec<DeckTreeNode>,
}

/// What to do with the cards of a removed deck.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RemoveDeckCards {
    /// Delete the cards (and notes left without cards).
    Delete,
    /// Move them to this deck.
    MoveTo(DeckId),
}

impl Collection {
    /// A deck by id.
    pub fn get_deck(&self, id: DeckId) -> Result<Option<Deck>> {
        Ok(self.storage.get_deck(id)?.map(|(_, deck)| deck))
    }

    /// A deck by human name (unicase).
    pub fn get_deck_by_name(&self, name: &str) -> Result<Option<Deck>> {
        // A name that normalises to nothing can't match any deck.
        let Ok(native) = NativeDeckName::from_human_name(name) else {
            return Ok(None);
        };
        match self.storage.get_deck_id(&native)? {
            Some(id) => self.get_deck(id),
            None => Ok(None),
        }
    }

    /// All decks.
    pub fn get_all_decks(&self) -> Result<Vec<Deck>> {
        Ok(self
            .storage
            .get_all_decks()?
            .into_iter()
            .map(|(_, deck)| deck)
            .collect())
    }

    /// Adds a normal deck named `name`, creating missing parents; a unicase clash appends `+`.
    pub fn add_deck(&mut self, name: &str) -> Result<OpOutput<DeckId>> {
        let native = self.stored_deck_name(NativeDeckName::from_human_name(name)?)?;
        let native = native.limit_levels();
        native.check_length(None)?;
        self.transact_reporting(Op::AddDeck, |col| {
            let id = col.add_normal_deck_inner(native)?;
            Ok((id, update::deck_changes(true, true)))
        })
    }

    /// Returns the id of deck `name`, creating it (and parents) if missing. Call inside `transact`.
    pub fn get_or_create_normal_deck(&mut self, name: &str) -> Result<DeckId> {
        let native = NativeDeckName::from_human_name(name)?;
        self.get_or_create_normal_deck_inner(native)
    }

    /// Saves changes to an existing deck (description, limits, preset link, kind settings).
    pub fn update_deck(&mut self, deck: Deck) -> Result<OpOutput<()>> {
        let (original_name, original, new_name) = self.check_deck_update(&deck)?;
        self.transact_reporting(Op::UpdateDeck, |col| {
            let before = col.fsrs_inputs_of_deck(original.id)?;
            if let (DeckKind::Normal(old), DeckKind::Normal(new)) = (&original.kind, &deck.kind)
                && old.config_id != new.config_id
            {
                col.keep_fsrs_recompute_of_deck(original.id, old.config_id)?;
                col.adjust_steps_for_new_preset(&[original.id], old.config_id, new.config_id)?;
            }
            let changed = col.update_deck_inner(&original_name, &original, deck, new_name)?;
            col.mark_fsrs_recompute_if_changed(before.as_slice())?;
            Ok(((), update::deck_changes(changed, true)))
        })
    }

    /// The stored version of `deck` with its name, and the name to store `deck` under. Refuses
    /// what can't be stored.
    fn check_deck_update(&self, deck: &Deck) -> Result<(NativeDeckName, Deck, NativeDeckName)> {
        let (original_name, original) = self.require_deck(deck.id)?;
        let new_name = self.renamed_deck_name(&deck.name, &original_name)?;
        if deck.is_filtered() != original.is_filtered() {
            return Err(AppError::invalid_input(
                "a deck can't switch between normal and filtered",
            ));
        }
        if let DeckKind::Normal(normal) = &deck.kind
            && !self.storage.deck_config_exists(normal.config_id)?
        {
            return Err(AppError::not_found(format!(
                "options preset {} not found",
                normal.config_id
            )));
        }
        Ok((original_name, original, new_name))
    }

    /// [`Self::update_deck`] inside the op of a Deck Options save, which itself makes the cards and
    /// the memory states follow. Returns whether the deck changed.
    pub(crate) fn store_deck_update(&mut self, deck: Deck) -> Result<bool> {
        let (original_name, original, new_name) = self.check_deck_update(&deck)?;
        self.update_deck_inner(&original_name, &original, deck, new_name)
    }

    /// [`Self::update_deck`] for a screen that read the deck as `base` a while ago: only what
    /// `deck` changed from `base` is saved. A rename or another setting changed meanwhile stays,
    /// and `common` (today's counts, collapsing) is never taken from the screen. As in Anki, whose
    /// save writes the preset and the limits onto the deck as stored
    /// (rslib/src/deckconfig/update.rs:243-250).
    pub fn save_deck_edits(&mut self, deck: Deck, base: &Deck) -> Result<OpOutput<()>> {
        let current = self.with_deck_edits(deck, base)?;
        self.update_deck(current)
    }

    /// The stored deck with what `deck` changed from `base`.
    pub(crate) fn with_deck_edits(&self, deck: Deck, base: &Deck) -> Result<Deck> {
        if deck.id != base.id {
            return Err(AppError::invalid_input("the two versions are not one deck"));
        }
        let (_, mut current) = self.require_deck(deck.id)?;
        if deck.name != base.name {
            current.name = deck.name;
        }
        match (deck.kind, &base.kind, &mut current.kind) {
            (DeckKind::Normal(edited), DeckKind::Normal(base), DeckKind::Normal(current)) => {
                apply_edits!(
                    NormalDeck {
                        config_id,
                        extend_new,
                        extend_review,
                        description,
                        markdown_description,
                        review_limit,
                        new_limit,
                        review_limit_today,
                        new_limit_today,
                        desired_retention,
                    },
                    edited, base => current
                );
            }
            (edited, base, current) if edited != *base => *current = edited,
            _ => {}
        }
        Ok(current)
    }

    /// Renames a deck; children move with it.
    pub fn rename_deck(&mut self, id: DeckId, new_name: &str) -> Result<OpOutput<()>> {
        let (original_name, original) = self.require_deck(id)?;
        let new_name = self.renamed_deck_name(new_name, &original_name)?;
        self.transact_reporting(Op::RenameDeck, |col| {
            let deck = original.clone();
            let changed = col.update_deck_inner(&original_name, &original, deck, new_name)?;
            Ok(((), update::deck_changes(changed, true)))
        })
    }

    /// Moves decks under `new_parent` (`None` = top level). Drag & drop in the deck list.
    pub fn reparent_decks(
        &mut self,
        ids: &[DeckId],
        new_parent: Option<DeckId>,
    ) -> Result<OpOutput<u32>> {
        self.transact_reporting(Op::ReparentDecks, |col| {
            let moved = col.reparent_decks_inner(ids, new_parent)?;
            Ok((moved, update::deck_changes(moved > 0, true)))
        })
    }

    /// Removes decks and their children (graves). Default deck is kept (emptied).
    /// Filtered decks are emptied first. Returns the number of cards affected.
    pub fn remove_decks(
        &mut self,
        ids: &[DeckId],
        cards: RemoveDeckCards,
    ) -> Result<OpOutput<u32>> {
        self.transact_reporting(Op::RemoveDecks, |col| col.remove_decks_inner(ids, cards))
    }

    /// The deck hierarchy, sorted by name (unicase).
    pub fn deck_tree(&self) -> Result<DeckTreeNode> {
        Ok(tree::build_deck_tree(self.storage.get_all_decks()?))
    }

    /// `id` and all its descendants.
    pub fn deck_and_child_ids(&self, id: DeckId) -> Result<Vec<DeckId>> {
        let (name, _) = self.require_deck(id)?;
        Ok(std::iter::once(id)
            .chain(
                self.storage
                    .child_decks(&name)?
                    .into_iter()
                    .map(|(_, deck)| deck.id),
            )
            .collect())
    }

    /// Sets the selected deck (`curDeck`).
    pub fn set_current_deck(&mut self, id: DeckId) -> Result<OpOutput<()>> {
        self.transact_reporting(Op::SetCurrentDeck, |col| {
            let changed = col.set_current_deck_inner(id)?;
            let changes = OpChanges {
                config: changed,
                study_queues: changed,
                ..OpChanges::none()
            };
            Ok(((), changes))
        })
    }

    /// Collapses/expands a deck in the study tree or browser sidebar.
    pub fn set_deck_collapsed(
        &mut self,
        id: DeckId,
        collapsed: bool,
        browser: bool,
    ) -> Result<OpOutput<()>> {
        let (name, original) = self.require_deck(id)?;
        let mut deck = original.clone();
        if browser {
            deck.common.browser_collapsed = collapsed;
        } else {
            deck.common.study_collapsed = collapsed;
        }
        self.transact_reporting(Op::UpdateDeck, |col| {
            let changed = col.update_deck_inner(&name, &original, deck, name.clone())?;
            Ok(((), update::deck_changes(changed, false)))
        })
    }

    /// CCR-2: applies to `id` AND every ancestor deck (ANALYSIS §9.2). Adds `delta` to today's counters of `id` (resetting them first if `last_day_studied` is
    /// not `today`). Used by answering (P03.07) and limit extension. Call inside `transact`.
    pub fn update_deck_studied_counts(
        &mut self,
        id: DeckId,
        today: u32,
        delta: StudiedDelta,
    ) -> Result<()> {
        self.update_studied_counts_inner(id, today, delta)
    }
}

/// Increments for a deck's daily counters.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct StudiedDelta {
    pub new: i32,
    pub review: i32,
    pub learning: i32,
    pub millis: i32,
}

// Keep tests last: the public-API snapshot stops reading a file at its first test attribute.
#[cfg(test)]
mod tests;
