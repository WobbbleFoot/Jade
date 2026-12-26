//! Applying an answer (ANALYSIS §6.6 RULE).
//!
//! Owner: scheduler (P03.07). Contract: master.
//!
//! Port of Anki's `scheduler/answering/*.rs`: the card's current state is recomputed and must
//! match the answer, the chosen state is written into the card row, then one revlog row, the
//! deck's "studied today" counters, sibling burying and the leech tag — all in one
//! "Answer Card" op.

use serde::{Deserialize, Serialize};

use crate::cards::{Card, CardQueue, CardType, FsrsMemoryState};
use crate::collection::Collection;
use crate::deckconfig::{DeckConfigInner, LeechAction};
use crate::decks::StudiedDelta;
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId, NoteId, RevlogId, Usn};
use crate::ops::{Op, OpOutput};
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::scheduler::fsrs::model::difficulty_revlog_factor;
use crate::scheduler::fuzz::{fuzz_seed, learning_ivl_with_fuzz};
use crate::scheduler::states::card_state::current_state;
use crate::scheduler::states::interval_kind::IntervalKind;
use crate::scheduler::states::{
    CardState, FilteredState, LearnState, NewState, NormalState, PreviewState, Rating,
    RelearnState, ReviewState,
};
use crate::scheduler::timing::SchedTimingToday;
use crate::tags::LEECH_TAG;
use crate::time::TimestampMillis;

/// An answer as chosen in the reviewer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CardAnswer {
    pub card_id: CardId,
    /// Must still match the card (else `Conflict`).
    pub current_state: CardState,
    /// The chosen outcome from `SchedulingStates`.
    pub new_state: CardState,
    pub rating: Rating,
    pub answered_at: TimestampMillis,
    pub milliseconds_taken: u32,
    /// Custom scheduling data to persist in `cards.data.cd` (P14.02).
    pub custom_data: Option<String>,
}

/// What the reviewer needs to know after an answer (CCR-12).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AnswerResult {
    /// This answer made the card a leech (ANALYSIS §6.4): the note was tagged `leech` and, with
    /// the Suspend action, the card suspended. Drives the reviewer's leech toast.
    pub leeched: bool,
}

impl Collection {
    /// Writes the card, appends revlog, updates deck counters, handles leeches and sibling
    /// burying; one undoable "Answer Card" op.
    ///
    /// While study queues exist, a card that is neither in intraday learning nor at the head of
    /// the main queue (below the head, or not queued at all) is refused before anything is
    /// written (InvalidInput "not at top of queue", Anki `pop_entry`, A-ANSWER-NOT-QUEUED). The
    /// study queues learn of the answer only once the op has committed (Anki
    /// `update_queues_after_answering_card`, queue/mod.rs:216-229), so a failed answer leaves
    /// them alone. Never call it inside another op (debug builds assert it): the queues would
    /// record an answer the enclosing op could still roll back. A future Grade Now (Anki
    /// reviews.rs:185-202) answers inside its own op through the inner answer path and never
    /// goes through `check_answer_at_top` or `record_committed_answer`, as Anki answers with
    /// `from_queue = false` (answering/mod.rs:378-389).
    pub fn answer_card(&mut self, answer: &CardAnswer) -> Result<OpOutput<AnswerResult>> {
        debug_assert!(
            self.storage.db().is_autocommit(),
            "answer_card must not run inside an open transaction"
        );
        self.check_answer_at_top(answer.card_id)?;
        let queues = self.queues_before_answer(answer.card_id);
        let out = self.transact(Op::AnswerCard, |col| col.answer_card_inner(answer))?;
        let (output, buried) = out.output;
        // Anki answering/mod.rs:379-389: a finished preview is not requeued.
        let finished_preview = matches!(
            answer.new_state,
            CardState::Filtered(FilteredState::Preview(PreviewState { finished: true, .. }))
        );
        self.record_committed_answer(answer.card_id, finished_preview, &buried);
        self.state.undo.keep_answer_queues(queues);
        Ok(OpOutput {
            output,
            changes: out.changes,
            op: out.op,
            undo_step: out.undo_step,
        })
    }
}

impl Collection {
    /// Anki's `answer_card_inner`. Also returns the siblings it buried.
    fn answer_card_inner(&mut self, answer: &CardAnswer) -> Result<(AnswerResult, Vec<CardId>)> {
        let original = self
            .get_card(answer.card_id)?
            .ok_or_else(|| AppError::not_found(format!("card {} not found", answer.card_id)))?;
        let timing = self.timing_today()?;
        let inputs = self.card_scheduling_inputs(&original)?;
        let config = &inputs.config.inner;
        let current = current_state(&original, &timing, &inputs.state_context(&original));

        // Learning time keeps running while the question is shown, so only `elapsed_secs` may
        // differ (Anki `set_elapsed_secs_equal`). Anything else means the card changed.
        let mut claimed = answer.current_state;
        if let (Some(now), Some(then)) = (current.learn_state(), claimed.learn_state_mut()) {
            then.elapsed_secs = now.elapsed_secs;
        }
        if current != claimed {
            return Err(AppError::conflict(format!(
                "card {} was modified: {current:?} != {:?}",
                answer.card_id, answer.current_state
            )));
        }

        let taken_millis = answer
            .milliseconds_taken
            .min(config.cap_answer_time_to_secs.saturating_mul(1000));
        let mut updater = CardStateUpdater {
            card: original.clone(),
            timing,
            // Card id + reps before this answer; `current_state` replays it with `reps − 1`.
            fuzz_seed: fuzz_seed(original.id, original.reps, inputs.fuzz_mode),
            leech_suspends: config.leech_action == LeechAction::Suspend,
        };
        let revlog = updater.apply_study_state(current, answer.new_state)?;
        let mut card = updater.card;
        let previewing = matches!(current, CardState::Filtered(FilteredState::Preview(_)));
        if !previewing {
            card.data.last_review_time = Some(answer.answered_at.as_secs());
        }
        // ANALYSIS §8.3: under FSRS the card keeps `dr` and `decay` next to `s`/`d`, and the
        // revlog `factor` holds the new difficulty scaled to 100–1100.
        let fsrs_factor = match (inputs.fsrs, card.data.memory_state()) {
            (Some(fsrs), Some(memory)) if !previewing => {
                // Rounded as Anki stores them (rslib/src/storage/card/data.rs:93-112), so the
                // card in memory equals the one read back.
                card.data.fsrs_desired_retention = Some(round_to_places(fsrs.desired_retention, 2));
                card.data.fsrs_decay = Some(round_to_places(fsrs.decay, 3));
                Some(difficulty_revlog_factor(memory.difficulty))
            }
            _ => None,
        };
        if let Some(data) = &answer.custom_data {
            validate_custom_data(data)?;
            card.data.custom_data = (!data.is_empty()).then(|| data.clone());
        }

        let mut entry = revlog.into_entry(answer, taken_millis);
        if let Some(factor) = fsrs_factor {
            entry.ease_factor = factor;
        }
        self.add_revlog_entry(&mut entry)?;
        // The deck the card was studied in (Anki `updater.deck`); CCR-2 adds the ancestors.
        self.update_deck_studied_counts(
            original.deck_id,
            timing.days_elapsed,
            StudiedDelta {
                new: i32::from(original.queue == CardQueue::New),
                // Interday learning uses the review limit (ANALYSIS §9.1; Anki :432).
                review: i32::from(matches!(
                    original.queue,
                    CardQueue::Review | CardQueue::DayLearn
                )),
                learning: 0,
                millis: i32::try_from(taken_millis).unwrap_or(i32::MAX),
            },
        )?;
        let buried = self.bury_siblings(&original, config)?;
        self.update_card(&card)?;
        // Anki keeps the session load balancer current after each answer (P04.05).
        self.update_load_balancer_after_answer(&card)?;
        // The study queues are told in `answer_card`, after the commit.
        let leeched = answer.new_state.leeched();
        if leeched {
            self.add_leech_tag(card.note_id)?;
        }
        // No `study_queues` mark, even with siblings buried or a leech suspended: an answer never
        // rebuilds the queues (Anki `scheduler/queue/mod.rs:210-214`). A rebuild would mix the
        // remaining new cards and reviews afresh and push the new ones back (QUEUE-ORDER).
        Ok((AnswerResult { leeched }, buried))
    }

    /// Buries (queue −2) the note's other new / review / interday-learning cards as the
    /// preset's bury options say (ANALYSIS §10), except those in queues gathered before the
    /// queue `card` was answered from: they are still to be shown today (Anki
    /// `exclude_earlier_gathered_queues`, scheduler/bury_and_suspend.rs:146-165). Returns the
    /// buried cards.
    fn bury_siblings(&mut self, card: &Card, config: &DeckConfigInner) -> Result<Vec<CardId>> {
        let answered = gather_order(card.queue);
        let bury_new = config.bury_new;
        let bury_reviews = config.bury_reviews && answered <= gather_order(CardQueue::Review);
        let bury_interday_learning =
            config.bury_interday_learning && answered <= gather_order(CardQueue::DayLearn);
        if !(bury_new || bury_reviews || bury_interday_learning) {
            return Ok(Vec::new());
        }
        let mut buried = Vec::new();
        for mut sibling in self.get_cards_of_note(card.note_id)? {
            let bury = sibling.id != card.id
                && match sibling.queue {
                    CardQueue::New => bury_new,
                    CardQueue::Review => bury_reviews,
                    CardQueue::DayLearn => bury_interday_learning,
                    _ => false,
                };
            if bury {
                sibling.queue = CardQueue::SchedBuried;
                self.update_card(&sibling)?;
                buried.push(sibling.id);
            }
        }
        Ok(buried)
    }

    /// Adds the `leech` tag to the note (ANALYSIS §6.4); the registry's spelling wins and the
    /// tags stay canonical (sorted, unicase-unique).
    fn add_leech_tag(&mut self, note_id: NoteId) -> Result<()> {
        let mut note = self
            .get_note(note_id)?
            .ok_or_else(|| AppError::not_found(format!("note {note_id} not found")))?;
        if note
            .tags
            .iter()
            .any(|tag| tag.eq_ignore_ascii_case(LEECH_TAG))
        {
            return Ok(());
        }
        let mut tags = note.tags.clone();
        tags.push(LEECH_TAG.to_owned());
        note.tags = self.register_tags(&tags)?;
        note.mtime = self.now_secs();
        note.usn = Usn::PENDING;
        self.update_note_only(&note)
    }
}

/// The order the queue builder gathers in (Anki `CardQueue::gather_ord`, ANALYSIS §9.1).
fn gather_order(queue: CardQueue) -> u8 {
    match queue {
        CardQueue::Learn | CardQueue::PreviewRepeat => 0,
        CardQueue::DayLearn => 1,
        CardQueue::Review => 2,
        CardQueue::New => 3,
        // Not gathered.
        CardQueue::Suspended | CardQueue::SchedBuried | CardQueue::UserBuried => u8::MAX,
    }
}

/// Anki `validate_custom_data`: empty, or a JSON object whose keys have at most 8 bytes and
/// whose text has at most 100 bytes.
fn validate_custom_data(data: &str) -> Result<()> {
    if data.is_empty() {
        return Ok(());
    }
    let map: serde_json::Map<String, serde_json::Value> = serde_json::from_str(data)
        .map_err(|_| AppError::invalid_input("custom data is not a JSON object"))?;
    if map.keys().any(|key| key.len() > 8) {
        return Err(AppError::invalid_input(
            "custom data keys must be at most 8 bytes",
        ));
    }
    if data.len() > 100 {
        return Err(AppError::invalid_input(
            "custom data must be at most 100 bytes",
        ));
    }
    Ok(())
}

/// The revlog row of an answer before its id, button and time are known.
struct RevlogPartial {
    interval: IntervalKind,
    last_interval: IntervalKind,
    /// Ease after answering (0 for new, learning and preview answers).
    ease_factor: f32,
    kind: RevlogReviewKind,
}

impl RevlogPartial {
    /// Anki `RevlogEntryPartial::new`: both intervals use the study-day conversion; the kind
    /// comes from the state *before* the answer (ANALYSIS §3.4).
    fn new(from: CardState, to: CardState, ease_factor: f32, secs_until_rollover: u32) -> Self {
        Self {
            interval: to.interval_kind().maybe_as_days(secs_until_rollover),
            last_interval: from.interval_kind().maybe_as_days(secs_until_rollover),
            ease_factor,
            kind: from.revlog_kind(),
        }
    }

    /// SM-2 entry; under FSRS the caller replaces `factor` with the scaled difficulty.
    fn into_entry(self, answer: &CardAnswer, taken_millis: u32) -> RevlogEntry {
        RevlogEntry {
            id: RevlogId(answer.answered_at.0),
            card_id: answer.card_id,
            usn: Usn::PENDING,
            button_chosen: answer.rating as u8,
            interval: self.interval.as_revlog_interval(),
            last_interval: self.last_interval.as_revlog_interval(),
            ease_factor: permille(self.ease_factor).into(),
            taken_millis,
            review_kind: self.kind,
        }
    }
}

/// Ease ×1000, rounded. `as` saturates; eases are small positive numbers.
fn permille(ease_factor: f32) -> u16 {
    (ease_factor * 1000.0).round() as u16
}

pub(crate) fn saturating_i32(value: i64) -> i32 {
    i32::try_from(value).unwrap_or(if value < 0 { i32::MIN } else { i32::MAX })
}

/// Anki's `CardStateUpdater`: writes a chosen state into the card row (ANALYSIS §6.6).
struct CardStateUpdater {
    card: Card,
    timing: SchedTimingToday,
    /// Seed of this answer's learning-step fuzz.
    fuzz_seed: Option<u64>,
    leech_suspends: bool,
}

impl CardStateUpdater {
    fn secs_until_rollover(&self) -> u32 {
        self.timing.secs_until_rollover()
    }

    fn apply_study_state(&mut self, current: CardState, next: CardState) -> Result<RevlogPartial> {
        match next {
            CardState::Normal(next) => Ok(self.apply_normal_study_state(current, next)),
            CardState::Filtered(FilteredState::Rescheduling(next)) => {
                Ok(self.apply_normal_study_state(current, next.original_state))
            }
            CardState::Filtered(FilteredState::Preview(next)) => {
                self.apply_preview_state(current, next)
            }
        }
    }

    /// A counted answer: reps + 1; a filtered deck's original due is dropped (review and new
    /// states also return the card home; (re)learning cards stay until they graduate).
    fn apply_normal_study_state(&mut self, current: CardState, next: NormalState) -> RevlogPartial {
        self.card.reps = self.card.reps.saturating_add(1);
        self.card.original_due = 0;
        let revlog = match next {
            NormalState::New(next) => self.apply_new_state(current, next),
            NormalState::Learning(next) => self.apply_learning_state(current, next),
            NormalState::Review(next) => self.apply_review_state(current, next),
            NormalState::Relearning(next) => self.apply_relearning_state(current, next),
        };
        if next.leeched() && self.leech_suspends {
            self.card.queue = CardQueue::Suspended;
        }
        revlog
    }

    fn apply_new_state(&mut self, current: CardState, next: NewState) -> RevlogPartial {
        remove_from_filtered_deck_before_reschedule(&mut self.card);
        self.card.ctype = CardType::New;
        self.card.queue = CardQueue::New;
        self.card.due = super::manual::position_as_due(next.position);
        let to = CardState::Normal(NormalState::New(next));
        RevlogPartial::new(current, to, 0.0, self.secs_until_rollover())
    }

    fn apply_learning_state(&mut self, current: CardState, next: LearnState) -> RevlogPartial {
        self.card.remaining_steps = next.remaining_steps;
        self.card.ctype = CardType::Learn;
        if let Some(position) = current.new_position() {
            self.card.data.original_position = Some(position);
        }
        self.set_memory_state(next.memory_state);
        self.set_learning_due(next.interval_kind());
        let to = CardState::Normal(NormalState::Learning(next));
        RevlogPartial::new(current, to, 0.0, self.secs_until_rollover())
    }

    fn apply_review_state(&mut self, current: CardState, next: ReviewState) -> RevlogPartial {
        remove_from_filtered_deck_before_reschedule(&mut self.card);
        self.card.queue = CardQueue::Review;
        self.card.ctype = CardType::Review;
        self.card.interval = next.scheduled_days;
        self.card.due =
            saturating_i32(i64::from(self.timing.days_elapsed) + i64::from(next.scheduled_days));
        self.card.ease_factor = permille(next.ease_factor);
        self.card.lapses = next.lapses;
        self.card.remaining_steps = 0;
        if let Some(position) = current.new_position() {
            self.card.data.original_position = Some(position);
        }
        self.set_memory_state(next.memory_state);
        let to = CardState::Normal(NormalState::Review(next));
        RevlogPartial::new(current, to, next.ease_factor, self.secs_until_rollover())
    }

    fn apply_relearning_state(&mut self, current: CardState, next: RelearnState) -> RevlogPartial {
        self.card.interval = next.review.scheduled_days;
        self.card.remaining_steps = next.learning.remaining_steps;
        self.card.ctype = CardType::Relearn;
        self.card.lapses = next.review.lapses;
        self.card.ease_factor = permille(next.review.ease_factor);
        self.set_memory_state(next.learning.memory_state);
        self.set_learning_due(next.interval_kind());
        let to = CardState::Normal(NormalState::Relearning(next));
        RevlogPartial::new(
            current,
            to,
            next.review.ease_factor,
            self.secs_until_rollover(),
        )
    }

    /// Preview answers (filtered deck without rescheduling) leave scheduling and reps alone.
    /// Finished → back to the home deck with the original due and queue (ANALYSIS §18).
    fn apply_preview_state(
        &mut self,
        current: CardState,
        next: PreviewState,
    ) -> Result<RevlogPartial> {
        if self.card.original_deck_id.0 == 0 {
            return Err(AppError::invalid_input(format!(
                "card {} is not in a filtered deck",
                self.card.id
            )));
        }
        if next.finished {
            remove_from_filtered_deck_restoring_queue(&mut self.card);
        } else {
            self.card.queue = CardQueue::PreviewRepeat;
            self.card.due = self.fuzzed_next_learning_timestamp(next.scheduled_secs);
        }
        let to = CardState::Filtered(FilteredState::Preview(next));
        Ok(RevlogPartial::new(
            current,
            to,
            0.0,
            self.secs_until_rollover(),
        ))
    }

    /// Intraday step → queue 1 with due = now + fuzzed secs; a step reaching the rollover →
    /// queue 3 with a day number (ANALYSIS §4, §6.6).
    fn set_learning_due(&mut self, interval: IntervalKind) {
        match interval.maybe_as_days(self.secs_until_rollover()) {
            IntervalKind::InSecs(secs) => {
                self.card.queue = CardQueue::Learn;
                self.card.due = self.fuzzed_next_learning_timestamp(secs);
            }
            IntervalKind::InDays(days) => {
                self.card.queue = CardQueue::DayLearn;
                self.card.due =
                    saturating_i32(i64::from(self.timing.days_elapsed) + i64::from(days));
            }
        }
    }

    fn fuzzed_next_learning_timestamp(&self, secs: u32) -> i32 {
        let delay = learning_ivl_with_fuzz(self.fuzz_seed, secs);
        saturating_i32(self.timing.now.0.saturating_add(i64::from(delay)))
    }

    fn set_memory_state(&mut self, memory_state: Option<FsrsMemoryState>) {
        // Anki stores `s` to 4 and `d` to 3 decimal places (parity fixture P05.06a).
        self.card.data.fsrs_stability = memory_state.map(|m| round_to_places(m.stability, 4));
        self.card.data.fsrs_difficulty = memory_state.map(|m| round_to_places(m.difficulty, 3));
    }
}

pub(crate) use crate::cards::round_to_places;

/// Anki `remove_from_filtered_deck_before_reschedule`: home deck back, original due dropped
/// (the caller writes a new due).
pub(crate) fn remove_from_filtered_deck_before_reschedule(card: &mut Card) {
    if card.original_deck_id.0 != 0 {
        card.deck_id = card.original_deck_id;
        card.original_deck_id = DeckId(0);
        card.original_due = 0;
    }
}

/// Anki `remove_from_filtered_deck_restoring_queue`: home deck and original due back; a card
/// that isn't suspended or buried gets the queue implied by its type (ANALYSIS §10).
pub(crate) fn remove_from_filtered_deck_restoring_queue(card: &mut Card) {
    if card.original_deck_id.0 == 0 {
        return;
    }
    card.deck_id = card.original_deck_id;
    card.original_deck_id = DeckId(0);
    if card.original_due != 0 {
        card.due = card.original_due;
        card.original_due = 0;
    }
    if (card.queue as i8) >= 0 {
        card.restore_queue_from_type();
    }
}

impl NormalState {
    /// Revlog `type` of an answer given in this state (ANALYSIS §3.4).
    fn revlog_kind(self) -> RevlogReviewKind {
        match self {
            NormalState::New(_) | NormalState::Learning(_) => RevlogReviewKind::Learning,
            NormalState::Review(state) => state.revlog_kind(),
            NormalState::Relearning(_) => RevlogReviewKind::Relearning,
        }
    }

    fn leeched(self) -> bool {
        match self {
            NormalState::Review(state) => state.leeched,
            NormalState::Relearning(state) => state.review.leeched,
            NormalState::New(_) | NormalState::Learning(_) => false,
        }
    }
}

impl CardState {
    /// Revlog `type`; previews are logged as filtered ("cram") reviews.
    fn revlog_kind(self) -> RevlogReviewKind {
        match self.normal_state() {
            Some(state) => state.revlog_kind(),
            None => RevlogReviewKind::Filtered,
        }
    }

    fn leeched(self) -> bool {
        self.normal_state().is_some_and(NormalState::leeched)
    }

    /// The new-queue position while the card is still new.
    fn new_position(self) -> Option<u32> {
        match self.normal_state()? {
            NormalState::New(state) => Some(state.position),
            _ => None,
        }
    }

    fn learn_state(mut self) -> Option<LearnState> {
        self.learn_state_mut().copied()
    }

    fn learn_state_mut(&mut self) -> Option<&mut LearnState> {
        match self.normal_state_mut()? {
            NormalState::Learning(state) => Some(state),
            NormalState::Relearning(state) => Some(&mut state.learning),
            NormalState::New(_) | NormalState::Review(_) => None,
        }
    }

    /// The normal state, unwrapping a rescheduling filter; `None` for previews.
    fn normal_state(mut self) -> Option<NormalState> {
        self.normal_state_mut().copied()
    }

    fn normal_state_mut(&mut self) -> Option<&mut NormalState> {
        match self {
            CardState::Normal(state) => Some(state),
            CardState::Filtered(FilteredState::Rescheduling(state)) => {
                Some(&mut state.original_state)
            }
            CardState::Filtered(FilteredState::Preview(_)) => None,
        }
    }
}

// Keep tests last: the public-API snapshot stops reading a file at its first test attribute.
#[cfg(test)]
mod tests;
