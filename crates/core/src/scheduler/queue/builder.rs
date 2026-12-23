//! Sorting and mixing the gathered cards into the session queues (ANALYSIS §9.3–9.4 RULE;
//! ported from Anki's `scheduler/queue/builder/{sorting,intersperser,sized_chain}.rs`).
//!
//! `main = merge_new(merge_day_learning(reviews, interday_learning, interday_mix), new,
//! new_mix)`; intraday learning stays separate, sorted by `(reps == 0, due)`.

use std::hash::Hasher;

use super::gather::{GatheredCard, GatheredCards, knuth_salt};
use super::{CardQueues, QueueCounts, QueueEntryKind};
use crate::collection::Collection;
use crate::deckconfig::{DeckConfigInner, NewCardSortOrder, ReviewMix};
use crate::decks::DeckKind;
use crate::error::Result;
use crate::ids::{CardId, DeckConfigId, DeckId, NoteId};
use crate::time::TimestampSecs;

/// Spreads the shorter of two lists evenly through the longer (Anki `Intersperser`):
/// with lengths a, b and `ratio = (a + 1) / (b + 1)`, the next item comes from `two` when
/// `(idx_two + 1) · ratio < idx_one + 1`, else from `one`.
pub(crate) struct Intersperser<I: Iterator> {
    one: I,
    two: I,
    one_idx: usize,
    two_idx: usize,
    one_len: usize,
    two_len: usize,
    ratio: f32,
}

impl<I: ExactSizeIterator> Intersperser<I> {
    pub(crate) fn new(one: I, two: I) -> Self {
        let (one_len, two_len) = (one.len(), two.len());
        Self {
            one,
            two,
            one_idx: 0,
            two_idx: 0,
            one_len,
            two_len,
            ratio: (one_len + 1) as f32 / (two_len + 1) as f32,
        }
    }
}

impl<I: Iterator> Intersperser<I> {
    fn next_one(&mut self) -> Option<I::Item> {
        self.one_idx += 1;
        self.one.next()
    }

    fn next_two(&mut self) -> Option<I::Item> {
        self.two_idx += 1;
        self.two.next()
    }
}

impl<I: Iterator> Iterator for Intersperser<I> {
    type Item = I::Item;

    fn next(&mut self) -> Option<Self::Item> {
        let one_left = self.one_idx < self.one_len;
        let two_left = self.two_idx < self.two_len;
        match (one_left, two_left) {
            (true, true) => {
                let relative_two = (self.two_idx + 1) as f32 * self.ratio;
                if relative_two < (self.one_idx + 1) as f32 {
                    self.next_two()
                } else {
                    self.next_one()
                }
            }
            (true, false) => self.next_one(),
            (false, true) => self.next_two(),
            (false, false) => None,
        }
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        let left = (self.one_len - self.one_idx) + (self.two_len - self.two_idx);
        (left, Some(left))
    }
}

impl<I: Iterator> ExactSizeIterator for Intersperser<I> {}

/// Two lists one after the other, with a known length (Anki `SizedChain`).
pub(crate) struct SizedChain<I: Iterator> {
    one: I,
    two: I,
    len: usize,
}

impl<I: ExactSizeIterator> SizedChain<I> {
    pub(crate) fn new(one: I, two: I) -> Self {
        let len = one.len() + two.len();
        Self { one, two, len }
    }
}

impl<I: Iterator> Iterator for SizedChain<I> {
    type Item = I::Item;

    fn next(&mut self) -> Option<Self::Item> {
        let item = self.one.next().or_else(|| self.two.next());
        if item.is_some() {
            self.len -= 1;
        }
        item
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        (self.len, Some(self.len))
    }
}

impl<I: Iterator> ExactSizeIterator for SizedChain<I> {}

/// Merges `other` into `base` per `mix` (`MixWithReviews` intersperses `other` into `base`).
fn merge<T>(base: Vec<T>, other: Vec<T>, mix: ReviewMix) -> Vec<T> {
    match mix {
        ReviewMix::MixWithReviews => {
            Intersperser::new(base.into_iter(), other.into_iter()).collect()
        }
        ReviewMix::AfterReviews => SizedChain::new(base.into_iter(), other.into_iter()).collect(),
        ReviewMix::BeforeReviews => SizedChain::new(other.into_iter(), base.into_iter()).collect(),
    }
}

/// FNV-1a 64 of `(id, salt)`, as Anki's new-card hash (unsigned).
fn hash_with_salt(id: i64, salt: u32) -> u64 {
    let mut hasher = FnvHasher::default();
    hasher.write_i64(id);
    hasher.write_i64(i64::from(salt));
    hasher.finish()
}

/// FNV-1a 64 over the bytes written (matches the `fnvhash` SQL function).
struct FnvHasher(u64);

impl Default for FnvHasher {
    fn default() -> Self {
        Self(0xcbf2_9ce4_8422_2325)
    }
}

impl Hasher for FnvHasher {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            self.0 ^= u64::from(byte);
            self.0 = self.0.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }

    fn write_i64(&mut self, value: i64) {
        self.write(&value.to_le_bytes());
    }
}

/// Sorts gathered new cards per the preset's `new_card_sort_order` (Anki `sort_new`). The
/// sorts are stable, so ties keep the gather order.
pub(crate) fn sort_new(cards: &mut [GatheredCard], order: NewCardSortOrder, days_elapsed: u32) {
    let salt = knuth_salt(days_elapsed);
    match order {
        NewCardSortOrder::Template => cards.sort_by_key(|c| c.template_idx),
        NewCardSortOrder::NoSort => {}
        NewCardSortOrder::TemplateThenRandom => {
            cards.sort_by_key(|c| (c.template_idx, hash_with_salt(c.id.0, salt)));
        }
        NewCardSortOrder::RandomNoteThenTemplate => {
            cards.sort_by_key(|c| (hash_with_salt(c.note_id.0, salt), c.template_idx));
        }
        NewCardSortOrder::RandomCard => cards.sort_by_key(|c| hash_with_salt(c.id.0, salt)),
    }
}

/// Intraday learning order: cards attempted before first, then by due (ANALYSIS §9.3).
pub(crate) fn sort_intraday_learning(cards: &mut [GatheredCard]) {
    cards.sort_by_key(|c| (c.reps == 0, c.due, c.id.0));
}

/// An entry of the main queue.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct MainQueueEntry {
    pub id: CardId,
    pub note_id: NoteId,
    pub kind: QueueEntryKind,
    /// `reps` when queued: a different value means the card was answered since.
    pub reps: u32,
    /// The card's mtime when queued; the fetch fails if storage differs (Anki `QueueEntry::mtime`).
    pub mtime: TimestampSecs,
}

/// An intraday learning card (due is a timestamp).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct LearningQueueEntry {
    pub id: CardId,
    pub note_id: NoteId,
    pub due: TimestampSecs,
    /// `reps` when queued (see `MainQueueEntry::reps`).
    pub reps: u32,
    /// The card's mtime when queued (see `MainQueueEntry::mtime`).
    pub mtime: TimestampSecs,
}

fn main_entry(card: GatheredCard, kind: QueueEntryKind) -> MainQueueEntry {
    MainQueueEntry {
        id: card.id,
        note_id: card.note_id,
        kind,
        reps: card.reps,
        mtime: TimestampSecs(card.mtime),
    }
}

impl Collection {
    /// Gathers, sorts and mixes the queues for `deck` (ANALYSIS §9.1–9.4).
    pub(crate) fn build_queues(&self, deck: DeckId) -> Result<CardQueues> {
        let timing = self.timing_today()?;
        let learn_ahead_secs = i64::from(self.learn_ahead_secs()?);
        let options = match self.get_deck(deck)?.map(|d| d.kind) {
            None if deck == super::limits::COLLECTION_ROOT => self
                .get_deck_config(DeckConfigId::DEFAULT)?
                .map(|c| c.inner)
                .unwrap_or_default(),
            Some(DeckKind::Normal(normal)) => self
                .get_deck_config(normal.config_id)?
                .or(self.get_deck_config(DeckConfigId::DEFAULT)?)
                .map(|c| c.inner)
                .unwrap_or_default(),
            // A filtered deck has no preset and keeps the order it was built in: "filtered decks
            // do not space siblings" (Anki `scheduler/queue/builder/mod.rs:241-247`).
            _ => DeckConfigInner {
                new_card_sort_order: NewCardSortOrder::NoSort,
                ..DeckConfigInner::default()
            },
        };
        let GatheredCards {
            mut intraday_learning,
            day_learning,
            review,
            mut new,
            ..
        } = self.gather_cards(deck)?;

        sort_new(&mut new, options.new_card_sort_order, timing.days_elapsed);
        sort_intraday_learning(&mut intraday_learning);

        let cutoff = timing.now.0 + learn_ahead_secs;
        let counts = QueueCounts {
            new: u32::try_from(new.len()).unwrap_or(u32::MAX),
            learning: u32::try_from(
                intraday_learning
                    .iter()
                    .filter(|c| i64::from(c.due) <= cutoff)
                    .count()
                    + day_learning.len(),
            )
            .unwrap_or(u32::MAX),
            review: u32::try_from(review.len()).unwrap_or(u32::MAX),
        };

        let reviews: Vec<MainQueueEntry> = review
            .into_iter()
            .map(|c| main_entry(c, QueueEntryKind::Review))
            .collect();
        let day_learning: Vec<MainQueueEntry> = day_learning
            .into_iter()
            .map(|c| main_entry(c, QueueEntryKind::Learning))
            .collect();
        let new: Vec<MainQueueEntry> = new
            .into_iter()
            .map(|c| main_entry(c, QueueEntryKind::New))
            .collect();
        let main = merge(
            merge(reviews, day_learning, options.interday_learning_mix),
            new,
            options.new_mix,
        );

        Ok(CardQueues {
            main: main.into(),
            intraday_learning: intraday_learning
                .into_iter()
                .map(|c| LearningQueueEntry {
                    id: c.id,
                    note_id: c.note_id,
                    reps: c.reps,
                    due: TimestampSecs(i64::from(c.due)),
                    mtime: TimestampSecs(c.mtime),
                })
                .collect(),
            counts,
            learn_ahead_secs,
            current_day: timing.days_elapsed,
            build_time: timing.now,
            learning_cutoff: timing.now,
            selected_deck: deck,
            ..CardQueues::default()
        })
    }
}

#[cfg(test)]
#[path = "builder_tests.rs"]
mod tests;
