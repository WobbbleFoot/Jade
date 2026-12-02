//! The study session (ANALYSIS §9.5–9.6; Anki `scheduler/queue/{mod,learning,main}.rs`).
//!
//! The built `CardQueues` are cached on the collection and kept up to date incrementally:
//! - **Presentation order:** intraday learning due by the learning cutoff → main queue →
//!   intraday learning due within the learn-ahead window past it. The learning cutoff is Anki's
//!   `current_learning_cutoff`: set at build, moved to the answer time by each answer and to the
//!   clock when all counts are zero; time passing alone does not move it (LEARN-QUEUE-PARITY).
//! - **After an answer:** Answer Card doesn't invalidate the queues. On the next call the
//!   answered entry is detected, popped, and — if the card is now in intraday learning —
//!   requeued by `(reps == 0, due)`, seeing the cutoff as the previous answer left it, with
//!   Anki's nudge: when the main queue is empty and it would be shown again right away, it goes
//!   behind the next learning card. Then the cutoff moves to the answer time.
//! - **Rebuild:** when cleared (undo, ops that set `study_queues`, sync), when the study day,
//!   the selected deck or the preset/config stamp changes.
//! - **Missing or changed card:** a fetched entry whose card is gone or whose mtime differs is
//!   an error, as in Anki (NotFound / Internal); the queues are cleared so the next fetch
//!   rebuilds them (A-QUEUE-MISSING-CARD, Jade's deviation: Anki's error repeats). The counts
//!   call never fails on it, as Anki's: it rebuilds.

use std::any::Any;
use std::sync::Arc;

use super::builder::LearningQueueEntry;
use super::limits::COLLECTION_ROOT;
use super::{CardQueues, QueueCounts, QueueEntryKind, QueuedCard, QueuedCards, StudyScope};
use crate::cards::{Card, CardQueue};
use crate::collection::Collection;
use crate::error::{AppError, AppErrorKind, Result};
use crate::time::TimestampSecs;

/// A slot for scheduler-owned session data (Anki keeps its `LoadBalancer` in the queues). It
/// lives exactly as long as the built queues; cloning shares the same value.
#[derive(Clone, Default)]
pub(crate) struct SchedulerSlot(Option<Arc<dyn Any + Send + Sync>>);

#[allow(dead_code)] // The scheduler attaches its load balancer here (P04.05).
impl SchedulerSlot {
    /// The attached value if it is a `T`.
    pub(crate) fn get<T: Any + Send + Sync>(&self) -> Option<Arc<T>> {
        self.0.clone().and_then(|value| value.downcast::<T>().ok())
    }

    /// Attaches `value`, replacing any previous one.
    pub(crate) fn set<T: Any + Send + Sync>(&mut self, value: T) {
        self.0 = Some(Arc::new(value));
    }

    /// Detaches the value.
    pub(crate) fn clear(&mut self) {
        self.0 = None;
    }
}

impl std::fmt::Debug for SchedulerSlot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(if self.0.is_some() {
            "SchedulerSlot(set)"
        } else {
            "SchedulerSlot(empty)"
        })
    }
}

impl PartialEq for SchedulerSlot {
    /// Scheduler data never makes two queues differ (it is derived state).
    fn eq(&self, _other: &Self) -> bool {
        true
    }
}

#[cfg(test)]
thread_local! {
    /// Card reads made by `sync_answered_entries` on this thread (tests only).
    static SYNC_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// A queued card that is gone from storage (the text of `get_scheduling_states`'s error).
fn missing_card(id: crate::ids::CardId) -> AppError {
    AppError::not_found(format!("card {id} not found"))
}

/// What happened to a queued entry since it was queued.
enum Fate {
    /// Unchanged: still to be studied.
    Keep,
    /// Answered or otherwise changed: drop it.
    Drop,
    /// Answered and now in intraday learning: requeue by due.
    Requeue(LearningQueueEntry),
}

impl CardQueues {
    /// The end of the learn-ahead window: `learning_cutoff + learn_ahead`
    /// (Anki `current_learn_ahead_cutoff`, learning.rs:174-177).
    fn learn_ahead_cutoff(&self) -> i64 {
        self.learning_cutoff.0 + self.learn_ahead_secs
    }

    /// Inserts a learning entry (Anki `requeue_learning_entry`, learning.rs:107-126): nudged
    /// behind the next learning card when nothing else would be shown before it, then placed by
    /// `(reps == 0, due)` (`insert_intraday_learning_card`, learning.rs:140-150).
    fn requeue_learning_entry(&mut self, mut entry: LearningQueueEntry) {
        let cutoff = self.learn_ahead_cutoff();
        // learning_collapsed() is "main queue empty" (learning.rs:128-130).
        if entry.due.0 <= cutoff
            && self.main.is_empty()
            && let Some(next) = self.intraday_learning.front()
            && next.due.0 >= entry.due.0
            && next.due.0 + 1 < cutoff
        {
            entry.due = TimestampSecs(next.due.0 + 1);
        }
        let key = |e: &LearningQueueEntry| (e.reps == 0, e.due);
        let idx = self
            .intraday_learning
            .binary_search_by(|e| key(e).cmp(&key(&entry)))
            .unwrap_or_else(|idx| idx);
        self.intraday_learning.insert(idx, entry);
    }

    /// Counts from the current queue contents (ANALYSIS §9.6): learning = interday learning in
    /// the main queue + intraday learning due within the learn-ahead window of the cutoff.
    /// Anki keeps these incrementally (learning.rs:51-67, mod.rs:170); this is the same number
    /// derived from the queue, without Anki's `saturating_sub` FIXME case (mod.rs:167-170).
    fn current_counts(&self) -> QueueCounts {
        let cutoff = self.learn_ahead_cutoff();
        let mut counts = QueueCounts::default();
        for entry in &self.main {
            match entry.kind {
                QueueEntryKind::New => counts.new += 1,
                QueueEntryKind::Review => counts.review += 1,
                QueueEntryKind::Learning => counts.learning += 1,
            }
        }
        counts.learning += u32::try_from(
            self.intraday_learning
                .iter()
                .filter(|e| e.due.0 <= cutoff)
                .count(),
        )
        .unwrap_or(u32::MAX);
        counts
    }

    /// Anki `CardQueues::counts` (mod.rs:186-195): the counts, and when they are all zero the
    /// learning cutoff is first brought up to `now` so newly due learning cards are counted.
    fn refreshed_counts(&mut self, now: TimestampSecs) -> QueueCounts {
        let mut counts = self.current_counts();
        if counts == QueueCounts::default() {
            self.learning_cutoff = now;
            counts = self.current_counts();
        }
        counts
    }
}

impl Collection {
    /// `(max deck_config mtime, max config mtime)`: a preset or preference change since the
    /// build makes the queues stale.
    fn settings_stamp(&self) -> Result<(i64, i64)> {
        Ok(self.storage.db().query_row(
            "SELECT (SELECT COALESCE(MAX(mtime_secs), 0) FROM deck_config), \
                    (SELECT COALESCE(MAX(mtime_secs), 0) FROM config)",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?)
    }

    /// The queues for the current deck and day, rebuilt when missing or stale.
    fn ensure_queues(&mut self, scope: StudyScope) -> Result<()> {
        let deck = match scope {
            StudyScope::CurrentDeck => self.current_deck_id()?,
            StudyScope::Collection => COLLECTION_ROOT,
        };
        let day = self.timing_today()?.days_elapsed;
        let stamp = self.settings_stamp()?;
        let fresh = self.state.card_queues.as_ref().is_some_and(|q| {
            q.selected_deck == deck && q.current_day == day && q.settings_stamp == stamp
        });
        if !fresh {
            // Rolling over to a new day also unburies (ANALYSIS §10).
            self.unbury_if_day_rolled_over()?;
            let mut queues = self.build_queues(deck)?;
            queues.settings_stamp = self.settings_stamp()?;
            self.state.card_queues = Some(queues);
        }
        Ok(())
    }

    /// One card read made to keep the queues in sync (counted in tests: the cost is O(1) per
    /// fetch, PERF-LEARN-QUEUE).
    fn read_queue_card(&self, id: crate::ids::CardId) -> Result<Option<Card>> {
        #[cfg(test)]
        SYNC_READS.with(|reads| reads.set(reads.get() + 1));
        self.get_card(id)
    }

    /// What became of a queued card (`reps` and `mtime` when queued).
    fn fate(
        &self,
        card: &Card,
        queued_reps: u32,
        queued_mtime: TimestampSecs,
        next_day_at: i64,
    ) -> Fate {
        // A counted answer bumps reps; a preview answer leaves reps alone but writes the card, so
        // only its mtime moves (answering.rs `apply_preview_state`, as in Anki). A rolled-back
        // answer changes neither.
        // shortcut: mtime has one-second resolution, so a preview answer in the same second as the
        // card's last write looks unanswered (the card is offered once more); exact once the
        // answer path pops the entry itself, as Anki's does.
        let counted = card.reps != queued_reps;
        if !counted && card.mtime == queued_mtime {
            // Still unanswered; drop it only if it left the study queues (e.g. suspended).
            return match card.queue {
                CardQueue::Suspended | CardQueue::SchedBuried | CardQueue::UserBuried => Fate::Drop,
                _ => Fate::Keep,
            };
        }
        // Anki requeues an answered card that is intraday learning (`maybe_requeue_learning_card`,
        // learning.rs:72-90) except after a finished preview (mod.rs:224-228), which sends the card
        // home, possibly into queue 1: an uncounted answer is requeued only from queue 4.
        let intraday = match card.queue {
            CardQueue::PreviewRepeat => true,
            CardQueue::Learn => counted,
            _ => false,
        };
        if intraday && i64::from(card.due) < next_day_at {
            Fate::Requeue(LearningQueueEntry {
                id: card.id,
                note_id: card.note_id,
                due: TimestampSecs(i64::from(card.due)),
                reps: card.reps,
                mtime: card.mtime,
            })
        } else {
            Fate::Drop
        }
    }

    /// Applies the answers made since the last call (`CardQueues::answered`): pops each
    /// answered entry and requeues cards that are now in intraday learning. Reads one card per
    /// answer, never the other queued cards.
    fn sync_answered_entries(&mut self) -> Result<()> {
        let timing = self.timing_today()?;
        let next_day_at = timing.next_day_at.0;
        let Some(queues) = self.state.card_queues.take() else {
            return Ok(());
        };
        let mut queues = queues;

        // Answered cards, in answer order, one at a time (Anki `update_queues_after_answering_card`,
        // rslib/src/scheduler/queue/mod.rs:216-229): `pop_entry` (mod.rs:164-177) takes the entry
        // out of the intraday queue wherever it is, or off the main queue if it is the head, then
        // `maybe_requeue_learning_card` (learning.rs:72) requeues it, seeing the queue and the
        // learning cutoff as the previous answer left them, and only then does
        // `update_learning_cutoff_and_count` (learning.rs:51) move the cutoff to the answer time.
        let pending = std::mem::take(&mut queues.answered);
        let mut seen = std::collections::HashSet::with_capacity(pending.len());
        for (id, answered_at) in pending {
            if !seen.insert(id) {
                // A second answer to a card that is already handled: only the cutoff moves.
                queues.learning_cutoff = answered_at;
                continue;
            }
            // A main entry is popped wherever it is, not only from the head: Anki refuses an
            // answer below the top instead (`pop_entry`), which waits on QUEUE-ANSWER-NOT-AT-TOP.
            let (reps, mtime, main_pos) =
                if let Some(e) = queues.intraday_learning.iter().find(|e| e.id == id) {
                    (e.reps, e.mtime, None)
                } else if let Some(pos) = queues.main.iter().position(|e| e.id == id) {
                    (queues.main[pos].reps, queues.main[pos].mtime, Some(pos))
                } else {
                    continue; // Not queued here (another deck, or already handled).
                };
            let Some(card) = self.read_queue_card(id)? else {
                // The queues were taken above, so returning leaves them cleared and the next
                // call rebuilds them (A-QUEUE-MISSING-CARD).
                return Err(missing_card(id));
            };
            match self.fate(&card, reps, mtime, next_day_at) {
                // Rolled back or never applied: the queues and the cutoff stay as they were.
                Fate::Keep => {}
                fate => {
                    if let Some(pos) = main_pos {
                        queues.main.remove(pos);
                    } else {
                        queues.intraday_learning.retain(|e| e.id != id);
                    }
                    if let Fate::Requeue(entry) = fate {
                        queues.requeue_learning_entry(entry);
                    }
                    queues.learning_cutoff = answered_at;
                }
            }
        }

        // No scan of the main queue for cards changed without an answer: Anki has none. Such a
        // card fails the fetch's mtime check (QUEUE-MISSING-CARD).
        queues.counts = queues.refreshed_counts(timing.now);
        self.state.card_queues = Some(queues);
        Ok(())
    }

    pub(crate) fn get_queued_cards_inner(
        &mut self,
        scope: StudyScope,
        fetch_limit: u32,
        intraday_learning_only: bool,
    ) -> Result<QueuedCards> {
        self.ensure_queues(scope)?;
        self.sync_answered_entries()?;
        let Some(queues) = self.state.card_queues.as_ref() else {
            return Ok(QueuedCards {
                cards: Vec::new(),
                counts: QueueCounts::default(),
            });
        };
        let (cutoff, ahead_cutoff) = (queues.learning_cutoff.0, queues.learn_ahead_cutoff());
        // now → main → ahead (Anki `intraday_now_iter`, `intraday_ahead_iter`, learning.rs:33-47:
        // filters over the whole queue, relative to the learning cutoff).
        let mut order: Vec<(crate::ids::CardId, QueueEntryKind, TimestampSecs)> = queues
            .intraday_learning
            .iter()
            .filter(|e| e.due.0 <= cutoff)
            .map(|e| (e.id, QueueEntryKind::Learning, e.mtime))
            .collect();
        if !intraday_learning_only {
            order.extend(queues.main.iter().map(|e| (e.id, e.kind, e.mtime)));
        }
        order.extend(
            queues
                .intraday_learning
                .iter()
                .filter(|e| e.due.0 > cutoff && e.due.0 <= ahead_cutoff)
                .map(|e| (e.id, QueueEntryKind::Learning, e.mtime)),
        );
        // Anki limits only the whole-queue path (`queues.iter().take(fetch_limit)`,
        // queue/mod.rs:104); the intraday-only branch (97-102) has no `take`: LEARN-FETCH-LIMIT.
        if !intraday_learning_only {
            order.truncate(usize::try_from(fetch_limit).unwrap_or(usize::MAX));
        }
        let counts = queues.counts;

        let mut cards = Vec::with_capacity(order.len());
        for (id, kind, entry_mtime) in order {
            // Anki mod.rs:109-118: a missing card is not found, a changed one is a bug. Clearing
            // the queues so the next fetch rebuilds them is Jade's deviation (A-QUEUE-MISSING-CARD).
            let Some(card) = self.get_card(id)? else {
                self.clear_study_queues();
                return Err(missing_card(id));
            };
            if card.mtime != entry_mtime {
                self.clear_study_queues();
                return Err(AppError::internal(format!(
                    "card modified without updating queue: id:{id} card:{} entry:{}",
                    card.mtime.0, entry_mtime.0
                )));
            }
            let states = self.get_scheduling_states(id)?;
            let button_intervals_secs = self.answer_button_intervals_secs(&states)?;
            cards.push(QueuedCard {
                card,
                kind,
                states,
                button_intervals_secs,
            });
        }
        Ok(QueuedCards { cards, counts })
    }

    pub(crate) fn queue_counts_inner(&mut self, scope: StudyScope) -> Result<QueueCounts> {
        self.ensure_queues(scope)?;
        if let Err(err) = self.sync_answered_entries() {
            // Anki's counts never fail (its answer pops the entry with the card in hand,
            // mod.rs:216-229): a missing answered card left the queues cleared, so rebuild them.
            // Only the fetch reports the error (A-QUEUE-MISSING-CARD).
            if err.kind != AppErrorKind::NotFound {
                return Err(err);
            }
            self.ensure_queues(scope)?;
            self.sync_answered_entries()?;
        }
        Ok(self
            .state
            .card_queues
            .as_ref()
            .map(|q| q.counts)
            .unwrap_or_default())
    }

    /// The built queues for the current session, if any, without rebuilding — the hook for
    /// scheduler-owned session state (`CardQueues::scheduler_slot`, e.g. the load balancer).
    #[allow(dead_code)] // Consumed by the load balancer (P04.05).
    pub(crate) fn session_queues_mut(&mut self) -> Option<&mut CardQueues> {
        self.state.card_queues.as_mut()
    }
}

#[cfg(test)]
#[path = "session_tests.rs"]
mod tests;
