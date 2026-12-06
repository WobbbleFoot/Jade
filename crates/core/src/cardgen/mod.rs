//! Card generation (ANALYSIS §11.5 RULE). Additive only; Empty Cards is separate (P12.07a).
//!
//! Owner: templates (P02.05). Contract: master.
//!
//! A port of Anki's rslib/src/notetype/cardgen.rs:
//! - Normal note types: template *i* needs a card when its parsed question template
//!   [`renders_with_fields`](crate::template::ParsedTemplate::renders_with_fields) the note's
//!   non-empty fields plus the special fields (`{{Deck}}`, `{{Card}}`, …; `{{Tags}}` only on a
//!   tagged note; a real field of the same name wins). `{{FrontSide}}` and the renderer's
//!   `c<ord>` pseudo-field are empty, and literal text alone never makes a card. A template
//!   that doesn't parse makes no card.
//! - Cloze note types: one card per cloze number found in any of the note's fields;
//!   `ord = min(n − 1, 499)`, de-duplicated (Anki would repeat ord 499; a Jade difference).
//!   Cloze cards and the forced card 0 never take a template deck override.
//! - [`Collection::generate_cards_for_note`] only adds missing ords; it never removes cards.

use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap, HashSet};

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::cards::{Card, CardType};
use crate::collection::Collection;
use crate::deckconfig::NewCardInsertOrder;
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId, NoteId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{Notetype, SPECIAL_FIELDS};
use crate::template::{ParsedTemplate, field_is_empty};

#[cfg(test)]
mod tests;

/// A card that should exist for a note.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CardToGenerate {
    /// 0-based template index (cloze: number − 1, at most [`MAX_CLOZE_ORD`]).
    pub ord: u16,
    /// Template deck override, if any (always `None` for cloze cards, as in Anki).
    pub target_deck_id: Option<DeckId>,
}

/// The highest card ord a cloze number makes (Anki's `.min(499)`,
/// rslib/src/notetype/cardgen.rs:170).
const MAX_CLOZE_ORD: u16 = 499;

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
    /// Requested deck → (deck the card goes to, its preset inserts new cards randomly), read
    /// once per context (Anki's `CardGenCache.deck_configs`, rslib/src/notetype/cardgen.rs:
    /// 315-342). Decks don't change while cards are generated inside one transaction.
    decks: RefCell<HashMap<DeckId, (DeckId, bool)>>,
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
        Self {
            notetype,
            cards,
            decks: RefCell::default(),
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

    /// Anki's `new_cards_required_cloze` (rslib/src/notetype/cardgen.rs:160-181): the cloze
    /// numbers of **every** field (`cloze_number_in_fields(note.fields())`, cloze.rs:482-488),
    /// `ord = min(n − 1, 499)`, and no template deck override (`did: extracted.deck_id`).
    /// Numbers above 500 all map to ord 499; Anki would then add one card per number (Check
    /// Database deletes the duplicates later), Jade adds one (master, CARDGEN-PARITY-2).
    fn cards_required_cloze(&self, note: &Note) -> Vec<CardToGenerate> {
        let ords: BTreeSet<u16> = note
            .fields
            .iter()
            .flat_map(|text| crate::cloze::cloze_ordinals(text))
            // `cloze_ordinals` never yields 0.
            .map(|number| number.saturating_sub(1).min(MAX_CLOZE_ORD))
            .collect();
        ords.into_iter()
            .map(|ord| CardToGenerate {
                ord,
                target_deck_id: None,
            })
            .collect()
    }
}

/// The keys card generation treats as non-empty, as Anki's `new_cards_required_normal`
/// (rslib/src/notetype/cardgen.rs:120-139): the note's non-empty real fields, plus every
/// [`SPECIAL_FIELDS`] name not shadowed by a real field (case-sensitive), except `FrontSide`
/// (never) and `Tags` (only when the note has tags). The `c<ord>` pseudo-field never counts.
fn nonempty_fields<'a>(notetype: &'a Notetype, note: &Note) -> HashSet<&'a str> {
    let mut nonempty: HashSet<&'a str> = note
        .fields
        .iter()
        .zip(&notetype.fields)
        .filter(|(text, _)| !field_is_empty(text))
        .map(|(_, field)| field.name.as_str())
        .collect();
    for special in SPECIAL_FIELDS {
        if special != "FrontSide"
            && (special != "Tags" || !note.tags.is_empty())
            && !notetype.fields.iter().any(|field| field.name == special)
        {
            nonempty.insert(special);
        }
    }
    nonempty
}

/// The part of an existing card that card generation reads (Anki's `AlreadyGeneratedCardInfo`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ExistingCardInfo {
    pub(crate) ord: u16,
    /// `odid` while in a filtered deck, else `did`.
    pub(crate) home_deck_id: DeckId,
    /// The new-queue position if the card is new: `max(odue, 0)` when `odue != 0`, else
    /// `max(due, 0)`.
    pub(crate) position_if_new: Option<u32>,
}

impl ExistingCardInfo {
    fn of(card: &Card) -> Self {
        Self::from_parts(
            card.template_idx,
            card.ctype,
            card.deck_id,
            card.original_deck_id,
            card.due,
            card.original_due,
        )
    }

    /// The one home-deck and position-if-new rule, for a loaded card and for a raw row, as
    /// Anki's rslib/src/storage/notetype/existing_cards.sql: the home deck is `odid` when it is
    /// set, else `did` (:5-11). Only a new card has a position: its `odue` when that is non-zero,
    /// else its `due`, either clamped at 0 (:13-25). The position picks by `odue`, not `odid`,
    /// so a filtered card with `odue` 0 gives its `due`.
    fn from_parts(
        ord: u16,
        ctype: CardType,
        did: DeckId,
        odid: DeckId,
        due: i32,
        odue: i32,
    ) -> Self {
        let position_if_new = (ctype == CardType::New).then(|| {
            let position = if odue != 0 { odue } else { due };
            // Clamped at 0 first, so the conversion cannot fail.
            u32::try_from(position.max(0)).unwrap_or(0)
        });
        Self {
            ord,
            home_deck_id: if odid.0 != 0 { odid } else { did },
            position_if_new,
        }
    }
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
    /// `cards` in card id order, as Anki reads them (existing_cards.sql has no ORDER BY; the
    /// lookup by note walks ix_cards_nid, whose equal keys go by rowid): the first new one gives
    /// the shared position (rslib/src/notetype/cardgen.rs:204-226).
    fn from_info(cards: &[ExistingCardInfo]) -> Self {
        let mut ords = HashSet::new();
        let mut decks = HashSet::new();
        let mut due = None;
        for card in cards {
            ords.insert(card.ord);
            decks.insert(card.home_deck_id);
            if due.is_none() {
                due = card.position_if_new;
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

    /// Creates missing cards for a saved note into `deck_id` (normal-template overrides win;
    /// filtered → Default);
    /// new-card due from `nextPos` or random per preset. Returns cards added. Call in `transact`.
    ///
    /// Deck per card: template override (normal note types only) → the deck all existing cards
    /// share → `deck_id`; a deck that is missing or filtered falls back to Default. New siblings
    /// take the position of an existing new card; otherwise one position is taken from `nextPos`
    /// for the whole call and each card randomises it when its own deck's preset inserts new
    /// cards randomly. As in Anki, a note with no cards that would get none gets card 0 (in the
    /// shared or requested deck, never the override) so it is never left without cards.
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
        // `get_cards_of_note` gives `(ord, id)` order; card generation reads card id order.
        let mut cards = self.get_cards_of_note(note.id)?;
        cards.sort_by_key(|card| card.id);
        let existing: Vec<ExistingCardInfo> = cards.iter().map(ExistingCardInfo::of).collect();
        self.generate_cards_for_note_with(&ctx, note, &existing, deck_id)
    }

    /// [`Collection::generate_cards_for_note`] with the note type's context built once and the
    /// note's cards already read (`existing`, in card id order), for a loop over many notes
    /// (Anki `generate_cards_for_notetype`, rslib/src/notetype/cardgen.rs:269-290).
    pub(crate) fn generate_cards_for_note_with(
        &mut self,
        ctx: &CardGenContext<'_>,
        note: &Note,
        existing: &[ExistingCardInfo],
        deck_id: DeckId,
    ) -> Result<u32> {
        let existing = ExistingCards::from_info(existing);
        let mut required = ctx.cards_required(note);
        if required.is_empty() && existing.ords.is_empty() {
            // Anki's `ensure_not_empty` card goes to `extracted.deck_id`, never the template's
            // override (rslib/src/notetype/cardgen.rs:107-114).
            required.push(CardToGenerate {
                ord: 0,
                target_deck_id: None,
            });
        }
        // One `nextPos` per note, taken when the first card needs it; each card then applies
        // its own deck's preset insert order (Anki `due_for_deck`, cardgen.rs:315-342). An
        // existing new sibling's position wins (`add_generated_cards`, :299-313).
        let mut next_position = None;
        let mut added = 0;
        for wanted in required {
            if existing.ords.contains(&wanted.ord) {
                continue;
            }
            let requested = wanted
                .target_deck_id
                .or(existing.deck_id)
                .unwrap_or(deck_id);
            let (did, random) = self.cached_deck_for_adding(ctx, requested)?;
            let due = match existing.due {
                Some(due) => due,
                None => {
                    let position = match next_position {
                        Some(position) => position,
                        None => {
                            let position = self.next_new_card_position()?;
                            next_position = Some(position);
                            position
                        }
                    };
                    if random {
                        random_position(position)
                    } else {
                        position
                    }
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

    /// The cards of every note of `notetype_id` that has cards, grouped by note in note id order,
    /// each group in card id order, the order the per-note path sorts to: one query for the whole
    /// note type, like Anki's `existing_cards_for_notetype`
    /// (rslib/src/storage/notetype/mod.rs:291-302), whose rows within a note come in card id
    /// order. Notes without cards are not listed.
    pub(crate) fn existing_cards_for_notetype(
        &self,
        notetype_id: NotetypeId,
    ) -> Result<Vec<(NoteId, Vec<ExistingCardInfo>)>> {
        let mut stmt = self.storage.db().prepare_cached(
            "SELECT c.nid, c.ord, c.did, c.odid, c.type, c.due, c.odue FROM cards c \
             WHERE c.nid IN (SELECT id FROM notes WHERE mid = ?1) ORDER BY c.nid, c.id",
        )?;
        let rows = stmt
            .query_map([notetype_id.0], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut out: Vec<(NoteId, Vec<ExistingCardInfo>)> = Vec::new();
        for (nid, ord, did, odid, ctype, due, odue) in rows {
            let narrow = |value: i64, column: &str| {
                i32::try_from(value).map_err(|_| {
                    AppError::db(format!("note {nid}: card {column} out of range: {value}"))
                })
            };
            let ord = u16::try_from(ord)
                .map_err(|_| AppError::db(format!("note {nid}: card ord out of range: {ord}")))?;
            let (due, odue) = (narrow(due, "due")?, narrow(odue, "odue")?);
            // As the card reader: an unknown type is a database error.
            let ctype = crate::storage::card_type_from_i64(ctype)
                .ok_or_else(|| AppError::db(format!("note {nid}: card invalid type {ctype}")))?;
            let info =
                ExistingCardInfo::from_parts(ord, ctype, DeckId(did), DeckId(odid), due, odue);
            match out.last_mut() {
                Some((last, cards)) if last.0 == nid => cards.push(info),
                _ => out.push((NoteId(nid), vec![info])),
            }
        }
        Ok(out)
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

    /// [`Self::deck_for_adding`] and whether that deck's preset inserts new cards randomly,
    /// read once per `ctx` for each requested deck.
    fn cached_deck_for_adding(
        &self,
        ctx: &CardGenContext<'_>,
        requested: DeckId,
    ) -> Result<(DeckId, bool)> {
        if let Some(&hit) = ctx.decks.borrow().get(&requested) {
            return Ok(hit);
        }
        let (did, config_id) = self.deck_for_adding(requested)?;
        let entry = (did, self.inserts_new_cards_randomly(config_id)?);
        ctx.decks.borrow_mut().insert(requested, entry);
        Ok(entry)
    }

    /// Whether the preset (Default if it is missing) inserts new cards in random order.
    fn inserts_new_cards_randomly(&self, config_id: DeckConfigId) -> Result<bool> {
        let config = match self.get_deck_config(config_id)? {
            Some(config) => Some(config),
            None => self.get_deck_config(DeckConfigId::DEFAULT)?,
        };
        Ok(config
            .is_some_and(|config| config.inner.new_card_insert_order == NewCardInsertOrder::Random))
    }
}
