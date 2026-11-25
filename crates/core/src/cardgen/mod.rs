//! Card generation (ANALYSIS §11.5 RULE). Additive only; Empty Cards is separate (P12.07a).
//!
//! Owner: templates (P02.05). Contract: master.
//!
//! A port of Anki's rslib/src/notetype/cardgen.rs:
//! - Normal note types: template *i* needs a card when its parsed question template
//!   [`renders_with_fields`](crate::template::ParsedTemplate::renders_with_fields) the note's
//!   non-empty fields. Only real fields count: `{{FrontSide}}`, special fields (`{{Tags}}`, …)
//!   and the renderer's `c<ord>` pseudo-field are empty, and literal text alone never makes a
//!   card. A template that doesn't parse makes no card.
//! - Cloze note types: one card per cloze number found in the fields the first template uses
//!   with the `cloze` filter; `ord = n − 1`.
//! - [`Collection::generate_cards_for_note`] only adds missing ords; it never removes cards.

use std::collections::{BTreeSet, HashSet};

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::cards::{Card, CardType};
use crate::collection::Collection;
use crate::deckconfig::NewCardInsertOrder;
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId};
use crate::notes::Note;
use crate::notetype::Notetype;
use crate::template::{ParsedTemplate, field_is_empty};

#[cfg(test)]
mod tests;

/// A card that should exist for a note.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CardToGenerate {
    /// 0-based template index (cloze: number − 1).
    pub ord: u16,
    /// Template deck override, if any.
    pub target_deck_id: Option<DeckId>,
}

/// One template's pre-parsed question and deck override.
struct SingleCardGenContext {
    /// `None` if the question template doesn't parse.
    template: Option<ParsedTemplate>,
    target_deck_id: Option<DeckId>,
}

/// Card generation state for one note type (templates parsed once, reusable across notes).
pub(crate) struct CardGenContext<'a> {
    notetype: &'a Notetype,
    cards: Vec<SingleCardGenContext>,
    /// Cloze note types: indexes of the fields read with the `cloze` filter.
    cloze_fields: HashSet<usize>,
}

impl<'a> CardGenContext<'a> {
    pub(crate) fn new(notetype: &'a Notetype) -> Self {
        let cards: Vec<_> = notetype
            .templates
            .iter()
            .map(|template| SingleCardGenContext {
                template: ParsedTemplate::from_text(&template.config.q_format).ok(),
                target_deck_id: template.config.target_deck_id.filter(|id| id.0 != 0),
            })
            .collect();
        let cloze_fields = if notetype.is_cloze() {
            cards
                .first()
                .and_then(|card| card.template.as_ref())
                .map(|template| {
                    template
                        .cloze_field_names()
                        .into_iter()
                        .filter_map(|name| notetype.fields.iter().position(|f| f.name == name))
                        .collect()
                })
                .unwrap_or_default()
        } else {
            HashSet::new()
        };
        Self {
            notetype,
            cards,
            cloze_fields,
        }
    }

    /// Every card `note` needs, in ord order (existing cards are not considered).
    pub(crate) fn cards_required(&self, note: &Note) -> Vec<CardToGenerate> {
        if self.notetype.is_cloze() {
            self.cards_required_cloze(note)
        } else {
            self.cards_required_normal(note)
        }
    }

    fn cards_required_normal(&self, note: &Note) -> Vec<CardToGenerate> {
        let nonempty = nonempty_fields(self.notetype, note);
        self.cards
            .iter()
            .enumerate()
            .filter(|(_, card)| {
                card.template
                    .as_ref()
                    .is_some_and(|template| template.renders_with_fields(&nonempty))
            })
            .filter_map(|(ord, card)| {
                Some(CardToGenerate {
                    ord: u16::try_from(ord).ok()?,
                    target_deck_id: card.target_deck_id,
                })
            })
            .collect()
    }

    fn cards_required_cloze(&self, note: &Note) -> Vec<CardToGenerate> {
        let mut numbers = BTreeSet::new();
        for (idx, text) in note.fields.iter().enumerate() {
            if self.cloze_fields.contains(&idx) {
                numbers.extend(crate::cloze::cloze_ordinals(text));
            }
        }
        let target_deck_id = self.cards.first().and_then(|card| card.target_deck_id);
        numbers
            .into_iter()
            .map(|number| CardToGenerate {
                // `cloze_ordinals` never yields 0.
                ord: number.saturating_sub(1),
                target_deck_id,
            })
            .collect()
    }
}

/// Names of the note's fields that are not empty (Anki's `Note::nonempty_fields`). Only real
/// fields: special fields and the `c<ord>` pseudo-field are never included.
fn nonempty_fields<'a>(notetype: &'a Notetype, note: &Note) -> HashSet<&'a str> {
    note.fields
        .iter()
        .zip(&notetype.fields)
        .filter(|(text, _)| !field_is_empty(text))
        .map(|(_, field)| field.name.as_str())
        .collect()
}

/// What a note's existing cards tell us about where new siblings go (Anki's
/// `extract_data_from_existing_cards`).
struct ExistingCards {
    ords: HashSet<u16>,
    /// The home deck, when every existing card shares one.
    deck_id: Option<DeckId>,
    /// The new-queue position of the first existing new card, shared by new siblings.
    due: Option<u32>,
}

impl ExistingCards {
    fn from_cards(cards: &[Card]) -> Self {
        let mut ords = HashSet::new();
        let mut decks = HashSet::new();
        let mut due = None;
        for card in cards {
            ords.insert(card.template_idx);
            decks.insert(card.home_deck_id());
            if due.is_none() {
                due = position_if_new(card);
            }
        }
        let deck_id = if decks.len() == 1 {
            decks.into_iter().next()
        } else {
            None
        };
        Self { ords, deck_id, due }
    }
}

/// The new-queue position of a new card (its home `due` while in a filtered deck).
fn position_if_new(card: &Card) -> Option<u32> {
    if card.ctype != CardType::New {
        return None;
    }
    let due = if card.original_deck_id.0 != 0 {
        card.original_due
    } else {
        card.due
    };
    u32::try_from(due).ok()
}

/// Anki's scheduler/new.rs `random_position`: a deterministic random new-queue position in
/// `1..max(highest_position, 1000)`, seeded with `highest_position` (`StdRng`, ADR-0011).
pub(crate) fn random_position(highest_position: u32) -> u32 {
    let mut rng = StdRng::seed_from_u64(u64::from(highest_position));
    rng.random_range(1..highest_position.max(1000))
}

impl Collection {
    /// Cards `note` needs under `notetype` (normal: front renders non-empty; cloze: per number).
    ///
    /// Pure: existing cards are not considered and nothing is written.
    pub fn cards_required(&self, notetype: &Notetype, note: &Note) -> Result<Vec<CardToGenerate>> {
        Ok(CardGenContext::new(notetype).cards_required(note))
    }

    /// Creates missing cards for a saved note into `deck_id` (overrides win; filtered → Default);
    /// new-card due from `nextPos` or random per preset. Returns cards added. Call in `transact`.
    ///
    /// Deck per card: template override → the deck all existing cards share → `deck_id`; a deck
    /// that is missing or filtered falls back to Default. New siblings take the position of an
    /// existing new card; otherwise one position is taken from `nextPos` for the whole call
    /// (randomised when the preset's insert order is Random). As in Anki, a note with no cards
    /// that would get none gets card 0 so it is never left without cards.
    pub fn generate_cards_for_note(&mut self, note: &Note, deck_id: DeckId) -> Result<u32> {
        if note.id.0 == 0 {
            return Err(AppError::invalid_input(
                "note must be saved before generating cards",
            ));
        }
        let notetype = self.get_notetype(note.notetype_id)?.ok_or_else(|| {
            AppError::not_found(format!("note type {} not found", note.notetype_id))
        })?;
        let ctx = CardGenContext::new(&notetype);
        let existing = ExistingCards::from_cards(&self.get_cards_of_note(note.id)?);
        let mut required = ctx.cards_required(note);
        if required.is_empty() && existing.ords.is_empty() {
            required.push(CardToGenerate {
                ord: 0,
                target_deck_id: ctx.cards.first().and_then(|card| card.target_deck_id),
            });
        }
        let mut shared_due = existing.due;
        let mut added = 0;
        for wanted in required {
            if existing.ords.contains(&wanted.ord) {
                continue;
            }
            let requested = wanted
                .target_deck_id
                .or(existing.deck_id)
                .unwrap_or(deck_id);
            let (did, config_id) = self.deck_for_adding(requested)?;
            let due = match shared_due {
                Some(due) => due,
                None => {
                    let due = self.due_for_new_card(config_id)?;
                    shared_due = Some(due);
                    due
                }
            };
            let mut card = Card {
                note_id: note.id,
                deck_id: did,
                template_idx: wanted.ord,
                due: i32::try_from(due).unwrap_or(i32::MAX),
                ..Card::default()
            };
            self.add_card(&mut card)?;
            added += 1;
        }
        Ok(added)
    }

    /// The deck a new card goes to and its preset: `did` if it is a normal deck, else Default.
    fn deck_for_adding(&self, did: DeckId) -> Result<(DeckId, DeckConfigId)> {
        if let Some(deck) = self.get_deck(did)?
            && let DeckKind::Normal(normal) = deck.kind
        {
            return Ok((did, normal.config_id));
        }
        let config_id = match self.get_deck(DeckId::DEFAULT)?.map(|deck| deck.kind) {
            Some(DeckKind::Normal(normal)) => normal.config_id,
            _ => DeckConfigId::DEFAULT,
        };
        Ok((DeckId::DEFAULT, config_id))
    }

    /// Takes the next `nextPos` and randomises it if the preset inserts new cards randomly.
    fn due_for_new_card(&mut self, config_id: DeckConfigId) -> Result<u32> {
        let config = match self.get_deck_config(config_id)? {
            Some(config) => Some(config),
            None => self.get_deck_config(DeckConfigId::DEFAULT)?,
        };
        let order = config.map(|config| config.inner.new_card_insert_order);
        let position = self.next_new_card_position()?;
        Ok(match order {
            Some(NewCardInsertOrder::Random) => random_position(position),
            _ => position,
        })
    }
}
