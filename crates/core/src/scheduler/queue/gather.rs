//! Gathering cards for the study queue (ANALYSIS §9.1 RULE, §9.3, §10; ported from Anki's
//! `scheduler/queue/builder/gathering.rs` and the `for_each_*_card_in_active_decks` queries).
//!
//! Order: intraday learning (no limit) → interday learning → reviews (both against the review
//! limit, in the preset's review order) → new cards (new limit, by gather priority). The limit
//! tree is checked per card against the card's current deck, and siblings are skipped per the
//! bury settings of the sibling seen first. "Active decks" = the selected deck + children.

use std::collections::HashMap;

use rusqlite::types::Value;

use super::limits::{COLLECTION_ROOT, LimitKind, LimitTreeMap};
use crate::cards::FsrsMemoryState;
use crate::cards::{CardData, CardQueue};
use crate::collection::Collection;
use crate::deckconfig::{DeckConfig, DeckConfigInner, NewCardGatherPriority, ReviewCardOrder};
use crate::decks::{Deck, DeckKind};
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckConfigId, DeckId, NoteId};
use crate::scheduler::fsrs::retrievability::{
    LEGACY_DECAY, data_retrievability, retrievability_at,
};
use crate::scheduler::timing::SchedTimingToday;

/// The columns a queue needs, without loading the full card.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct GatheredCard {
    pub id: CardId,
    pub note_id: NoteId,
    /// The deck the card is in now (limits apply to it).
    pub deck_id: DeckId,
    /// `original_deck_id` in a filtered deck, else `deck_id` (bury settings come from it).
    pub home_deck_id: DeckId,
    pub template_idx: u16,
    pub queue: CardQueue,
    /// Day number, unix secs (intraday learning) or new position.
    pub due: i32,
    pub original_due: i32,
    pub interval: u32,
    pub ease_factor: u16,
    pub reps: u32,
    pub mtime: i64,
    pub data: CardData,
}

/// The four gathered sub-queues, in gather order, plus what is left of the limits.
#[derive(Debug, Clone)]
pub(crate) struct GatheredCards {
    pub intraday_learning: Vec<GatheredCard>,
    pub day_learning: Vec<GatheredCard>,
    pub review: Vec<GatheredCard>,
    pub new: Vec<GatheredCard>,
    /// What is left of the limits after gathering (tests; deck counts use their own pass).
    #[cfg_attr(not(test), allow(dead_code))]
    pub limits: LimitTreeMap,
}

/// Which siblings are skipped once a card of the note is queued (Anki `BuryMode`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct BuryMode {
    bury_new: bool,
    bury_reviews: bool,
    bury_interday_learning: bool,
}

impl BuryMode {
    fn from_config(config: &DeckConfigInner) -> Self {
        Self {
            bury_new: config.bury_new,
            bury_reviews: config.bury_reviews,
            bury_interday_learning: config.bury_interday_learning,
        }
    }

    fn union(self, other: Self) -> Self {
        Self {
            bury_new: self.bury_new || other.bury_new,
            bury_reviews: self.bury_reviews || other.bury_reviews,
            bury_interday_learning: self.bury_interday_learning || other.bury_interday_learning,
        }
    }
}

/// Anki `NewCardSorting`: the SQL order of new cards while gathering.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NewCardSorting {
    LowestPosition,
    HighestPosition,
    RandomNotes(u32),
    RandomCards(u32),
}

impl NewCardSorting {
    fn sql(self) -> String {
        match self {
            Self::LowestPosition => "due ASC, ord ASC, id ASC".into(),
            Self::HighestPosition => "due DESC, ord ASC, id ASC".into(),
            Self::RandomNotes(salt) => format!("fnvhash(nid, {salt}), ord ASC, id ASC"),
            Self::RandomCards(salt) => format!("fnvhash(id, {salt}), id ASC"),
        }
    }
}

/// Anki `knuth_salt`: spreads the day number so random orders change every day.
pub(crate) fn knuth_salt(days_elapsed: u32) -> u32 {
    days_elapsed.wrapping_mul(2_654_435_761)
}

/// SQL ORDER BY for due cards (Anki `review_order_sql`). `deck_rank` ranks the active decks.
/// The orders that read the memory state (retrievability, and the ease orders under FSRS) are
/// applied afterwards in Rust (`sort_by_memory_state`); SQL then only provides the deterministic
/// tie-break.
fn review_order_sql(order: ReviewCardOrder, deck_rank: &str, fsrs: bool) -> String {
    let mut terms: Vec<String> = match order {
        ReviewCardOrder::Day => vec!["due".into()],
        ReviewCardOrder::DayThenDeck => vec!["due".into(), deck_rank.into()],
        ReviewCardOrder::DeckThenDay => vec![deck_rank.into(), "due".into()],
        ReviewCardOrder::IntervalsAscending => vec!["ivl ASC".into()],
        ReviewCardOrder::IntervalsDescending => vec!["ivl DESC".into()],
        ReviewCardOrder::EaseAscending | ReviewCardOrder::EaseDescending if fsrs => Vec::new(),
        ReviewCardOrder::EaseAscending => vec!["factor ASC".into()],
        ReviewCardOrder::EaseDescending => vec!["factor DESC".into()],
        ReviewCardOrder::Added => vec!["nid ASC".into(), "ord ASC".into()],
        ReviewCardOrder::ReverseAdded => vec!["nid DESC".into(), "ord ASC".into()],
        ReviewCardOrder::Random
        | ReviewCardOrder::RetrievabilityAscending
        | ReviewCardOrder::RetrievabilityDescending
        | ReviewCardOrder::RelativeOverdueness => Vec::new(),
    };
    terms.push("fnvhash(id, mod)".into());
    terms.join(", ")
}

impl GatheredCard {
    /// Retrievability now. With FSRS and a memory state: the FSRS curve on the stored
    /// stability. Otherwise the same curve with the interval as stability (SM-2: a card
    /// exactly due has R = 0.9; more overdue relative to its interval → lower).
    fn retrievability(&self, timing: &SchedTimingToday, fsrs: bool) -> f32 {
        let home_due = if self.original_due != 0 {
            self.original_due
        } else {
            self.due
        };
        let (due, ivl) = (i64::from(home_due), i64::from(self.interval));
        let days = i64::from(timing.days_elapsed);
        if fsrs
            && let Some(r) =
                data_retrievability(&self.data, due, ivl, days, timing.next_day_at, timing.now)
        {
            return r;
        }
        // SM-2 (or no memory state): the same curve with the interval as stability and the
        // legacy decay, from the day of the last review.
        let memory = FsrsMemoryState {
            stability: self.interval.max(1) as f32,
            difficulty: 5.0,
        };
        let elapsed_secs =
            u32::try_from((days - (due - ivl)).max(0).saturating_mul(86_400)).unwrap_or(u32::MAX);
        retrievability_at(memory, elapsed_secs, LEGACY_DECAY)
    }
}

/// Applies the review orders that read the memory state (stable: SQL tie-break kept): the
/// retrievability ones, and under FSRS the ease ones, where "ascending ease" is the highest
/// difficulty first (Anki `storage/card/mod.rs:865-876`).
fn sort_by_memory_state(
    cards: &mut [GatheredCard],
    order: ReviewCardOrder,
    timing: &SchedTimingToday,
    fsrs: bool,
    desired_retention: impl Fn(&GatheredCard) -> f32,
) {
    let key = |card: &GatheredCard| -> f32 {
        let r = card.retrievability(timing, fsrs);
        match order {
            ReviewCardOrder::RelativeOverdueness => r / desired_retention(card).max(0.01),
            _ => r,
        }
    };
    // Stored with 3 decimals (ANALYSIS §8.3), so thousandths are exact. No difficulty sorts
    // below any other, as SQL NULL does.
    let difficulty = |card: &GatheredCard| {
        let stored = card.data.fsrs_difficulty?;
        Some((stored * 1000.0).round() as i64)
    };
    // The cached keys move the (large) cards once: about 11 ms for 50k due cards.
    match order {
        ReviewCardOrder::EaseAscending if fsrs => {
            cards.sort_by_cached_key(|card| std::cmp::Reverse(difficulty(card)));
        }
        ReviewCardOrder::EaseDescending if fsrs => cards.sort_by_cached_key(difficulty),
        ReviewCardOrder::RetrievabilityAscending | ReviewCardOrder::RelativeOverdueness => {
            cards.sort_by(|a, b| key(a).total_cmp(&key(b)));
        }
        ReviewCardOrder::RetrievabilityDescending => {
            cards.sort_by(|a, b| key(b).total_cmp(&key(a)));
        }
        _ => {}
    }
}

const COLUMNS: &str = "id, nid, did, odid, ord, queue, due, odue, ivl, factor, reps, mod, data";

fn gathered_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<GatheredCard> {
    let deck_id = DeckId(row.get(2)?);
    let original_deck_id: i64 = row.get(3)?;
    let queue: i64 = row.get(5)?;
    let data: String = row.get(12)?;
    Ok(GatheredCard {
        id: CardId(row.get(0)?),
        note_id: NoteId(row.get(1)?),
        deck_id,
        home_deck_id: if original_deck_id != 0 {
            DeckId(original_deck_id)
        } else {
            deck_id
        },
        template_idx: row.get(4)?,
        queue: crate::storage::card_queue_from_i64(queue).unwrap_or_default(),
        due: row.get(6)?,
        original_due: row.get(7)?,
        interval: row.get::<_, i64>(8)?.clamp(0, i64::from(u32::MAX)) as u32,
        ease_factor: row.get::<_, i64>(9)?.clamp(0, i64::from(u16::MAX)) as u16,
        reps: row.get::<_, i64>(10)?.clamp(0, i64::from(u32::MAX)) as u32,
        mtime: row.get(11)?,
        data: CardData::from_json(&data),
    })
}

/// Everything gathering needs, computed once.
struct Context {
    timing: SchedTimingToday,
    fsrs: bool,
    /// Active decks, selected first then children by name, as a JSON array (bound).
    active_json: String,
    active: Vec<DeckId>,
    /// The selected deck's preset options (defaults for a filtered deck).
    options: DeckConfigInner,
    /// Home deck → preset options.
    deck_options: HashMap<DeckId, DeckConfigInner>,
}

/// The gatherer state (Anki `QueueBuilder`).
struct Gatherer {
    limits: LimitTreeMap,
    seen_notes: HashMap<NoteId, BuryMode>,
    out_intraday: Vec<GatheredCard>,
    out_day_learning: Vec<GatheredCard>,
    out_review: Vec<GatheredCard>,
    out_new: Vec<GatheredCard>,
}

impl Gatherer {
    /// Records the card's note; returns the bury mode of siblings seen before it, if any.
    fn bury_mode_of_previous_siblings(
        &mut self,
        card: &GatheredCard,
        ctx: &Context,
    ) -> Option<BuryMode> {
        let mode = ctx
            .deck_options
            .get(&card.home_deck_id)
            .map(BuryMode::from_config)
            .unwrap_or_default();
        match self.seen_notes.get_mut(&card.note_id) {
            Some(previous) => {
                let before = *previous;
                *previous = previous.union(mode);
                Some(before)
            }
            None => {
                self.seen_notes.insert(card.note_id, mode);
                None
            }
        }
    }

    /// Anki `add_due_card`: false when a queued sibling's settings bury this card.
    fn add_due_card(&mut self, card: GatheredCard, ctx: &Context) -> bool {
        let is_review = card.queue == CardQueue::Review;
        let bury = self
            .bury_mode_of_previous_siblings(&card, ctx)
            .is_some_and(|mode| {
                if is_review {
                    mode.bury_reviews
                } else {
                    mode.bury_interday_learning
                }
            });
        if bury {
            return false;
        }
        if is_review {
            self.out_review.push(card);
        } else {
            self.out_day_learning.push(card);
        }
        true
    }

    /// Anki `add_new_card`.
    fn add_new_card(&mut self, card: GatheredCard, ctx: &Context) -> bool {
        let bury = self
            .bury_mode_of_previous_siblings(&card, ctx)
            .is_some_and(|mode| mode.bury_new);
        if !bury {
            self.out_new.push(card);
        }
        !bury
    }

    /// Takes due cards (already in order) while the review limits allow.
    fn take_due(&mut self, cards: Vec<GatheredCard>, ctx: &Context) {
        for card in cards {
            if self.limits.root_limit_reached(LimitKind::Review) {
                break;
            }
            let deck = card.deck_id;
            if !self.limits.limit_reached(deck, LimitKind::Review) && self.add_due_card(card, ctx) {
                self.limits
                    .decrement_deck_and_parent_limits(deck, LimitKind::Review);
            }
        }
    }

    /// Takes new cards (already in order) while the new limits allow. With `deck`, stops at
    /// that deck's limit (gathering deck by deck).
    fn take_new(&mut self, cards: Vec<GatheredCard>, ctx: &Context, deck: Option<DeckId>) {
        for card in cards {
            if self.limits.root_limit_reached(LimitKind::New) {
                break;
            }
            let card_deck = card.deck_id;
            if self.limits.limit_reached(card_deck, LimitKind::New) {
                if deck.is_some() {
                    break;
                }
                continue;
            }
            if self.add_new_card(card, ctx) {
                self.limits
                    .decrement_deck_and_parent_limits(card_deck, LimitKind::New);
            }
        }
    }
}

impl Collection {
    /// Gathers the study queue's candidate cards for `selected` (ANALYSIS §9.1).
    pub(crate) fn gather_cards(&self, selected: DeckId) -> Result<GatheredCards> {
        let ctx = self.gather_context(selected)?;
        let mut g = Gatherer {
            limits: if selected == COLLECTION_ROOT {
                self.collection_limit_tree()?
            } else {
                self.limit_tree(selected)?
            },
            seen_notes: HashMap::new(),
            out_intraday: Vec::new(),
            out_day_learning: Vec::new(),
            out_review: Vec::new(),
            out_new: Vec::new(),
        };

        // 1. Intraday learning (incl. filtered preview): always shown, no limit.
        let intraday = self.query_gathered(
            "queue IN (1, 4) AND due < ?2",
            "due, id",
            &ctx,
            &[Value::Integer(ctx.timing.next_day_at.0)],
        )?;
        for card in intraday {
            g.bury_mode_of_previous_siblings(&card, &ctx);
            g.out_intraday.push(card);
        }

        // 2./3. Interday learning, then reviews, in the review order.
        let deck_rank = "(SELECT key FROM json_each(?1) WHERE value = did)";
        let order = ctx.options.review_order;
        let order_sql = review_order_sql(order, deck_rank, ctx.fsrs);
        let today = i64::from(ctx.timing.days_elapsed);
        for queue in [CardQueue::DayLearn, CardQueue::Review] {
            if g.limits.root_limit_reached(LimitKind::Review) {
                break;
            }
            let mut cards = self.query_gathered(
                "queue = ?2 AND due <= ?3",
                &order_sql,
                &ctx,
                &[
                    Value::Integer(i64::from(queue as i8)),
                    Value::Integer(today),
                ],
            )?;
            sort_by_memory_state(&mut cards, order, &ctx.timing, ctx.fsrs, |card| {
                card.data.fsrs_desired_retention.unwrap_or_else(|| {
                    ctx.deck_options
                        .get(&card.home_deck_id)
                        .map_or(ctx.options.desired_retention, |o| o.desired_retention)
                })
            });
            g.take_due(cards, &ctx);
        }

        // 4. New cards by gather priority.
        let salt = knuth_salt(ctx.timing.days_elapsed);
        let new_query = |sorting: NewCardSorting, deck: Option<DeckId>| {
            let (filter, args) = match deck {
                Some(deck) => ("queue = 0 AND did = ?2", vec![Value::Integer(deck.0)]),
                None => ("queue = 0", Vec::new()),
            };
            self.query_gathered(filter, &sorting.sql(), &ctx, &args)
        };
        let by_deck = match ctx.options.new_card_gather_priority {
            NewCardGatherPriority::Deck => Some(NewCardSorting::LowestPosition),
            NewCardGatherPriority::DeckThenRandomNotes => Some(NewCardSorting::RandomNotes(salt)),
            _ => None,
        };
        if let Some(sorting) = by_deck {
            for &deck in &ctx.active {
                if g.limits.root_limit_reached(LimitKind::New) {
                    break;
                }
                if g.limits.limit_reached(deck, LimitKind::New) {
                    continue;
                }
                let cards = new_query(sorting, Some(deck))?;
                g.take_new(cards, &ctx, Some(deck));
            }
        } else {
            let sorting = match ctx.options.new_card_gather_priority {
                NewCardGatherPriority::HighestPosition => NewCardSorting::HighestPosition,
                NewCardGatherPriority::RandomNotes => NewCardSorting::RandomNotes(salt),
                NewCardGatherPriority::RandomCards => NewCardSorting::RandomCards(salt),
                _ => NewCardSorting::LowestPosition,
            };
            if !g.limits.root_limit_reached(LimitKind::New) {
                let cards = new_query(sorting, None)?;
                g.take_new(cards, &ctx, None);
            }
        }

        Ok(GatheredCards {
            intraday_learning: g.out_intraday,
            day_learning: g.out_day_learning,
            review: g.out_review,
            new: g.out_new,
            limits: g.limits,
        })
    }

    fn gather_context(&self, selected: DeckId) -> Result<Context> {
        let timing = self.timing_today()?;
        let prefs = self.get_preferences()?;
        let decks = self.get_all_decks()?;
        let presets: HashMap<DeckConfigId, DeckConfig> = self
            .get_deck_configs()?
            .into_iter()
            .map(|c| (c.config.id, c.config))
            .collect();
        let options_of = |deck: &Deck| -> Option<DeckConfigInner> {
            match &deck.kind {
                DeckKind::Normal(normal) => presets
                    .get(&normal.config_id)
                    .or_else(|| presets.get(&DeckConfigId::DEFAULT))
                    .map(|c| c.inner.clone()),
                DeckKind::Filtered(_) => None,
            }
        };
        let options = if selected == COLLECTION_ROOT {
            // Collection-wide: the default preset's order and mix options.
            presets
                .get(&DeckConfigId::DEFAULT)
                .map(|c| c.inner.clone())
                .unwrap_or_default()
        } else {
            let selected_deck = decks
                .iter()
                .find(|d| d.id == selected)
                .ok_or_else(|| AppError::not_found(format!("deck {selected} not found")))?;
            options_of(selected_deck).unwrap_or_default()
        };
        let deck_options = decks
            .iter()
            .filter_map(|d| options_of(d).map(|o| (d.id, o)))
            .collect();
        let active = if selected == COLLECTION_ROOT {
            // Every deck, in tree order (`get_all_decks` sorts by name).
            decks.iter().map(|d| d.id).collect()
        } else {
            self.deck_and_child_ids(selected)?
        };
        let active_json = serde_json::to_string(&active.iter().map(|d| d.0).collect::<Vec<_>>())
            .map_err(|err| AppError::internal(err.to_string()))?;
        Ok(Context {
            timing,
            fsrs: prefs.fsrs,
            active_json,
            active,
            options,
            deck_options,
        })
    }

    /// Cards in the active decks matching `filter`, ordered by `order`. `?1` is the active
    /// deck list; `args` bind `?2…`.
    fn query_gathered(
        &self,
        filter: &str,
        order: &str,
        ctx: &Context,
        args: &[Value],
    ) -> Result<Vec<GatheredCard>> {
        let sql = format!(
            "SELECT {COLUMNS} FROM cards WHERE did IN (SELECT value FROM json_each(?1)) \
             AND {filter} ORDER BY {order}"
        );
        let mut params = vec![Value::Text(ctx.active_json.clone())];
        params.extend_from_slice(args);
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let cards = stmt
            .query_map(rusqlite::params_from_iter(params.iter()), gathered_from_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(cards)
    }
}

#[cfg(test)]
#[path = "gather_tests.rs"]
mod tests;
