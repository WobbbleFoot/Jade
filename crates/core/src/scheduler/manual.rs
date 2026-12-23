//! Manual scheduling: bury, suspend, set due date, forget, reposition, flags
//! (ANALYSIS §10, §17). All undoable; `u32` outputs are cards affected.
//!
//! Owner: scheduler (P03.08). Contract: master.
//!
//! Port of Anki's `scheduler/bury_and_suspend.rs`, `scheduler/reviews.rs` (set due date),
//! `scheduler/new.rs` (forget, reposition) and `card/mod.rs` (flags).

use std::collections::{HashMap, HashSet};

use rand::rngs::StdRng;
use rand::seq::SliceRandom;
use rand::{Rng, SeedableRng};
use serde::{Deserialize, Serialize};

use crate::cards::{Card, CardQueue, CardType, Flag};
use crate::collection::Collection;
use crate::config::{BoolKey, ConfigKey};
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId, NoteId, Usn};
use crate::ops::{Op, OpOutput};
use crate::revlog::RevlogReviewKind;
use crate::scheduler::answering::{remove_from_filtered_deck_before_reschedule, saturating_i32};
use crate::scheduler::timing::is_unix_timestamp;
use crate::storage::CardDeckColumn;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BuryOrSuspendMode {
    /// Queue −2.
    BurySched,
    /// Queue −3.
    BuryUser,
    /// Queue −1.
    Suspend,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum UnburyDeckMode {
    All,
    SchedOnly,
    UserOnly,
}

/// "Forget" options.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ForgetOptions {
    /// Put cards back at their original new position when known.
    pub restore_position: bool,
    /// Reset reps and lapses.
    pub reset_counts: bool,
}

/// "Reposition new cards" options.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RepositionOptions {
    pub start: u32,
    pub step: u32,
    pub randomize: bool,
    pub shift_existing: bool,
}

impl Collection {
    /// Buries or suspends cards.
    pub fn bury_or_suspend_cards(
        &mut self,
        ids: &[CardId],
        mode: BuryOrSuspendMode,
    ) -> Result<OpOutput<u32>> {
        let op = match mode {
            BuryOrSuspendMode::Suspend => Op::Suspend,
            BuryOrSuspendMode::BurySched | BuryOrSuspendMode::BuryUser => Op::Bury,
        };
        self.transact(op, |col| col.bury_or_suspend_cards_inner(ids, mode))
    }

    /// Buries all cards of notes (queue −3).
    pub fn bury_notes(&mut self, ids: &[NoteId]) -> Result<OpOutput<u32>> {
        self.transact(Op::Bury, |col| {
            let mut cards = Vec::new();
            for &note in ids {
                cards.extend(col.storage.card_ids_of_note(note)?);
            }
            col.bury_or_suspend_cards_inner(&cards, BuryOrSuspendMode::BuryUser)
        })
    }

    /// Unsuspends cards, restoring the queue from the type.
    pub fn unsuspend_cards(&mut self, ids: &[CardId]) -> Result<OpOutput<u32>> {
        self.transact(Op::Unsuspend, |col| col.unsuspend_or_unbury_cards(ids))
    }

    /// Unburies cards of a deck and its children.
    pub fn unbury_deck(&mut self, deck_id: DeckId, mode: UnburyDeckMode) -> Result<OpOutput<u32>> {
        self.transact(Op::Unbury, |col| {
            // Like Anki's deck search, a card matches through its current or its home deck.
            let mut ids = Vec::new();
            for deck in col.deck_and_child_ids(deck_id)? {
                for column in [CardDeckColumn::Current, CardDeckColumn::Original] {
                    ids.extend(col.storage.card_ids_by_deck(deck, column)?);
                }
            }
            let buried: Vec<CardId> = col
                .cards_for_ids(&ids)?
                .into_iter()
                .filter(|card| match card.queue {
                    CardQueue::SchedBuried => mode != UnburyDeckMode::UserOnly,
                    CardQueue::UserBuried => mode != UnburyDeckMode::SchedOnly,
                    _ => false,
                })
                .map(|card| card.id)
                .collect();
            col.unsuspend_or_unbury_cards(&buried)
        })
    }

    /// Unburies everything if the day rolled over since `lastUnburied` (or it is > 7 days ahead).
    /// Returns true if anything ran. Called by the day-rollover task and before queue building.
    pub fn unbury_if_day_rolled_over(&mut self) -> Result<bool> {
        let today = self.timing_today()?.days_elapsed;
        let last_unburied: u32 = self
            .get_config(ConfigKey::LastUnburiedDay)?
            .unwrap_or_default();
        // A stored day far in the future (wrong clock, collection from another machine) must
        // not keep cards buried for days.
        if !(last_unburied < today || u64::from(today) + 7 < u64::from(last_unburied)) {
            return Ok(false);
        }
        self.transact_no_undo(|col| {
            col.unbury_on_day_rollover()?;
            col.set_config(ConfigKey::LastUnburiedDay, &today)
        })?;
        Ok(true)
    }

    /// Sets due dates: `"0"`, `"1-7"`, `"5!"` (`!` also sets the interval). Revlog Manual.
    pub fn set_due_date(&mut self, ids: &[CardId], days: &str) -> Result<OpOutput<u32>> {
        let spec = parse_due_date_str(days)?;
        self.transact(Op::SetDueDate, |col| col.set_due_date_inner(ids, spec))
    }

    /// Resets cards to new.
    pub fn forget_cards(
        &mut self,
        ids: &[CardId],
        options: ForgetOptions,
    ) -> Result<OpOutput<u32>> {
        self.transact(Op::Forget, |col| col.forget_cards_inner(ids, options))
    }

    /// Repositions new cards.
    pub fn reposition_new_cards(
        &mut self,
        ids: &[CardId],
        options: RepositionOptions,
    ) -> Result<OpOutput<u32>> {
        self.transact(Op::RepositionNew, |col| {
            col.reposition_new_cards_inner(ids, options)
        })
    }

    /// Sets the flag colour.
    pub fn set_card_flag(&mut self, ids: &[CardId], flag: Flag) -> Result<OpOutput<u32>> {
        self.transact(Op::SetFlag, |col| {
            let mut count = 0;
            for mut card in col.cards_for_ids(ids)? {
                let flags = (card.flags & !0b111) | flag as u8;
                if card.flags != flags {
                    card.flags = flags;
                    // Like Anki: marked for sync, but the mtime is kept (a flag is not an edit).
                    card.usn = Usn::PENDING;
                    col.storage.put_card(&card)?;
                    count += 1;
                }
            }
            Ok(count)
        })
    }
}

/// A parsed `set_due_date` string (Anki `DueDateSpecifier`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct DueDateSpecifier {
    pub min: u32,
    pub max: u32,
    pub force_reset: bool,
}

/// Parses `N`, `N-M`, each optionally followed by `!` (Anki `parse_due_date_str`, ANALYSIS
/// §17). A reversed range is swapped.
pub(crate) fn parse_due_date_str(text: &str) -> Result<DueDateSpecifier> {
    let invalid = || AppError::invalid_input(format!("invalid due date: {text:?}"));
    let (body, force_reset) = match text.strip_suffix('!') {
        Some(body) => (body, true),
        None => (text, false),
    };
    let number = |part: &str| -> Result<u32> {
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return Err(invalid());
        }
        part.parse().map_err(|_| invalid())
    };
    let (min, max) = match body.split_once('-') {
        Some((min, max)) => (number(min)?, number(max)?),
        None => {
            let days = number(body)?;
            (days, days)
        }
    };
    Ok(DueDateSpecifier {
        min: min.min(max),
        max: max.max(min),
        force_reset,
    })
}

/// A new-queue position as the card's due: Anki writes `as i32`, which wraps back
/// (4294967291 → −5; rslib/src/scheduler/new.rs:50).
pub(crate) fn position_as_due(position: u32) -> i32 {
    position as i32
}

impl Card {
    /// The queue implied by the card type (Anki `restore_queue_from_type`, ANALYSIS §10):
    /// (re)learning cards go to the intraday queue when `due` is a unix timestamp.
    pub(crate) fn restore_queue_from_type(&mut self) {
        self.queue = match self.ctype {
            CardType::New => CardQueue::New,
            CardType::Review => CardQueue::Review,
            CardType::Learn | CardType::Relearn if is_unix_timestamp(self.due) => CardQueue::Learn,
            CardType::Learn | CardType::Relearn => CardQueue::DayLearn,
        };
    }

    /// Restores the queue of a buried or suspended card. False if it was neither.
    fn restore_queue_after_bury_or_suspend(&mut self) -> bool {
        let hidden = matches!(
            self.queue,
            CardQueue::Suspended | CardQueue::SchedBuried | CardQueue::UserBuried
        );
        if hidden {
            self.restore_queue_from_type();
        }
        hidden
    }

    /// The due outside a filtered deck (Anki `original_or_current_due`, rslib/src/scheduler/
    /// new.rs:24-30, with `is_filtered` = `original_deck_id > 0`, filtered/card.rs:84-86).
    fn original_or_current_due(&self) -> i32 {
        if self.original_deck_id.0 > 0 {
            self.original_due
        } else {
            self.due
        }
    }

    /// The new-queue position to remember (Anki `last_position`, rslib/src/scheduler/
    /// new.rs:31-37): a new card's due `as u32`, which wraps (due −5 → 4294967291).
    pub(crate) fn last_position(&self) -> Option<u32> {
        if self.ctype == CardType::New {
            Some(self.original_or_current_due() as u32)
        } else {
            self.data.original_position
        }
    }

    /// Anki `Card::set_due_date` + `schedule_as_review` (scheduler/reviews.rs:24-86): the card
    /// becomes a review card due `days_from_today`. SM-2: review/relearning cards keep their
    /// interval unless `force_reset`, others get the delay, at least 1. With FSRS on, whatever
    /// the card stores: a card never graduated keeps interval 0, so its first answer still
    /// starts from the initial stability; others get the real elapsed days plus the new delay.
    fn set_due_date(
        &mut self,
        today: u32,
        next_day_start: i64,
        days_from_today: u32,
        initial_ease: f32,
        force_reset: bool,
        fsrs_enabled: bool,
    ) {
        let new_due = saturating_i32(i64::from(today) + i64::from(days_from_today));
        let interval = if fsrs_enabled {
            if self.queue == CardQueue::New || self.interval == 0 {
                0
            } else if let Some(last_review) = self.data.last_review_time {
                let elapsed_days = (next_day_start.saturating_sub(last_review.0)).max(0) / 86_400;
                u32::try_from(elapsed_days)
                    .unwrap_or(u32::MAX)
                    .saturating_add(days_from_today)
            } else {
                let due = self.original_or_current_due();
                let due = if is_unix_timestamp(due) {
                    i64::from(today) + (i64::from(due) - next_day_start) / 86_400
                } else {
                    i64::from(due)
                };
                let shifted = i64::from(self.interval) + i64::from(new_due) - due;
                u32::try_from(shifted.max(0)).unwrap_or(u32::MAX)
            }
        } else if force_reset || !matches!(self.ctype, CardType::Review | CardType::Relearn) {
            days_from_today.max(1)
        } else {
            self.interval.max(1)
        };
        self.data.original_position = self.last_position();
        remove_from_filtered_deck_before_reschedule(self);
        self.interval = interval;
        self.due = new_due;
        self.ctype = CardType::Review;
        self.queue = CardQueue::Review;
        if self.ease_factor == 0 {
            // Like Anki: an existing ease is left alone.
            self.ease_factor = (initial_ease * 1000.0).round() as u16;
        }
    }

    /// Anki `schedule_as_new`.
    fn schedule_as_new(&mut self, position: u32, reset_counts: bool) {
        remove_from_filtered_deck_before_reschedule(self);
        self.due = position_as_due(position);
        self.ctype = CardType::New;
        self.queue = CardQueue::New;
        self.interval = 0;
        self.ease_factor = 0;
        self.data.original_position = None;
        if reset_counts {
            self.reps = 0;
            self.lapses = 0;
        }
        self.data.fsrs_stability = None;
        self.data.fsrs_difficulty = None;
    }

    /// Anki `set_new_position` (rslib/src/scheduler/new.rs:66-79): a new-type card moves (a
    /// filtered one keeps the position in its original due), else a card still in the new queue
    /// moves; false for any other card. The position is written `as i32`.
    fn set_new_position(&mut self, position: u32) -> bool {
        if self.ctype == CardType::New {
            if self.original_deck_id.0 > 0 {
                self.original_due = position_as_due(position);
            } else {
                self.due = position_as_due(position);
            }
            true
        } else if self.queue == CardQueue::New {
            self.due = position_as_due(position);
            true
        } else {
            false
        }
    }
}

impl Collection {
    /// Existing cards for `ids` in first-occurrence order; duplicates and missing ids are
    /// skipped (Anki `all_cards_for_ids`).
    fn cards_for_ids(&self, ids: &[CardId]) -> Result<Vec<Card>> {
        let mut seen = HashSet::new();
        let mut cards = Vec::new();
        for &id in ids {
            if seen.insert(id)
                && let Some(card) = self.storage.get_card(id)?
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    /// Anki `bury_or_suspend_cards_inner`: suspended cards are never buried (that would
    /// unsuspend them); buried cards can be suspended.
    fn bury_or_suspend_cards_inner(
        &mut self,
        ids: &[CardId],
        mode: BuryOrSuspendMode,
    ) -> Result<u32> {
        let queue = match mode {
            BuryOrSuspendMode::Suspend => CardQueue::Suspended,
            BuryOrSuspendMode::BurySched => CardQueue::SchedBuried,
            BuryOrSuspendMode::BuryUser => CardQueue::UserBuried,
        };
        let mut count = 0;
        for mut card in self.cards_for_ids(ids)? {
            if card.queue != queue && card.queue != CardQueue::Suspended {
                card.queue = queue;
                self.update_card(&card)?;
                count += 1;
            }
        }
        Ok(count)
    }

    /// Anki `unsuspend_or_unbury_searched_cards`.
    fn unsuspend_or_unbury_cards(&mut self, ids: &[CardId]) -> Result<u32> {
        let mut count = 0;
        for mut card in self.cards_for_ids(ids)? {
            if card.restore_queue_after_bury_or_suspend() {
                self.update_card(&card)?;
                count += 1;
            }
        }
        Ok(count)
    }

    /// Anki `unbury_on_day_rollover`: restores every buried card without marking it modified
    /// (no mtime / usn change; every device unburies at its own rollover).
    fn unbury_on_day_rollover(&mut self) -> Result<()> {
        let ids = self.card_ids_where("queue IN (-2, -3)", None)?;
        for mut card in self.cards_for_ids(&ids)? {
            if card.restore_queue_after_bury_or_suspend() {
                self.storage.put_card(&card)?;
            }
        }
        Ok(())
    }

    /// Ids of cards matching a fixed SQL condition (optional integer parameter `?1`).
    fn card_ids_where(&self, condition: &str, param: Option<i64>) -> Result<Vec<CardId>> {
        let sql = format!("SELECT id FROM cards WHERE {condition} ORDER BY id");
        let mut stmt = self.storage.db().prepare(&sql)?;
        let ids = stmt
            .query_map(rusqlite::params_from_iter(param), |row| {
                row.get(0).map(CardId)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ids)
    }

    /// Anki `Collection::set_due_date`.
    fn set_due_date_inner(&mut self, ids: &[CardId], spec: DueDateSpecifier) -> Result<u32> {
        let timing = self.timing_today()?;
        let fsrs_enabled = self.get_bool(BoolKey::Fsrs)?;
        // Anki draws from the thread RNG; seeding from the injected clock keeps tests exact.
        let mut rng = StdRng::seed_from_u64(self.now_millis().0.unsigned_abs());
        let mut initial_eases: HashMap<DeckId, f32> = HashMap::new();
        let mut count = 0;
        for mut card in self.cards_for_ids(ids)? {
            let home = card.home_deck_id();
            let initial_ease = match initial_eases.get(&home) {
                Some(&ease) => ease,
                None => {
                    let ease = self
                        .card_scheduling_inputs(&card)?
                        .config
                        .inner
                        .initial_ease;
                    initial_eases.insert(home, ease);
                    ease
                }
            };
            let original_interval = card.interval;
            let days = rng.random_range(spec.min..=spec.max);
            card.set_due_date(
                timing.days_elapsed,
                timing.next_day_at.0,
                days,
                initial_ease,
                spec.force_reset,
                fsrs_enabled,
            );
            self.log_manually_scheduled_review(&card, original_interval)?;
            self.update_card(&card)?;
            count += 1;
        }
        Ok(count)
    }

    /// Anki `reschedule_cards_as_new_inner` with logging on (the browser's "Reset").
    fn forget_cards_inner(&mut self, ids: &[CardId], options: ForgetOptions) -> Result<u32> {
        let start: u32 = self
            .get_config(ConfigKey::NextNewCardPosition)?
            .unwrap_or(1);
        let mut next_position = start;
        let mut count = 0;
        for mut card in self.cards_for_ids(ids)? {
            let original_interval = card.interval;
            let restored = if options.restore_position {
                card.last_position()
            } else {
                None
            };
            let position = restored.unwrap_or_else(|| {
                let position = next_position;
                next_position = next_position.wrapping_add(1);
                position
            });
            card.schedule_as_new(position, options.reset_counts);
            self.log_manually_scheduled_review(&card, original_interval)?;
            self.update_card(&card)?;
            count += 1;
        }
        if next_position != start {
            self.set_config(ConfigKey::NextNewCardPosition, &next_position)?;
        }
        Ok(count)
    }

    /// Anki `sort_cards_inner`: siblings share one position; notes in the supplied order (or shuffled).
    fn reposition_new_cards_inner(
        &mut self,
        ids: &[CardId],
        options: RepositionOptions,
    ) -> Result<u32> {
        let RepositionOptions {
            start,
            step,
            randomize,
            shift_existing,
        } = options;
        if shift_existing {
            let by = step.saturating_mul(u32::try_from(ids.len()).unwrap_or(u32::MAX));
            let existing = self.card_ids_where(
                "type = 0 AND queue = 0 AND due >= ?1",
                Some(i64::from(start)),
            )?;
            for mut card in self.cards_for_ids(&existing)? {
                let position = u32::try_from(card.due).unwrap_or(0).saturating_add(by);
                if card.set_new_position(position) {
                    self.update_card(&card)?;
                }
            }
        }
        let cards = self.cards_for_ids(ids)?;
        let mut seen = HashSet::new();
        let notes: Vec<NoteId> = if randomize {
            let mut notes: Vec<NoteId> = cards
                .iter()
                .map(|card| card.note_id)
                .filter(|note| seen.insert(*note))
                .collect();
            notes.sort_unstable();
            notes.shuffle(&mut StdRng::seed_from_u64(
                self.now_millis().0.unsigned_abs(),
            ));
            notes
        } else {
            // Anki `nids_in_preserved_order` (new.rs:136-150): notes in the supplied order.
            cards
                .iter()
                .map(|card| card.note_id)
                .filter(|note| seen.insert(*note))
                .collect()
        };
        let positions: HashMap<NoteId, u32> = notes
            .into_iter()
            .zip(0u32..)
            .map(|(note, i)| (note, i.saturating_mul(step).saturating_add(start)))
            .collect();
        let mut count = 0;
        for mut card in cards {
            let position = positions.get(&card.note_id).copied().unwrap_or_default();
            if card.set_new_position(position) {
                self.update_card(&card)?;
                count += 1;
            }
        }
        Ok(count)
    }

    /// Anki `log_manually_scheduled_review` (rslib/src/revlog/mod.rs:135-143): kind Manual.
    fn log_manually_scheduled_review(&mut self, card: &Card, original_interval: u32) -> Result<()> {
        self.log_scheduled_review(card, original_interval, RevlogReviewKind::Manual)
    }
}

// Keep tests last: the public-API snapshot stops reading a file at its first test attribute.
#[cfg(test)]
mod tests;
