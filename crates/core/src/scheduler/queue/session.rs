//! The study session (ANALYSIS §9.5–9.6; Anki `scheduler/queue/{mod,learning,main}.rs`).
//!
//! The built `CardQueues` are cached on the collection and kept up to date incrementally:
//! - **Presentation order:** intraday learning due by the learning cutoff → main queue →
//!   intraday learning due within the learn-ahead window past it. The learning cutoff is Anki's
//!   `current_learning_cutoff`: set at build, moved to the answer time by each answer and to the
//!   clock when all counts are zero; time passing alone does not move it (LEARN-QUEUE-PARITY).
//! - **Answering:** while queues exist, only an intraday learning card or the main head can be
//!   answered; a card below the head or not queued at all is refused (Anki's "not at top of
//!   queue", A-ANSWER-NOT-QUEUED), checked before any write. Answer Card doesn't invalidate the queues: the
//!   committed answer is recorded (with a finished-preview flag) and the next call pops its
//!   entry and — if the card is now in intraday learning and was not a finished preview —
//!   requeues it by `(reps == 0, due)`, seeing the cutoff as the previous answer left it, with
//!   Anki's nudge: when the main queue is empty and it would be shown again right away, it goes
//!   behind the next learning card. Then the cutoff moves to the answer time. A sibling the
//!   answer buried is taken out of the main queue in place, so the mix of new cards and reviews
//!   made at the build holds for the whole session (QUEUE-ORDER).
//! - **Undo and redo of an answer** put the queues back as they were, with the answered card at
//!   the front (Anki `queue/undo.rs:33-78`), while they are the same build on the same day.
//! - **Rebuild:** when cleared (undo of anything else but a flag, ops that set `study_queues`, sync), when the study day,
//!   the selected deck or the preset/config stamp changes.
//! - **Missing or changed card:** a fetched entry whose card is gone or whose mtime differs is
//!   an error, as in Anki (NotFound / Internal); the queues are cleared so the next fetch
//!   rebuilds them (A-QUEUE-MISSING-CARD, Jade's deviation: Anki's error repeats). The counts
//!   call never fails on a missing answered card, as Anki's: it rebuilds and keeps the card, and
//!   each later fetch reports one kept card, oldest first, until none is left
//!   (NOT-AT-TOP-FOLLOW). Rebuilds for the same deck and scope carry the kept cards; a rebuild
//!   for another, or an op that clears the queues, drops them (NOT-AT-TOP-FOLLOW-2).
//! - **Counts refresh:** only the fetch and the counts bring an all-zero session's learning
//!   cutoff up to the clock (Anki `counts()`); the answer's top check never moves it.
//! - **Answerable:** each fetched card says whether `answer_card` would take it now, by the
//!   same rule as the top check (CCR-STUDY-ANSWERABLE).

use std::any::Any;
use std::collections::VecDeque;
use std::sync::Arc;

use super::builder::LearningQueueEntry;
use super::limits::COLLECTION_ROOT;
use super::{CardQueues, QueueCounts, QueueEntryKind, QueuedCard, QueuedCards, StudyScope};
use crate::cards::{Card, CardQueue};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId};
use crate::time::TimestampSecs;

/// A slot for scheduler-owned session data (Anki keeps its `LoadBalancer` in the queues). It
/// lives exactly as long as the built queues; cloning shares the same value.
#[derive(Clone, Default)]
pub(crate) struct SchedulerSlot(Option<Arc<dyn Any + Send + Sync>>);

impl SchedulerSlot {
    /// The attached value if it is a `T`.
    pub(crate) fn get<T: Any + Send + Sync>(&self) -> Option<Arc<T>> {
        self.0.clone().and_then(|value| value.downcast::<T>().ok())
    }

    /// Attaches `value`, replacing any previous one.
    pub(crate) fn set<T: Any + Send + Sync>(&mut self, value: T) {
        self.0 = Some(Arc::new(value));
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

/// A committed answer to a card, kept until the next sync applies it (Anki applies it inside the
/// answer, `update_queues_after_answering_card`, queue/mod.rs:216-229). Being recorded means the
/// answer was written: nothing is guessed from the card's reps or mtime.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct AnsweredCard {
    pub(crate) id: CardId,
    /// The answer time (collection clock): the learning cutoff moves to it (LEARN-QUEUE-PARITY).
    pub(crate) at: TimestampSecs,
    /// A finished preview sends the card home and is never requeued, even into queue 1
    /// (Anki `is_finished_preview`, mod.rs:224-228; answering/mod.rs:379-389).
    pub(crate) finished_preview: bool,
}

/// The most queued cards an answer keeps a copy of for its undo. Up to `UNDO_LIMIT` copies are held
/// and nothing else bounds a queue (deck limits are used as stored, learning cards have none).
const MAX_KEPT_ENTRIES: usize = 20_000;

/// The queues around one answer, kept on its undo entry. Anki keeps the popped entry, the requeued
/// one and the cutoff (`QueueUpdate`, queue/undo.rs:14-20); whole queues also give back the
/// siblings the answer took out of the main queue (QUEUE-ORDER).
#[derive(Debug)]
pub(crate) struct AnswerQueues {
    card: CardId,
    /// `CollectionState::queue_builds` at the answer.
    build: u64,
    before: CardQueues,
    /// Set by the undo, for the redo.
    after: Option<CardQueues>,
}

/// Anki `maybe_requeue_learning_card` (learning.rs:72-90): the answered card goes back into the
/// intraday learning queue if it is in intraday learning (queue 1 or 4) and due today.
fn requeued_entry(card: &Card, next_day_at: i64) -> Option<LearningQueueEntry> {
    let intraday = matches!(card.queue, CardQueue::Learn | CardQueue::PreviewRepeat);
    (intraday && i64::from(card.due) < next_day_at).then(|| LearningQueueEntry {
        id: card.id,
        note_id: card.note_id,
        due: TimestampSecs(i64::from(card.due)),
        reps: card.reps,
        mtime: card.mtime,
    })
}

impl CardQueues {
    /// Test queues that hold only `card`, at the head of the main queue: what a session shows
    /// before answering it (tests that need "queues built" without building them).
    #[cfg(test)]
    pub(crate) fn with_main_head(card: &Card) -> Self {
        let mut queues = Self::default();
        queues.main.push_back(super::builder::MainQueueEntry {
            id: card.id,
            note_id: card.note_id,
            kind: QueueEntryKind::Review,
            reps: card.reps,
            mtime: card.mtime,
        });
        queues
    }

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

    /// Anki `pop_entry`'s rule (mod.rs:164-177): may `id` be answered now? Yes for an intraday
    /// learning card wherever it is and for the head of the main queue; no for a main-queue card
    /// further down and for a card with no entry at all (A-ANSWER-NOT-QUEUED). The one rule
    /// behind `check_answer_at_top` and `QueuedCard::answerable` (CCR-STUDY-ANSWERABLE).
    fn answerable(&self, id: CardId) -> bool {
        self.intraday_learning.iter().any(|e| e.id == id)
            || self.main.front().is_some_and(|e| e.id == id)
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

    /// The deck a session for `scope` is built for (`CardQueues::selected_deck`).
    fn session_deck(&self, scope: StudyScope) -> Result<DeckId> {
        Ok(match scope {
            StudyScope::CurrentDeck => self.current_deck_id()?,
            StudyScope::Collection => COLLECTION_ROOT,
        })
    }

    /// The queues for `deck` (`session_deck`) and today, rebuilt when missing or stale. The
    /// missing answered cards still to be reported belong to their deck's session: a rebuild
    /// for the same deck carries them, one for another deck or scope drops them
    /// (NOT-AT-TOP-FOLLOW-2).
    fn ensure_queues(&mut self, deck: DeckId) -> Result<()> {
        let day = self.timing_today()?.days_elapsed;
        let stamp = self.settings_stamp()?;
        let fresh = self.state.card_queues.as_ref().is_some_and(|q| {
            q.selected_deck == deck && q.current_day == day && q.settings_stamp == stamp
        });
        if !fresh {
            let kept = self
                .state
                .card_queues
                .as_ref()
                .filter(|q| q.selected_deck == deck)
                .map(|q| q.missing_answered.clone())
                .unwrap_or_default();
            self.rebuild_queues(deck, kept)?;
        }
        Ok(())
    }

    /// Builds fresh queues for `deck`, carrying the missing answered cards still to be reported
    /// (`CardQueues::missing_answered`, oldest first) over to them.
    fn rebuild_queues(&mut self, deck: DeckId, missing_answered: VecDeque<CardId>) -> Result<()> {
        // Rolling over to a new day also unburies (ANALYSIS §10).
        self.unbury_if_day_rolled_over()?;
        let mut queues = self.build_queues(deck)?;
        queues.settings_stamp = self.settings_stamp()?;
        queues.missing_answered = missing_answered;
        self.state.card_queues = Some(queues);
        self.state.queue_builds += 1;
        Ok(())
    }

    /// One card read made to keep the queues in sync (counted in tests: the cost is O(1) per
    /// fetch, PERF-LEARN-QUEUE).
    fn read_queue_card(&self, id: CardId) -> Result<Option<Card>> {
        #[cfg(test)]
        SYNC_READS.with(|reads| reads.set(reads.get() + 1));
        self.get_card(id)
    }

    /// Applies the answers recorded since the last call (`CardQueues::answered`), in answer
    /// order, as Anki's `update_queues_after_answering_card` does at answer time (mod.rs:216-229):
    /// `pop_entry` (mod.rs:164-177) takes the entry out of the intraday queue wherever it is, or
    /// off the head of the main queue; `maybe_requeue_learning_card` (learning.rs:72) requeues the
    /// card, seeing the queue and the cutoff as the previous answer left them, unless it was a
    /// finished preview; then the cutoff moves to the answer time (learning.rs:51). Reads one card
    /// per answer, never the other queued cards. The counts follow the queues, but the all-zero
    /// refresh is not made here: only the fetch and the counts make it
    /// (`refresh_session_counts`, NOT-AT-TOP-FOLLOW).
    ///
    /// When an answered card is gone from storage, returns the missing answered cards still to
    /// be reported, oldest first: those kept on the queues, then this one. The queues are then
    /// left cleared (A-QUEUE-MISSING-CARD).
    fn sync_answered_entries(&mut self) -> Result<Option<VecDeque<CardId>>> {
        let timing = self.timing_today()?;
        let next_day_at = timing.next_day_at.0;
        let Some(mut queues) = self.state.card_queues.take() else {
            return Ok(None);
        };
        for answer in std::mem::take(&mut queues.answered) {
            let id = answer.id;
            if let Some(pos) = queues.intraday_learning.iter().position(|e| e.id == id) {
                queues.intraday_learning.remove(pos);
            } else if queues.main.front().is_some_and(|e| e.id == id) {
                queues.main.pop_front();
            } else if let Some(pos) = queues.main.iter().position(|e| e.id == id) {
                // Not reachable: `check_answer_at_top` refuses such an answer before it is made.
                // A committed answer still never leaves its stale entry behind.
                queues.main.remove(pos);
            } else {
                // Not reachable either: `check_answer_at_top` refuses a card with no entry, as
                // Anki's `pop_entry` does (A-ANSWER-NOT-QUEUED). Defensive: nothing moves.
                continue;
            }
            let Some(card) = self.read_queue_card(id)? else {
                // The queues were taken above, so they stay cleared.
                let mut missing = std::mem::take(&mut queues.missing_answered);
                missing.push_back(id);
                return Ok(Some(missing));
            };
            if !answer.finished_preview
                && let Some(entry) = requeued_entry(&card, next_day_at)
            {
                queues.requeue_learning_entry(entry);
            }
            queues.learning_cutoff = answer.at;
        }

        // No scan of the main queue for cards changed without an answer: Anki has none. Such a
        // card fails the fetch's mtime check (QUEUE-MISSING-CARD).
        queues.counts = queues.current_counts();
        self.state.card_queues = Some(queues);
        Ok(None)
    }

    /// Anki `counts()` (mod.rs:186-195) for the calls that make it, the fetch
    /// (`get_queued_cards`, mod.rs:95-96) and the counts: with every count zero, the learning
    /// cutoff is brought up to the clock first. The answer's top check never calls it (Anki's
    /// `pop_entry` leaves the cutoff alone), so a refused or failed answer moves nothing.
    fn refresh_session_counts(&mut self) -> Result<()> {
        let now = self.timing_today()?.now;
        if let Some(queues) = self.state.card_queues.as_mut() {
            queues.counts = queues.refreshed_counts(now);
        }
        Ok(())
    }

    /// `sync_answered_entries` for callers that must not fail on a missing answered card (the
    /// counts and the answer's top check; Anki's never do): the queues are rebuilt and the
    /// missing ids are kept on them, for the next fetches to report, one each
    /// (`missing_answered`).
    fn sync_or_rebuild(&mut self) -> Result<()> {
        let Some(deck) = self.state.card_queues.as_ref().map(|q| q.selected_deck) else {
            return Ok(());
        };
        if let Some(missing) = self.sync_answered_entries()? {
            self.rebuild_queues(deck, missing)?;
        }
        Ok(())
    }

    /// Anki `pop_entry`'s refusal (queue/mod.rs:164-177; answering/mod.rs:379-380), checked
    /// before the answer writes anything: with the pending answers applied, a card in the
    /// intraday learning queue (anywhere) or at the head of the main queue may be answered; any
    /// other card, one further down the main queue or one with no entry at all, is InvalidInput
    /// "not at top of queue" (A-ANSWER-NOT-QUEUED). A card gone from storage is NotFound first,
    /// as Anki reads the card before it pops (answering/mod.rs:321-324). Without queues there is
    /// nothing to check (Anki: "we currently allow the queues to be empty", mod.rs:216-235).
    ///
    /// Call it outside any op: a rebuild here (a missing answered card) unburies on a new day
    /// through `transact_no_undo`, which would join an enclosing op.
    pub(crate) fn check_answer_at_top(&mut self, id: CardId) -> Result<()> {
        self.sync_or_rebuild()?;
        let Some(queues) = self.state.card_queues.as_ref() else {
            return Ok(());
        };
        if queues.answerable(id) {
            return Ok(());
        }
        // Only a refused card is read: an accepted answer reads it anyway.
        if self.get_card(id)?.is_none() {
            return Err(missing_card(id));
        }
        Err(AppError::invalid_input("not at top of queue"))
    }

    /// Records a committed answer for the next sync (call it after the answer's op returned
    /// `Ok`). An answer made inside an enclosing op is only committed with it, so the answer path
    /// never runs nested. Nothing is recorded when there are no queues.
    ///
    /// `buried`: the siblings the answer buried. One can still be queued, because the gatherer
    /// leaves out a later sibling only when an earlier one's preset buries that sibling's own
    /// kind. One preset is enough: with `bury_reviews` on and `bury_new` off, a due review and its
    /// new sibling are both queued, and answering the new card (in learning again) buries the
    /// review. Different presets do it too. So this removal is needed in ordinary set-ups. It is
    /// done in place, never by a rebuild (QUEUE-ORDER); Anki leaves the card queued and fails
    /// when it fetches it (queue/mod.rs:113-118).
    pub(crate) fn record_committed_answer(
        &mut self,
        id: CardId,
        finished_preview: bool,
        buried: &[CardId],
    ) {
        // The collection clock, as Anki's `TimestampSecs::now()` in
        // `update_learning_cutoff_and_count` (it moves the learning cutoff to it).
        let at = self.now_secs();
        if let Some(queues) = self.state.card_queues.as_mut() {
            queues.answered.push(AnsweredCard {
                id,
                at,
                finished_preview,
            });
            // Buried cards were new, review or interday learning: all in the main queue.
            if !buried.is_empty() {
                queues.main.retain(|entry| !buried.contains(&entry.id));
            }
        }
    }

    /// The queues as they are now, before `card` is answered, for the answer's undo entry. Call it
    /// after `check_answer_at_top`, which applies the answers still pending. None without queues or
    /// with more than `MAX_KEPT_ENTRIES` cards in them: the undo then clears the queues.
    pub(crate) fn queues_before_answer(&self, card: CardId) -> Option<AnswerQueues> {
        let queues = self.state.card_queues.as_ref()?;
        if queues.main.len() + queues.intraday_learning.len() > MAX_KEPT_ENTRIES {
            return None;
        }
        Some(AnswerQueues {
            card,
            build: self.state.queue_builds,
            before: queues.clone(),
            after: None,
        })
    }

    /// Anki `undo_queue_change` (queue/undo.rs:32-78), once the rows are back: the undone card
    /// goes to the front of its queue again (`push_undo_entry`), or, on redo, leaves it. False
    /// when the queues are gone, of another build or of an earlier day (Anki
    /// `get_or_invalidate_queues`, queue/mod.rs:255-275): the caller clears them.
    pub(crate) fn restore_answer_queues(&mut self, saved: &mut AnswerQueues, undo: bool) -> bool {
        let same_build = saved.build == self.state.queue_builds;
        let today = self.timing_today().map(|t| t.days_elapsed);
        let Some(now) = self
            .state
            .card_queues
            .as_mut()
            .filter(|q| same_build && today.as_ref().is_ok_and(|day| *day == q.current_day))
        else {
            return false;
        };
        let missing = std::mem::take(&mut now.missing_answered);
        if undo {
            let mut after = std::mem::replace(now, saved.before.clone());
            // Anki's redo puts the cutoff from before the answer back too (undo.rs:70).
            after.learning_cutoff = now.learning_cutoff;
            for answer in &mut after.answered {
                answer.at = now.learning_cutoff;
            }
            saved.after = Some(after);
            // `push_intraday_learning` (learning.rs:133-136): first, wherever it was.
            let learning = &mut now.intraday_learning;
            if let Some(at) = learning.iter().position(|e| e.id == saved.card)
                && let Some(entry) = learning.remove(at)
            {
                learning.push_front(entry);
            }
        } else if let Some(after) = saved.after.take() {
            *now = after;
        } else {
            return false;
        }
        now.missing_answered = missing;
        // The load balancer is built again from the cards as they are now (ANALYSIS §7).
        now.scheduler_slot = SchedulerSlot::default();
        true
    }

    pub(crate) fn get_queued_cards_inner(
        &mut self,
        scope: StudyScope,
        fetch_limit: u32,
        intraday_learning_only: bool,
    ) -> Result<QueuedCards> {
        // Missing answered cards met by the counts or the top check: they rebuilt the queues;
        // each fetch of the same session reports one, oldest first (A-QUEUE-MISSING-CARD). Taken
        // before any rebuild here, which would carry them anyway. A fetch for another deck or
        // scope does not report them, and its rebuild drops them (NOT-AT-TOP-FOLLOW-2).
        let deck = self.session_deck(scope)?;
        if let Some(queues) = self.state.card_queues.as_mut()
            && queues.selected_deck == deck
            && let Some(id) = queues.missing_answered.pop_front()
        {
            return Err(missing_card(id));
        }
        self.ensure_queues(deck)?;
        if let Some(missing) = self.sync_answered_entries()? {
            // The sync left the queues cleared: the next fetch rebuilds them. Nothing was kept
            // (the fetch reports kept ids above, before syncing), so this is the one just found.
            if let Some(&id) = missing.front() {
                return Err(missing_card(id));
            }
        }
        self.refresh_session_counts()?;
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
        // From the card's place in the queues, never from its place in this fetch
        // (CCR-STUDY-ANSWERABLE).
        let answerable: Vec<bool> = order
            .iter()
            .map(|&(id, _, _)| queues.answerable(id))
            .collect();
        let counts = queues.counts;

        let mut cards = Vec::with_capacity(order.len());
        for ((id, kind, entry_mtime), answerable) in order.into_iter().zip(answerable) {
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
                answerable,
            });
        }
        Ok(QueuedCards { cards, counts })
    }

    pub(crate) fn queue_counts_inner(&mut self, scope: StudyScope) -> Result<QueueCounts> {
        let deck = self.session_deck(scope)?;
        self.ensure_queues(deck)?;
        // Anki's counts never fail (its answer pops the entry with the card in hand,
        // mod.rs:216-229): a missing answered card rebuilds the queues, and only the next fetch
        // reports it (A-QUEUE-MISSING-CARD).
        self.sync_or_rebuild()?;
        self.refresh_session_counts()?;
        Ok(self
            .state
            .card_queues
            .as_ref()
            .map(|q| q.counts)
            .unwrap_or_default())
    }

    /// The built queues for the current session, if any, without rebuilding — the hook for
    /// scheduler-owned session state (`CardQueues::scheduler_slot`, e.g. the load balancer).
    pub(crate) fn session_queues_mut(&mut self) -> Option<&mut CardQueues> {
        self.state.card_queues.as_mut()
    }
}

#[cfg(test)]
#[path = "session_tests.rs"]
mod tests;
