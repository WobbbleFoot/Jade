//! Filtered decks and Custom Study (ANALYSIS §18 RULE).
//!
//! Owner: scheduler (P12.01). Contract: master.
//!
//! Port of Anki's `scheduler/filtered/{mod,card}.rs` and `custom_study.rs`.

mod custom_study;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};

use crate::cards::{Card, CardQueue};
use crate::collection::Collection;
use crate::decks::{
    Deck, DeckCommon, DeckKind, FilteredDeck, FilteredSearchOrder, FilteredSearchTerm,
    NativeDeckName,
};
use crate::error::{AppError, Result};
use crate::ids::{DeckId, Usn};
use crate::ops::{Op, OpOutput};
use crate::scheduler::answering::remove_from_filtered_deck_restoring_queue;
use crate::search::{SearchJoiner, SearchOrder, SearchTerm, build_search};
use crate::storage::CardDeckColumn;

/// First `due` given to cards pulled into a filtered deck (Anki: `-100_000`), so they sort
/// before anything else and keep the search order.
const FIRST_POSITION: i32 = -100_000;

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
        if id.0 != 0 {
            let deck = self.require_deck_row(id)?;
            return match deck.kind {
                DeckKind::Filtered(config) => Ok(FilteredDeckForUpdate {
                    id,
                    name: deck.name,
                    config,
                }),
                DeckKind::Normal(_) => Err(not_filtered(id)),
            };
        }
        // Anki: two terms, "<current deck> is:due" (100 cards, random) and
        // "<current deck> is:new" (20 cards, due order); preview delays 60 s / 10 min / 0.
        let (due_search, new_search) = match self.get_deck(self.current_deck_id()?)? {
            Some(deck) if !deck.is_filtered() => {
                let with = |extra: &str| {
                    build_search(
                        &[
                            SearchTerm::Deck(deck.name.clone()),
                            SearchTerm::Text(extra.into()),
                        ],
                        SearchJoiner::And,
                    )
                };
                (with("is:due")?, with("is:new")?)
            }
            _ => (String::new(), String::new()),
        };
        Ok(FilteredDeckForUpdate {
            id: DeckId(0),
            name: self.unused_filtered_deck_name()?,
            config: FilteredDeck {
                reschedule: true,
                search_terms: vec![
                    FilteredSearchTerm {
                        search: due_search,
                        limit: 100,
                        order: FilteredSearchOrder::Random,
                    },
                    FilteredSearchTerm {
                        search: new_search,
                        limit: 20,
                        order: FilteredSearchOrder::Due,
                    },
                ],
                preview_again_secs: 60,
                preview_hard_secs: 600,
                preview_good_secs: 0,
            },
        })
    }

    /// Saves and rebuilds a filtered deck and makes it the current one. Returns its id.
    ///
    /// Like Anki, a build that pulls in no cards fails (`InvalidInput`) and nothing is saved.
    pub fn add_or_update_filtered_deck(
        &mut self,
        deck: FilteredDeckForUpdate,
    ) -> Result<OpOutput<DeckId>> {
        validate_config(&deck.config)?;
        let name = self.stored_deck_name(NativeDeckName::from_human_name(&deck.name)?)?;
        let current = self.storage.get_deck(deck.id)?.map(|(name, _)| name);
        name.clone().limit_levels().check_length(current.as_ref())?;
        self.transact(Op::BuildFilteredDeck, |col| {
            col.save_and_build_filtered_deck(deck.id, name, deck.config)
        })
    }

    /// Empties then fills; returns cards pulled in.
    pub fn rebuild_filtered_deck(&mut self, id: DeckId) -> Result<OpOutput<u32>> {
        self.require_filtered(id)?;
        self.transact(Op::BuildFilteredDeck, |col| {
            col.rebuild_filtered_deck_inner(id)
        })
    }

    /// Returns all cards to their home decks.
    pub fn empty_filtered_deck(&mut self, id: DeckId) -> Result<OpOutput<()>> {
        self.require_filtered(id)?;
        self.transact(Op::EmptyFilteredDeck, |col| {
            col.empty_filtered_deck_inner(id).map(|_| ())
        })
    }

    /// Defaults for the Custom Study sheet. A filtered deck has none: `InvalidInput` with
    /// `details.reason = "normalDeckRequired"`.
    pub fn custom_study_defaults(&self, deck_id: DeckId) -> Result<CustomStudyDefaults> {
        self.custom_study_defaults_inner(deck_id)
    }

    /// Applies a Custom Study choice (limit change or a "Custom Study Session" filtered deck,
    /// which becomes the current deck).
    pub fn custom_study(
        &mut self,
        deck_id: DeckId,
        request: CustomStudyRequest,
    ) -> Result<OpOutput<()>> {
        self.custom_study_inner(deck_id, request)
    }

    /// Returns every card of filtered deck `id` home (Anki `return_all_cards_in_filtered_deck`).
    /// Returns the number of cards moved. Call inside `transact`.
    pub(crate) fn empty_filtered_deck_inner(&mut self, id: DeckId) -> Result<u32> {
        let mut count = 0;
        for cid in self.storage.card_ids_by_deck(id, CardDeckColumn::Current)? {
            let Some(mut card) = self.storage.get_card(cid)? else {
                continue;
            };
            remove_from_filtered_deck_restoring_queue(&mut card);
            self.update_card(&card)?;
            count += 1;
        }
        Ok(count)
    }

    /// Empties then refills filtered deck `id` from its search terms (ANALYSIS §18).
    /// Call inside `transact`.
    pub(crate) fn rebuild_filtered_deck_inner(&mut self, id: DeckId) -> Result<u32> {
        let config = self.require_filtered(id)?;
        self.empty_filtered_deck_inner(id)?;
        let mut moved = 0u32;
        for term in &config.search_terms {
            let search = term_search(&term.search);
            let mut ids = self.search_cards(&search, SearchOrder::Filtered(term.order))?;
            ids.truncate(usize::try_from(term.limit).unwrap_or(usize::MAX));
            for cid in ids {
                let Some(mut card) = self.storage.get_card(cid)? else {
                    continue;
                };
                // Positions continue across terms (Anki keeps one running position).
                let position = FIRST_POSITION.saturating_add_unsigned(moved);
                move_into_filtered_deck(&mut card, id, config.reschedule, position);
                self.update_card(&card)?;
                moved += 1;
            }
        }
        Ok(moved)
    }

    /// Saves the deck row, then builds it and makes it the current deck, so Study studies it (Anki
    /// filtered/mod.rs:179-184); an empty build is an error (Anki `SearchReturnedNoCards`).
    /// Call inside `transact`.
    pub(crate) fn save_and_build_filtered_deck(
        &mut self,
        id: DeckId,
        name: NativeDeckName,
        config: FilteredDeck,
    ) -> Result<DeckId> {
        let id = self.save_filtered_deck(id, name, config)?;
        if self.rebuild_filtered_deck_inner(id)? == 0 {
            return Err(AppError::invalid_input("no cards matched the search")
                .with_details(serde_json::json!({ "field": "search" })));
        }
        self.set_current_deck(id)?;
        Ok(id)
    }

    /// The settings of filtered deck `id`; `NotFound` / `InvalidInput` otherwise.
    fn require_filtered(&self, id: DeckId) -> Result<FilteredDeck> {
        match self.require_deck_row(id)?.kind {
            DeckKind::Filtered(config) => Ok(config),
            DeckKind::Normal(_) => Err(not_filtered(id)),
        }
    }

    fn require_deck_row(&self, id: DeckId) -> Result<Deck> {
        self.get_deck(id)?
            .ok_or_else(|| AppError::not_found(format!("deck {id} not found")))
    }

    /// Creates (`id` 0) or updates a filtered deck row (name, settings). Missing parents are
    /// created as normal decks; a filtered parent is refused; a clashing name gets `+`.
    fn save_filtered_deck(
        &mut self,
        id: DeckId,
        name: NativeDeckName,
        config: FilteredDeck,
    ) -> Result<DeckId> {
        let name = name.limit_levels();
        if let Some(parent) = name.parent() {
            match self.storage.get_deck_id(&parent)? {
                Some(pid) => {
                    if self.require_deck_row(pid)?.is_filtered() {
                        return Err(AppError::invalid_input(format!(
                            "filtered deck '{}' can't have subdecks",
                            parent.human_name()
                        )));
                    }
                }
                None => {
                    self.get_or_create_normal_deck_inner(parent)?;
                }
            }
        }
        let name = self.unique_name_for(name, id)?;
        let mut deck = if id.0 == 0 {
            // Creates the row as a normal deck; it is converted below.
            let new_id = self.get_or_create_normal_deck_inner(name.clone())?;
            let mut deck = self.require_deck_row(new_id)?;
            deck.common = DeckCommon::default();
            deck
        } else {
            self.require_filtered(id)?;
            self.require_deck_row(id)?
        };
        deck.kind = DeckKind::Filtered(config);
        deck.name = name.human_name();
        deck.mtime = self.now_secs();
        deck.usn = Usn::PENDING;
        self.storage.put_deck(&name, &deck)?;
        Ok(deck.id)
    }

    /// Appends `+` while another deck has the name (Anki `ensure_deck_name_unique`).
    fn unique_name_for(&self, mut name: NativeDeckName, own: DeckId) -> Result<NativeDeckName> {
        while let Some(existing) = self.storage.get_deck_id(&name)? {
            if existing == own {
                break;
            }
            name.0.push('+');
        }
        Ok(name)
    }

    /// Anki's default name: "Filtered Deck HH:MM" (local time, `%H:%M` in the backend), with
    /// `+` appended while another deck has it.
    fn unused_filtered_deck_name(&self) -> Result<String> {
        let now = self.now_secs();
        let local = now.0 - i64::from(self.clock().local_offset_mins_at(now)) * 60;
        let minute_of_day = local.rem_euclid(86_400) / 60;
        let mut name = format!(
            "Filtered Deck {:02}:{:02}",
            minute_of_day / 60,
            minute_of_day % 60
        );
        while self.get_deck_by_name(&name)?.is_some() {
            name.push('+');
        }
        Ok(name)
    }
}

fn not_filtered(id: DeckId) -> AppError {
    AppError::invalid_input(format!("deck {id} is not a filtered deck"))
}

/// One or two terms, each a valid search.
fn validate_config(config: &FilteredDeck) -> Result<()> {
    if config.search_terms.is_empty() || config.search_terms.len() > 2 {
        return Err(AppError::invalid_input(
            "a filtered deck needs one or two search terms",
        ));
    }
    for term in &config.search_terms {
        if !term.search.trim().is_empty() {
            crate::search::normalize_search(&term.search)?;
        }
    }
    Ok(())
}

/// The search actually run for a term: suspended, buried and other filtered decks' cards are
/// never pulled in (Anki `move_cards_matching_term`).
fn term_search(search: &str) -> String {
    let excluded = "-is:suspended -is:buried -deck:filtered";
    if search.trim().is_empty() {
        excluded.to_string()
    } else {
        format!("({search}) {excluded}")
    }
}

/// Anki `Card::move_into_filtered_deck` (v2/v3): home deck and due are kept in
/// `odid`/`odue`; without rescheduling every card goes to the review queue; any positive due
/// (positions, day numbers, learning timestamps) becomes the build position.
fn move_into_filtered_deck(card: &mut Card, deck: DeckId, reschedule: bool, position: i32) {
    card.original_deck_id = card.deck_id;
    card.deck_id = deck;
    card.original_due = card.due;
    if !reschedule {
        card.queue = CardQueue::Review;
    }
    if card.due > 0 {
        card.due = position;
    }
}
