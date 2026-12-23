//! Revlog → FSRS history and memory states (ANALYSIS §8.3 RULE). Port of Anki's
//! `reviews_for_fsrs` / `single_card_revlog_to_item` / `Card::set_memory_state`.

use fsrs::{FSRSItem, FSRSReview};

use super::model::Fsrs;
use crate::cards::{Card, CardType, FsrsMemoryState};
use crate::collection::Collection;
use crate::deckconfig::DeckConfigInner;
use crate::error::{AppError, Result};
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::scheduler::answering::round_to_places;
use crate::time::TimestampSecs;

/// A card's usable history as FSRS items, and whether it reaches back to the card's first learning
/// step. Outside training there is one item, the whole history; training has one per later-day
/// review, each holding the reviews up to and including it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ReviewsForFsrs {
    pub items: Vec<FSRSItem>,
    /// Revlog id (ms) of each item's last review, parallel to `items` (Anki sorts the training
    /// set by it: the optimizer weights items by recency).
    pub item_times: Vec<i64>,
    pub revlogs_complete: bool,
    /// Index in the entries of the first review of the history (after any reset / cutoff).
    pub start: usize,
}

/// The input to `FSRS::memory_state`: the reviews, plus an SM-2-derived starting state when
/// the history is incomplete (its first review is folded into that state).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct FsrsItemForMemoryState {
    pub item: FSRSItem,
    pub starting_state: Option<FsrsMemoryState>,
}

/// The most reviews one training item holds. Without a bound, one card's items take memory with the
/// square of its history. The trainer leaves out items of more than 256 reviews (its
/// `max_seq_len`) after reading their first reviews and the last one, so it sees no difference when
/// the middle of a longer one is cut. Evaluate does, on cards with more reviews than this.
const MAX_TRAINING_REVIEWS: usize = 512;

/// The training item of the last review in `history`.
fn training_item(history: &[FSRSReview]) -> FSRSItem {
    let reviews = match history {
        [_, .., last] if history.len() > MAX_TRAINING_REVIEWS => {
            let mut reviews = history[..MAX_TRAINING_REVIEWS - 1].to_vec();
            reviews.push(*last);
            reviews
        }
        _ => history.to_vec(),
    };
    FSRSItem { reviews }
}

/// Whole study days from the entry to `next_day_at` (Anki `RevlogEntry::days_elapsed`).
pub(super) fn days_elapsed(entry: &RevlogEntry, next_day_at: TimestampSecs) -> u32 {
    let secs = next_day_at.0.saturating_sub(entry.id.0 / 1000).max(0) / 86_400;
    u32::try_from(secs).unwrap_or(u32::MAX)
}

/// A Forget / reset entry: Manual with no ease.
fn is_reset(entry: &RevlogEntry) -> bool {
    entry.review_kind == RevlogReviewKind::Manual && entry.ease_factor == 0
}

/// A filtered-deck review that did not reschedule (cram).
fn is_cram(entry: &RevlogEntry) -> bool {
    entry.review_kind == RevlogReviewKind::Filtered && entry.ease_factor == 0
}

/// Anki `reviews_for_fsrs`. `entries` must be sorted by id. While `training`, cards whose
/// history is incomplete or starts before the cutoff are dropped, the first review produces no
/// item and only items whose last review is on a later day are kept.
pub(crate) fn reviews_for_fsrs(
    entries: &[RevlogEntry],
    next_day_at: TimestampSecs,
    training: bool,
    ignore_before_ms: i64,
) -> Option<ReviewsForFsrs> {
    let mut first_of_last_learn = None;
    let mut first_user_grade = None;
    let mut revlogs_complete = false;
    // Walk back from the latest entry to the start of the latest learning run.
    for (index, entry) in entries.iter().enumerate().rev() {
        if is_cram(entry) {
            continue;
        }
        let within_cutoff = entry.id.0 > ignore_before_ms;
        let user_graded = (1..=4).contains(&entry.button_chosen);
        let interday = entry.interval >= 1 || entry.interval <= -86_400;
        if user_graded && within_cutoff && interday {
            first_user_grade = Some(index);
        }
        if user_graded && entry.review_kind == RevlogReviewKind::Learning {
            first_of_last_learn = Some(index);
            revlogs_complete = true;
        } else if first_of_last_learn.is_some() {
            // Entries before the latest learning run belong to an earlier life of the card.
            break;
        } else if is_reset(entry) {
            if first_user_grade.is_some() {
                // Graded since the reset, but without a learning step: incomplete history.
                revlogs_complete = false;
                break;
            }
            // Not graded since the reset: nothing usable.
            return None;
        }
    }
    // A lone learning answer with nothing after it still gives the state (Anki params.rs:457-465).
    if let Some(index) = first_of_last_learn
        && entries[index].id.0 < ignore_before_ms
        && (training || index + 1 < entries.len())
    {
        if training {
            return None;
        }
        revlogs_complete = false;
    }
    if training && !revlogs_complete {
        return None;
    }
    let start = if revlogs_complete {
        first_of_last_learn
    } else {
        first_user_grade
    }?;
    let kept: Vec<&RevlogEntry> = entries[start..]
        .iter()
        .filter(|e| {
            (1..=4).contains(&e.button_chosen)
                && !matches!(
                    e.review_kind,
                    RevlogReviewKind::Manual | RevlogReviewKind::Rescheduled
                )
                && !is_cram(e)
        })
        .collect();
    let reviews: Vec<FSRSReview> = kept
        .iter()
        .enumerate()
        .map(|(i, e)| FSRSReview {
            rating: u32::from(e.button_chosen),
            delta_t: if i == 0 {
                0
            } else {
                days_elapsed(kept[i - 1], next_day_at).saturating_sub(days_elapsed(e, next_day_at))
            },
        })
        .collect();
    let (items, item_times): (Vec<FSRSItem>, Vec<i64>) = if training {
        (1..reviews.len())
            .filter(|&end| reviews[end].delta_t > 0)
            .map(|end| (training_item(&reviews[..=end]), kept[end].id.0))
            .unzip()
    } else {
        // Only the whole history is read (Anki params.rs:528-543).
        kept.last()
            .map(|last| (FSRSItem { reviews }, last.id.0))
            .into_iter()
            .unzip()
    };
    if items.is_empty() {
        None
    } else {
        Some(ReviewsForFsrs {
            items,
            item_times,
            revlogs_complete,
            start,
        })
    }
}

/// Anki `single_card_revlog_to_item`: the card's full history as one item, with an SM-2
/// starting state from its first relevant review when the history is incomplete.
pub(crate) fn single_card_revlog_to_item(
    fsrs: &Fsrs,
    entries: &[RevlogEntry],
    next_day_at: TimestampSecs,
    sm2_retention: f32,
    ignore_before_ms: i64,
) -> Result<Option<FsrsItemForMemoryState>> {
    let Some(ReviewsForFsrs {
        mut items,
        revlogs_complete,
        start,
        ..
    }) = reviews_for_fsrs(entries, next_day_at, false, ignore_before_ms)
    else {
        return Ok(None);
    };
    let Some(mut item) = items.pop() else {
        return Ok(None);
    };
    if revlogs_complete {
        return Ok(Some(FsrsItemForMemoryState {
            item,
            starting_state: None,
        }));
    }
    // The SM-2 start is the first review of the usable history (after a reset or cutoff),
    // not of the whole revlog (parity: Anki 26.09.4).
    let first_review = entries[start..]
        .iter()
        .find(|e| {
            !matches!(
                e.review_kind,
                RevlogReviewKind::Manual | RevlogReviewKind::Rescheduled
            ) && e.id.0 > ignore_before_ms
        })
        .map(|e| {
            let ease = if e.ease_factor == 0 {
                2500
            } else {
                e.ease_factor
            };
            (ease as f32 / 1000.0, e.interval.max(1) as f32)
        });
    let Some((ease, interval)) = first_review else {
        return Ok(None);
    };
    let mut starting_state = fsrs.memory_state_from_sm2(ease, interval, sm2_retention)?;
    // An answer given under FSRS stores its difficulty there, scaled to 0.1–1.1, not an ease (Anki
    // memory_state.rs:552-555).
    if ease <= 1.1 {
        starting_state.difficulty = (ease - 0.1) * 9.0 + 1.0;
    }
    item.reviews.remove(0);
    Ok(Some(FsrsItemForMemoryState {
        item,
        starting_state: Some(starting_state),
    }))
}

/// An "ignore reviews before" date ("YYYY-MM-DD", local midnight) in ms; 0 when unset/invalid.
pub(crate) fn ignore_revlogs_before_ms(col: &Collection, date: &str) -> i64 {
    let Ok(date) = date.parse::<jiff::civil::Date>() else {
        return 0;
    };
    let Ok(utc_midnight) = date.to_zoned_datetime(jiff::tz::TimeZone::UTC) else {
        return 0;
    };
    let secs = utc_midnight.timestamp().as_second();
    let offset_west = col.clock().local_offset_mins_at(TimestampSecs(secs));
    (secs + i64::from(offset_west) * 60) * 1000
}

impl Collection {
    /// Anki's `compute_memory_state` / `update_memory_state` per card: the history replayed
    /// (from an SM-2 start when it is incomplete). A card with no usable history gets NO state
    /// (parity-checked against Anki 26.09.4: a review card without revlog stays stateless when
    /// FSRS is enabled; scheduling derives its state on the fly, see
    /// [`Self::memory_state_with_sm2_fallback`]).
    pub(crate) fn compute_memory_state(
        &self,
        card: &Card,
        config: &DeckConfigInner,
        fsrs: &Fsrs,
    ) -> Result<Option<FsrsMemoryState>> {
        self.memory_state_from_history(&self.get_revlog_for_card(card.id)?, config, fsrs)
    }

    fn memory_state_from_history(
        &self,
        entries: &[RevlogEntry],
        config: &DeckConfigInner,
        fsrs: &Fsrs,
    ) -> Result<Option<FsrsMemoryState>> {
        let item = single_card_revlog_to_item(
            fsrs,
            entries,
            self.timing_today()?.next_day_at,
            config.historical_retention,
            ignore_revlogs_before_ms(self, &config.ignore_revlogs_before_date),
        )?;
        item.map(|item| fsrs.memory_state(item.item, item.starting_state))
            .transpose()
    }

    /// Puts on `card` what FSRS stores for it under this preset and retention (Anki
    /// `update_memory_state`, memory_state.rs:82-300): the state its history gives, `dr`, `decay`
    /// and a missing `lrt`. A new card keeps nothing, even with a history. A card whose rows give
    /// no state (Manual only) still gets `dr` and `decay`; one with no rows is left as it is. The
    /// caller writes the card.
    pub(crate) fn refresh_fsrs_data(
        &self,
        card: &mut Card,
        config: &DeckConfigInner,
        fsrs: &Fsrs,
        desired_retention: f32,
    ) -> Result<()> {
        if card.ctype == CardType::New {
            card.data.clear_fsrs();
            return Ok(());
        }
        let entries = self.get_revlog_for_card(card.id)?;
        if entries.is_empty() {
            return Ok(());
        }
        let state = self.memory_state_from_history(&entries, config, fsrs)?;
        // Rounded as written (rslib/src/storage/card/data.rs:93-112), so an unchanged card isn't
        // rewritten.
        card.data.fsrs_stability = state.map(|m| round_to_places(m.stability, 4));
        card.data.fsrs_difficulty = state.map(|m| round_to_places(m.difficulty, 3));
        card.data.fsrs_desired_retention = Some(round_to_places(desired_retention, 2));
        card.data.fsrs_decay = Some(round_to_places(fsrs.decay(), 3));
        if state.is_some() && card.data.last_review_time.is_none() {
            card.data.last_review_time = self.storage.time_of_last_review(card.id)?;
        }
        Ok(())
    }

    /// The state used for scheduling a card that has none stored: its history, else its ease and
    /// interval (ANALYSIS §8.3). `None`, so a first review, for one that never had an interval (Anki
    /// `Card::set_memory_state`, memory_state.rs:409-430) and for a new card, even with a history:
    /// old versions wrote no row for a reset (Anki answering/mod.rs:490).
    pub(crate) fn memory_state_with_sm2_fallback(
        &self,
        card: &Card,
        config: &DeckConfigInner,
        fsrs: &Fsrs,
    ) -> Result<Option<FsrsMemoryState>> {
        if card.ctype == CardType::New {
            return Ok(None);
        }
        if let Some(state) = self.compute_memory_state(card, config, fsrs)? {
            return Ok(Some(state));
        }
        if card.interval == 0 {
            return Ok(None);
        }
        let ease = if card.ease_factor == 0 {
            2.5
        } else {
            f32::from(card.ease_factor) / 1000.0
        };
        // `interval` is u32 days; f32 is exact far beyond the 36 500-day maximum.
        fsrs.memory_state_from_sm2(ease, card.interval as f32, config.historical_retention)
            .map(Some)
    }
}

impl Fsrs {
    /// The crate's `memory_state` (replays `item` from `starting_state`, else from new).
    pub(crate) fn memory_state(
        &self,
        item: FSRSItem,
        starting_state: Option<FsrsMemoryState>,
    ) -> Result<FsrsMemoryState> {
        let start = starting_state.map(|m| fsrs::MemoryState {
            stability: m.stability,
            difficulty: m.difficulty,
        });
        let state = if item.reviews.is_empty() {
            start.ok_or_else(|| AppError::invalid_input("FSRS memory state needs a review"))?
        } else {
            self.inner()
                .memory_state(item, start)
                .map_err(|e| AppError::invalid_input(format!("FSRS memory state failed: {e:?}")))?
        };
        Ok(FsrsMemoryState {
            stability: state.stability,
            difficulty: state.difficulty,
        })
    }

    /// The crate's `memory_state_from_sm2` (ANALYSIS §8.3 SM-2 → FSRS migration). `sm2_retention` is
    /// the preset's historical retention; outside 0.7-0.97 it counts as 0.9, as when Anki reads a
    /// preset (deckconfig/mod.rs:309-321). The crate has no answer for 1.0 and above.
    pub(crate) fn memory_state_from_sm2(
        &self,
        ease: f32,
        interval: f32,
        sm2_retention: f32,
    ) -> Result<FsrsMemoryState> {
        // NaN is in no range.
        let sm2_retention = if (0.7..=0.97).contains(&sm2_retention) {
            sm2_retention
        } else {
            0.9
        };
        let state = self
            .inner()
            .memory_state_from_sm2(ease, interval, sm2_retention)
            .map_err(|e| AppError::invalid_input(format!("FSRS SM-2 conversion failed: {e:?}")))?;
        Ok(FsrsMemoryState {
            stability: state.stability,
            difficulty: state.difficulty,
        })
    }
}

#[cfg(test)]
mod tests;
