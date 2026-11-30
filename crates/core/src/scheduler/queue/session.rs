//! The study session (ANALYSIS §9.5–9.6; Anki `scheduler/queue/{mod,learning,main}.rs`).
//!
//! The built `CardQueues` are cached on the collection and kept up to date incrementally:
//! - **Presentation order:** intraday learning due now → main queue → intraday learning due
//!   within the learn-ahead window (recomputed from the clock on every call).
//! - **After an answer:** Answer Card doesn't invalidate the queues. On the next call the
//!   answered entry is detected (its `reps` changed), popped, and — if the card is now in
//!   intraday learning — requeued by due, with Anki's nudge: when the main queue is empty and
//!   it would be shown again right away, it goes behind the next learning card.
//! - **Rebuild:** when cleared (undo, ops that set `study_queues`, sync), when the study day,
//!   the selected deck or the preset/config stamp changes.

use std::any::Any;
use std::sync::Arc;

use super::builder::LearningQueueEntry;
use super::limits::COLLECTION_ROOT;
use super::{CardQueues, QueueCounts, QueueEntryKind, QueuedCard, QueuedCards, StudyScope};
use crate::cards::{Card, CardQueue};
use crate::collection::Collection;
use crate::error::Result;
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
    fn learn_ahead_cutoff(&self, now: TimestampSecs) -> i64 {
        now.0 + self.learn_ahead_secs
    }

    /// Inserts a learning entry by due (Anki `requeue_learning_entry`), nudging it behind the
    /// next learning card when nothing else would be shown before it.
    fn requeue_learning_entry(&mut self, mut entry: LearningQueueEntry, now: TimestampSecs) {
        let cutoff = self.learn_ahead_cutoff(now);
        if entry.due.0 <= cutoff
            && self.main.is_empty()
            && let Some(next) = self.intraday_learning.front()
            && next.due.0 >= entry.due.0
            && next.due.0 <= cutoff
        {
            entry.due = TimestampSecs(next.due.0 + 1);
        }
        let idx = self
            .intraday_learning
            .iter()
            .position(|e| e.due.0 > entry.due.0)
            .unwrap_or(self.intraday_learning.len());
        self.intraday_learning.insert(idx, entry);
    }

    /// Counts from the current queue contents (ANALYSIS §9.6): learning = interday learning in
    /// the main queue + intraday learning due within the learn-ahead cutoff.
    fn current_counts(&self, now: TimestampSecs) -> QueueCounts {
        let cutoff = self.learn_ahead_cutoff(now);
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

    /// What became of a queued card (`reps` when queued).
    fn fate(&self, card: Option<&Card>, queued_reps: u32, next_day_at: i64) -> Fate {
        let Some(card) = card else {
            return Fate::Drop;
        };
        if card.reps == queued_reps {
            // Still unanswered; drop it only if it left the study queues (e.g. suspended).
            return match card.queue {
                CardQueue::Suspended | CardQueue::SchedBuried | CardQueue::UserBuried => Fate::Drop,
                _ => Fate::Keep,
            };
        }
        match card.queue {
            CardQueue::Learn | CardQueue::PreviewRepeat if i64::from(card.due) < next_day_at => {
                Fate::Requeue(LearningQueueEntry {
                    id: card.id,
                    note_id: card.note_id,
                    due: TimestampSecs(i64::from(card.due)),
                    reps: card.reps,
                })
            }
            _ => Fate::Drop,
        }
    }

    /// Applies the answers made since the last call (`CardQueues::answered`): pops each
    /// answered entry and requeues cards that are now in intraday learning. Reads one card per
    /// answer plus the head of the main queue, never the other learning cards.
    fn sync_answered_entries(&mut self) -> Result<()> {
        let timing = self.timing_today()?;
        let next_day_at = timing.next_day_at.0;
        let Some(queues) = self.state.card_queues.take() else {
            return Ok(());
        };
        let mut queues = queues;

        // Answered cards, in answer order, one at a time (Anki `update_queues_after_answering_card`,
        // rslib/src/scheduler/queue/mod.rs:216): `pop_entry` (mod.rs:164-177) takes the entry out
        // of the intraday queue wherever it is, or off the main queue if it is the head, then
        // `maybe_requeue_learning_card` (learning.rs:72) requeues it, seeing the queue as the
        // previous answer left it.
        let mut pending = std::mem::take(&mut queues.answered);
        let mut seen = std::collections::HashSet::with_capacity(pending.len());
        pending.retain(|id| seen.insert(*id));
        for id in pending {
            let (reps, from_main) =
                if let Some(pos) = queues.intraday_learning.iter().position(|e| e.id == id) {
                    (queues.intraday_learning[pos].reps, false)
                } else if let Some(head) = queues.main.front().filter(|e| e.id == id) {
                    (head.reps, true)
                } else {
                    continue; // Not queued here (another deck, or already handled).
                };
            let card = self.read_queue_card(id)?;
            match self.fate(card.as_ref(), reps, next_day_at) {
                Fate::Keep => {}
                fate => {
                    if from_main {
                        queues.main.pop_front();
                    } else {
                        queues.intraday_learning.retain(|e| e.id != id);
                    }
                    if let Fate::Requeue(entry) = fate {
                        queues.requeue_learning_entry(entry, timing.now);
                    }
                }
            }
        }

        // Safety net: the head of the main queue may have changed without an answer.
        while let Some(entry) = queues.main.front().copied() {
            let card = self.read_queue_card(entry.id)?;
            match self.fate(card.as_ref(), entry.reps, next_day_at) {
                Fate::Keep => break,
                Fate::Drop => {
                    queues.main.pop_front();
                }
                Fate::Requeue(new_entry) => {
                    queues.main.pop_front();
                    queues.requeue_learning_entry(new_entry, timing.now);
                }
            }
        }

        queues.counts = queues.current_counts(timing.now);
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
        let now = self.timing_today()?.now;
        let Some(queues) = self.state.card_queues.as_ref() else {
            return Ok(QueuedCards {
                cards: Vec::new(),
                counts: QueueCounts::default(),
            });
        };
        let cutoff = queues.learn_ahead_cutoff(now);
        let limit = usize::try_from(fetch_limit).unwrap_or(usize::MAX);
        // now → main → ahead.
        let mut order: Vec<(crate::ids::CardId, QueueEntryKind)> = queues
            .intraday_learning
            .iter()
            .take_while(|e| e.due.0 <= now.0)
            .map(|e| (e.id, QueueEntryKind::Learning))
            .collect();
        if !intraday_learning_only {
            order.extend(queues.main.iter().map(|e| (e.id, e.kind)));
        }
        order.extend(
            queues
                .intraday_learning
                .iter()
                .skip_while(|e| e.due.0 <= now.0)
                .take_while(|e| e.due.0 <= cutoff)
                .map(|e| (e.id, QueueEntryKind::Learning)),
        );
        order.truncate(limit);
        let counts = queues.counts;

        let mut cards = Vec::with_capacity(order.len());
        for (id, kind) in order {
            let Some(card) = self.get_card(id)? else {
                continue;
            };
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
        self.sync_answered_entries()?;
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
