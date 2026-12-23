//! Revlog → FSRS items and memory states (P04.02). ANALYSIS §8.3 (RULE).

use super::*;
use crate::cards::CardQueue;
use crate::config::BoolKey;
use crate::error::AppErrorKind;
use crate::ids::DeckConfigId;
use crate::ids::{CardId, DeckId, RevlogId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::progress::CancellationToken;
use crate::progress::JobContext;
use crate::scheduler::answering::round_to_places;
use crate::scheduler::fsrs::FsrsScope;
use crate::scheduler::states::{CardState, NormalState};
use crate::time::FixedClock;

const DAY: i64 = 86_400;
/// Next rollover: day 100 (seconds); entries are placed relative to it.
const NEXT_DAY_AT: TimestampSecs = TimestampSecs(100 * DAY);

/// An entry in the study day that ends `days_ago` days before the next rollover: one hour into
/// that day, plus `secs`.
fn entry(days_ago: i64, secs: i64, button: u8, kind: RevlogReviewKind, ivl: i32) -> RevlogEntry {
    RevlogEntry {
        id: RevlogId((NEXT_DAY_AT.0 - (days_ago + 1) * DAY + 3_600 + secs) * 1000),
        button_chosen: button,
        interval: ivl,
        ease_factor: 2500,
        review_kind: kind,
        ..RevlogEntry::default()
    }
}

fn learn(days_ago: i64, secs: i64, button: u8, ivl: i32) -> RevlogEntry {
    entry(days_ago, secs, button, RevlogReviewKind::Learning, ivl)
}

fn review(days_ago: i64, button: u8, ivl: i32) -> RevlogEntry {
    entry(days_ago, 0, button, RevlogReviewKind::Review, ivl)
}

fn reset(days_ago: i64) -> RevlogEntry {
    RevlogEntry {
        ease_factor: 0,
        ..entry(days_ago, 0, 0, RevlogReviewKind::Manual, 0)
    }
}

fn ratings(item: &FSRSItem) -> Vec<(u32, u32)> {
    item.reviews.iter().map(|r| (r.rating, r.delta_t)).collect()
}

fn last(entries: &[RevlogEntry]) -> (Vec<(u32, u32)>, bool) {
    let r = reviews_for_fsrs(entries, NEXT_DAY_AT, false, 0).unwrap();
    (ratings(r.items.last().unwrap()), r.revlogs_complete)
}

/// ANALYSIS §8.3: same-day learning steps get `delta_t = 0`; later reviews count whole days.
#[test]
fn learning_steps_on_the_same_day_have_zero_delta() {
    let entries = [
        learn(10, 0, 3, -60),
        learn(10, 60, 3, -600),
        learn(10, 700, 3, 1),
        review(9, 3, 3),
        review(6, 4, 10),
    ];
    let r = reviews_for_fsrs(&entries, NEXT_DAY_AT, false, 0).unwrap();
    assert!(r.revlogs_complete);
    // Outside training Anki builds only the whole history (rslib fsrs/params.rs:528-543).
    assert_eq!(r.items.len(), 1);
    assert_eq!(
        ratings(&r.items[0]),
        vec![(3, 0), (3, 0), (3, 0), (3, 1), (4, 3)]
    );
}

/// The next rollover for `daily_reviews`, late enough that no id is negative.
const LATE: TimestampSecs = TimestampSecs(NEXT_DAY_AT.0 + 10_000 * DAY);

/// A card learnt `days` days before `LATE` and answered Good every day since.
fn daily_reviews(days: i64) -> Vec<RevlogEntry> {
    let mut entries = vec![learn(days, 0, 1, 1)];
    entries.extend((0..days).rev().map(|ago| review(ago, 3, 1)));
    for e in &mut entries {
        e.id.0 += (LATE.0 - NEXT_DAY_AT.0) * 1000;
    }
    entries
}

/// ANALYSIS §8.3 (FSRS-MEMORY): what a card's state needs grows with its history, not with the
/// square of it.
#[test]
fn a_long_history_is_held_once() {
    let entries = daily_reviews(5_000);
    let r = reviews_for_fsrs(&entries, LATE, false, 0).unwrap();
    let held: usize = r.items.iter().map(|i| i.reviews.len()).sum();
    assert_eq!(held, entries.len());
    assert_eq!(r.items.last().unwrap().reviews.len(), entries.len());
}

/// ANALYSIS §8.3 (FSRS-MEMORY): training holds a bounded copy per review. An item over the bound
/// keeps what the trainer reads of it (its first long-term review, its last review, its place in
/// the set) and stays over the 256 reviews from which the trainer leaves it out
/// (fsrs-6.6.2 training.rs:192, :366).
#[test]
fn training_items_of_a_long_history_are_bounded() {
    let entries = daily_reviews(2_000);
    let r = reviews_for_fsrs(&entries, LATE, true, 0).unwrap();
    assert_eq!(r.items.len(), entries.len() - 1, "one item per later day");
    for (i, item) in r.items.iter().enumerate() {
        assert_eq!(item.reviews.len(), (i + 2).min(512));
        assert_eq!(item.reviews[0].rating, 1);
        assert_eq!(item.reviews[1].delta_t, 1);
    }
    let last = r.items.last().unwrap().reviews.last().unwrap();
    assert_eq!((last.rating, last.delta_t), (3, 1));
    assert_eq!(r.item_times.last(), Some(&entries.last().unwrap().id.0));
}

/// ANALYSIS §8.3: cram reviews (filtered, no rescheduling: ease 0) are dropped; filtered reviews
/// that reschedule are kept.
#[test]
fn cram_filtered_reviews_are_excluded() {
    let cram = RevlogEntry {
        ease_factor: 0,
        ..entry(8, 0, 1, RevlogReviewKind::Filtered, -600)
    };
    let rescheduling = entry(7, 0, 3, RevlogReviewKind::Filtered, 4);
    let entries = [learn(10, 0, 3, 1), review(9, 3, 3), cram, rescheduling];
    assert_eq!(last(&entries), (vec![(3, 0), (3, 1), (3, 2)], true));
}

/// ANALYSIS §8.3: a Forget/reset discards earlier history once the card is learnt again.
#[test]
fn reset_drops_earlier_history() {
    let entries = [
        learn(30, 0, 3, 1),
        review(29, 1, -600),
        reset(20),
        learn(10, 0, 4, 4),
        review(6, 3, 9),
    ];
    assert_eq!(last(&entries), (vec![(4, 0), (3, 4)], true));
}

/// ANALYSIS §8.3: graded after a reset without a learning step → incomplete history starting at
/// the first interday graded review; never graded since the reset → nothing.
#[test]
fn reset_without_relearning_is_incomplete_or_empty() {
    let graded = [
        learn(30, 0, 3, 1),
        reset(20),
        review(10, 3, 5),
        review(5, 3, 12),
    ];
    assert_eq!(last(&graded), (vec![(3, 0), (3, 5)], false));
    let ungraded = [learn(30, 0, 3, 1), review(25, 3, 5), reset(20)];
    assert_eq!(reviews_for_fsrs(&ungraded, NEXT_DAY_AT, false, 0), None);
}

/// ANALYSIS §8.3: set-due-date (Manual with ease) and Rescheduled entries are skipped but do not
/// cut the history.
#[test]
fn manual_and_rescheduled_entries_are_skipped() {
    let set_due = entry(8, 0, 0, RevlogReviewKind::Manual, 20);
    let rescheduled = entry(7, 0, 0, RevlogReviewKind::Rescheduled, 15);
    let entries = [
        learn(10, 0, 3, 1),
        review(9, 3, 3),
        set_due,
        rescheduled,
        review(5, 2, 6),
    ];
    assert_eq!(last(&entries), (vec![(3, 0), (3, 1), (2, 4)], true));
}

/// ANALYSIS §8.3: `ignore_revlogs_before_date` — learning before the cutoff makes the history
/// incomplete when reviewing and drops the card when training.
#[test]
fn cutoff_before_learning() {
    let entries = [learn(10, 0, 3, 1), review(9, 3, 3), review(6, 3, 8)];
    // Between the learning step (day −10) and the first review (day −9).
    let cutoff = (NEXT_DAY_AT.0 - 10 * DAY) * 1000;
    let r = reviews_for_fsrs(&entries, NEXT_DAY_AT, false, cutoff).unwrap();
    assert!(!r.revlogs_complete);
    assert_eq!(ratings(r.items.last().unwrap()), vec![(3, 0), (3, 3)]);
    assert_eq!(reviews_for_fsrs(&entries, NEXT_DAY_AT, true, cutoff), None);
}

/// ANALYSIS §8.3 (optimizer input): the first review yields no item, same-day last reviews
/// yield none, and incomplete histories are dropped.
#[test]
fn training_items() {
    let entries = [
        learn(10, 0, 3, -600),
        learn(10, 600, 3, 1),
        review(9, 3, 3),
        review(6, 3, 8),
    ];
    let r = reviews_for_fsrs(&entries, NEXT_DAY_AT, true, 0).unwrap();
    let lens: Vec<usize> = r.items.iter().map(|i| i.reviews.len()).collect();
    assert_eq!(lens, vec![3, 4]);
    let incomplete = [review(9, 3, 3), review(6, 3, 8)];
    assert_eq!(reviews_for_fsrs(&incomplete, NEXT_DAY_AT, true, 0), None);
}

/// ANALYSIS §8.3: an incomplete history starts from `memory_state_from_sm2(first review)`, and
/// that first review is not replayed.
#[test]
fn incomplete_history_starts_from_sm2() {
    let fsrs = Fsrs::new(&[]).unwrap();
    let entries = [review(20, 3, 10), review(10, 3, 25)];
    let item = single_card_revlog_to_item(&fsrs, &entries, NEXT_DAY_AT, 0.9, 0)
        .unwrap()
        .unwrap();
    let start = fsrs.memory_state_from_sm2(2.5, 10.0, 0.9).unwrap();
    assert_eq!(item.starting_state, Some(start));
    assert_eq!(ratings(&item.item), vec![(3, 10)]);
    let complete = [learn(20, 0, 3, 1), review(19, 3, 3)];
    let item = single_card_revlog_to_item(&fsrs, &complete, NEXT_DAY_AT, 0.9, 0)
        .unwrap()
        .unwrap();
    assert_eq!(item.starting_state, None);
    assert_eq!(item.item.reviews.len(), 2);
}

// ---- Collection ----

const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    col
}

/// A Basic note with one card in deck 1 (search needs the note).
fn add_card(col: &mut Collection, ctype: CardType, queue: CardQueue) -> Card {
    let mut nt = Notetype {
        name: "Basic".into(),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    let mut note = Note {
        notetype_id: nt.id,
        fields: vec!["front".into(), "back".into()],
        ..Note::default()
    };
    let review = ctype == CardType::Review;
    let mut card = Card {
        deck_id: DeckId(1),
        ctype,
        queue,
        interval: if review { 10 } else { 0 },
        ease_factor: if review { 2500 } else { 0 },
        ..Default::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        card.note_id = note.id;
        col.add_card(&mut card)
    })
    .unwrap();
    card
}

fn stored(col: &Collection, id: CardId) -> Card {
    col.get_card(id).unwrap().unwrap()
}

/// ANALYSIS §8.3 SM-2 → FSRS: a review card with no history gets its state from ease and
/// interval; a new card has none; FSRS off → none.
#[test]
fn memory_state_for_card_falls_back_to_sm2() {
    let mut col = col();
    let card = add_card(&mut col, CardType::Review, CardQueue::Review);
    let fsrs = Fsrs::new(&[]).unwrap();
    let expected = fsrs.memory_state_from_sm2(2.5, 10.0, 0.9).unwrap();
    assert_eq!(col.memory_state_for_card(&card).unwrap(), Some(expected));
    let new = add_card(&mut col, CardType::New, CardQueue::New);
    assert_eq!(col.memory_state_for_card(&new).unwrap(), None);
    // A review card with interval 0 is a new card given a due date (Anki memory_state.rs:417).
    let mut unseen = card.clone();
    unseen.interval = 0;
    assert_eq!(col.memory_state_for_card(&unseen).unwrap(), None);
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    assert_eq!(col.memory_state_for_card(&card).unwrap(), None);
}

/// ANALYSIS §8.3: a card reaching FSRS without a state is scheduled from the derived state
/// (P04.01 decision 7 replaced).
#[test]
fn scheduling_uses_the_derived_state() {
    let mut col = col();
    let card = add_card(&mut col, CardType::Review, CardQueue::Review);
    let derived = col.memory_state_for_card(&card).unwrap().unwrap();
    let states = col.get_scheduling_states(card.id).unwrap();
    let CardState::Normal(NormalState::Review(good)) = states.good else {
        panic!("good should stay in review: {:?}", states.good);
    };
    let fsrs = Fsrs::new(&[]).unwrap();
    let days =
        u32::try_from((col.timing_today().unwrap().next_day_at.0 - NOW).max(0) / DAY).unwrap();
    let next = fsrs.next_states(Some(derived), 0.9, days).unwrap();
    assert_eq!(good.memory_state, Some(next.good.memory));
}

/// Gives the card a complete history: two learning steps, then a review (ids near `NOW`).
fn add_history(col: &mut Collection, card: CardId) {
    let day_start = col.timing_today().unwrap().next_day_at.0 - DAY;
    for (days_ago, secs, button, kind, ivl) in [
        (5, 0, 3, RevlogReviewKind::Learning, -600),
        (5, 600, 3, RevlogReviewKind::Learning, 1),
        (3, 0, 3, RevlogReviewKind::Review, 2),
    ] {
        let mut entry = RevlogEntry {
            id: RevlogId((day_start - days_ago * DAY + 3_600 + secs) * 1000),
            card_id: card,
            button_chosen: button,
            interval: ivl,
            ease_factor: 2500,
            review_kind: kind,
            ..RevlogEntry::default()
        };
        col.transact(Op::SkipUndo, |col| col.add_revlog_entry(&mut entry))
            .unwrap();
    }
}

/// ANALYSIS §8.3: recompute writes states (+ decay) for a preset's cards with a history,
/// leaves new cards and review cards WITHOUT revlog stateless (Anki 26.09.4: no SM-2 fallback
/// when storing states; scheduling derives one on the fly), and clears states when FSRS is off.
#[test]
fn recompute_memory_states_for_preset() {
    let mut col = col();
    let review = add_card(&mut col, CardType::Review, CardQueue::Review);
    add_history(&mut col, review.id);
    let no_history = add_card(&mut col, CardType::Review, CardQueue::Review);
    let new = add_card(&mut col, CardType::New, CardQueue::New);
    let out = col
        .recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 1);
    let card = stored(&col, review.id);
    assert!(card.data.memory_state().is_some());
    // Parity correction, not a weakening: Anki stores `decay` rounded to 3 places
    // (rslib/src/storage/card/data.rs:93-112); 26.09.4 probe: `"decay":0.154`.
    assert_eq!(
        card.data.fsrs_decay,
        Some(round_to_places(Fsrs::new(&[]).unwrap().decay(), 3))
    );
    assert_eq!(stored(&col, no_history.id).data.memory_state(), None);
    assert_eq!(stored(&col, new.id).data.memory_state(), None);

    col.set_bool(BoolKey::Fsrs, false).unwrap();
    // set_bool(Fsrs, false) only marks the recompute pending (A-HOOK-FSRS); the job clears.
    assert!(stored(&col, review.id).data.memory_state().is_some());
    let out = col.run_pending_fsrs_recompute(&JobContext::none()).unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(stored(&col, review.id).data.memory_state(), None);
    let out = col
        .recompute_memory_states(FsrsScope::Search(String::new()), &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 0);
    assert_eq!(stored(&col, review.id).data.memory_state(), None);
}

/// Anki's update stores `dr` (home deck's, else the preset's) wherever it stores `decay`
/// (rslib/src/scheduler/fsrs/memory_state.rs:139-154, :396-402), both rounded as written
/// (rslib/src/storage/card/data.rs:93-112); with FSRS off it clears state, `dr` and `decay`
/// (rslib/src/card/mod.rs:194-198). In memory equals in storage, so a second recompute
/// writes nothing.
#[test]
fn recompute_stores_dr_and_decay_rounded_and_is_idempotent() {
    let mut col = col();
    let mut config = col.get_deck_config(DeckConfigId(1)).unwrap().unwrap();
    config.inner.desired_retention = 0.873_456;
    col.update_deck_config(config).unwrap();
    let review = add_card(&mut col, CardType::Review, CardQueue::Review);
    add_history(&mut col, review.id);
    let out = col
        .recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 1);
    let data = stored(&col, review.id).data;
    assert_eq!(data.fsrs_desired_retention, Some(0.87));
    assert_eq!(data.fsrs_decay, Some(0.154));
    let again = col
        .recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &JobContext::none())
        .unwrap();
    assert_eq!(again.output, 0, "a second recompute writes no card");

    col.set_bool(BoolKey::Fsrs, false).unwrap();
    col.run_pending_fsrs_recompute(&JobContext::none()).unwrap();
    let data = stored(&col, review.id).data;
    assert_eq!(
        (
            data.memory_state(),
            data.fsrs_desired_retention,
            data.fsrs_decay
        ),
        (None, None, None)
    );
}

/// A Manual-only revlog row (no graded answers) for the card.
fn add_manual_only(col: &mut Collection, card: CardId) {
    let day_start = col.timing_today().unwrap().next_day_at.0 - DAY;
    let mut entry = RevlogEntry {
        id: RevlogId((day_start - 3 * DAY + 3_600) * 1000),
        card_id: card,
        button_chosen: 0,
        interval: 20,
        ease_factor: 2500,
        review_kind: RevlogReviewKind::Manual,
        ..RevlogEntry::default()
    };
    col.transact(Op::SkipUndo, |col| col.add_revlog_entry(&mut entry))
        .unwrap();
}

/// Anki 26.09.4 update_memory_state_for_itemless_cards (rslib scheduler/fsrs/memory_state.rs:
/// 284-300, closure :166-176): a non-new card whose revlog yields no FSRS item (Manual-only)
/// gets `dr` and `decay` but no state. Probe `.claude/tmp/SCHED-PLANS/p1.py`:
/// `{"dr":0.9,"decay":0.154}`.
#[test]
fn recompute_itemless_card_gets_dr_and_decay_without_state() {
    let mut col = col();
    let card = add_card(&mut col, CardType::Review, CardQueue::Review);
    add_manual_only(&mut col, card.id);
    let out = col
        .recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 1);
    let data = stored(&col, card.id).data;
    assert_eq!(data.memory_state(), None);
    assert_eq!(data.fsrs_desired_retention, Some(0.9));
    assert_eq!(data.fsrs_decay, Some(0.154));
    let again = col
        .recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &JobContext::none())
        .unwrap();
    assert_eq!(again.output, 0, "a second recompute writes no card");
}

/// Same Anki path (:284-300, partition :155-165): a non-new card with NO revlog rows is never
/// touched, so a stored `dr`/`decay` stays (p1.py `norev`: `{}` untouched).
#[test]
fn recompute_card_without_revlog_is_left_untouched() {
    let mut col = col();
    let card = add_card(&mut col, CardType::Review, CardQueue::Review);
    let mut stale = stored(&col, card.id);
    stale.data.fsrs_desired_retention = Some(0.8);
    stale.data.fsrs_decay = Some(0.2);
    col.transact(Op::SkipUndo, |col| col.update_card(&stale))
        .unwrap();
    let out = col
        .recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 0);
    let data = stored(&col, card.id).data;
    assert_eq!(data.fsrs_desired_retention, Some(0.8));
    assert_eq!(data.fsrs_decay, Some(0.2));
}

/// The itemless card's `dr` is the home deck's override, rounded to 2 places (:166-176).
#[test]
fn recompute_itemless_card_uses_deck_retention_rounded() {
    let mut col = col();
    let mut deck = col.get_deck(DeckId(1)).unwrap().unwrap();
    if let crate::decks::DeckKind::Normal(n) = &mut deck.kind {
        n.desired_retention = Some(0.8123);
    }
    col.update_deck(deck).unwrap();
    let card = add_card(&mut col, CardType::Review, CardQueue::Review);
    add_manual_only(&mut col, card.id);
    col.recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &JobContext::none())
        .unwrap();
    let data = stored(&col, card.id).data;
    assert_eq!(data.memory_state(), None);
    assert_eq!(data.fsrs_desired_retention, Some(0.81));
    assert_eq!(data.fsrs_decay, Some(0.154));
}

/// Long jobs observe cancellation; the transaction rolls back.
#[test]
fn recompute_memory_states_cancels() {
    let mut col = col();
    let card = add_card(&mut col, CardType::Review, CardQueue::Review);
    let token = CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    let err = col
        .recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &job)
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert_eq!(stored(&col, card.id).data.memory_state(), None);
}

/// ANALYSIS §8.3 (FSRS-MEMORY): a missing `lrt` is filled in with the last answer that isn't cram
/// (Anki time_of_last_review.sql), never with a preview made in a filtered deck since.
#[test]
fn recompute_takes_the_last_real_review_as_the_last_review_time() {
    let mut col = col();
    let card = add_card(&mut col, CardType::Review, CardQueue::Review);
    add_history(&mut col, card.id);
    let real = col.get_revlog_for_card(card.id).unwrap().last().unwrap().id;
    let mut cram = RevlogEntry {
        id: RevlogId((NOW - 60) * 1000),
        card_id: card.id,
        button_chosen: 3,
        ease_factor: 0,
        review_kind: RevlogReviewKind::Filtered,
        ..RevlogEntry::default()
    };
    col.transact(Op::SkipUndo, |col| col.add_revlog_entry(&mut cram))
        .unwrap();
    col.recompute_memory_states(FsrsScope::Preset(DeckConfigId(1)), &JobContext::none())
        .unwrap();
    assert_eq!(
        stored(&col, card.id).data.last_review_time,
        Some(TimestampSecs(real.0 / 1000))
    );
}

/// A deck on a preset of its own that `damage` was done to.
fn deck_on_damaged_preset(
    col: &mut Collection,
    damage: impl FnOnce(&mut DeckConfigInner),
) -> (DeckId, DeckConfigId) {
    let preset = col.add_deck_config("Damaged", None).unwrap().output;
    let mut config = col.get_deck_config(preset).unwrap().unwrap();
    damage(&mut config.inner);
    col.update_deck_config(config).unwrap();
    let deck_id = col.add_deck("Damaged").unwrap().output;
    let mut deck = col.get_deck(deck_id).unwrap().unwrap();
    if let crate::decks::DeckKind::Normal(n) = &mut deck.kind {
        n.config_id = preset;
    }
    col.update_deck(deck).unwrap();
    (deck_id, preset)
}

/// Gives the card a history with no learning step: its state starts from SM-2, so from the
/// preset's historical retention.
fn add_history_without_learning(col: &mut Collection, card: CardId) {
    let day_start = col.timing_today().unwrap().next_day_at.0 - DAY;
    for (days_ago, ivl) in [(12, 8), (4, 20)] {
        let mut entry = RevlogEntry {
            id: RevlogId((day_start - days_ago * DAY + 3_600) * 1000),
            card_id: card,
            button_chosen: 3,
            interval: ivl,
            ease_factor: 2500,
            review_kind: RevlogReviewKind::Review,
            ..RevlogEntry::default()
        };
        col.transact(Op::SkipUndo, |col| col.add_revlog_entry(&mut entry))
            .unwrap();
    }
}

/// The card has the state its history gives under the default preset.
fn assert_state_of_the_defaults(col: &Collection, id: CardId, what: &str) {
    let card = stored(col, id);
    let expected = col
        .compute_memory_state(&card, &DeckConfigInner::default(), &Fsrs::new(&[]).unwrap())
        .unwrap()
        .unwrap();
    let state = card.data.memory_state().expect(what);
    assert!(
        (state.stability - expected.stability).abs() < 1e-3
            && (state.difficulty - expected.difficulty).abs() < 1e-2,
        "{what}: {state:?} vs {expected:?}"
    );
}

type Damage = fn(&mut DeckConfigInner);

/// What a damaged package can bring, and FSRS can't use: a wrong number of parameters, or a
/// historical retention outside the 0.7-0.97 Anki keeps (deckconfig/mod.rs:309-321).
const DAMAGED_PRESETS: [(&str, Damage); 4] = [
    ("5 parameters", |c| c.fsrs_params_6 = vec![1.0; 5]),
    ("historical retention 1", |c| c.historical_retention = 1.0),
    ("historical retention 1.5", |c| c.historical_retention = 1.5),
    ("historical retention 0", |c| c.historical_retention = 0.0),
];

/// ANALYSIS §8.3 (FSRS-MEMORY): a preset with values FSRS can't use, as a damaged package can bring,
/// uses the defaults. Its cards can be studied, and the recompute reaches every card.
#[test]
fn unusable_parameters_in_one_preset_dont_stop_the_others() {
    for (what, damage) in DAMAGED_PRESETS {
        let mut col = col();
        let (deck_id, preset) = deck_on_damaged_preset(&mut col, damage);
        let damaged: Vec<CardId> = (0..3)
            .map(|_| {
                let mut card = add_card(&mut col, CardType::Review, CardQueue::Review);
                card.deck_id = deck_id;
                col.transact(Op::SkipUndo, |col| col.update_card(&card))
                    .unwrap();
                card.id
            })
            .collect();
        let fine = add_card(&mut col, CardType::Review, CardQueue::Review).id;
        add_history(&mut col, damaged[0]);
        add_history_without_learning(&mut col, damaged[1]);
        add_history(&mut col, fine);

        // Turning FSRS on asks for a recompute of the whole collection.
        col.set_bool(BoolKey::Fsrs, false).unwrap();
        col.set_bool(BoolKey::Fsrs, true).unwrap();
        let out = col
            .run_pending_fsrs_recompute(&JobContext::none())
            .unwrap_or_else(|err| panic!("{what}: {err}"));
        assert_eq!(out.output, 3, "{what}");
        assert!(!col.has_pending_fsrs_recompute().unwrap());
        for id in [damaged[0], damaged[1], fine] {
            assert_state_of_the_defaults(&col, id, what);
        }
        // The last one has no history at all: its state is worked out when it is shown.
        for id in damaged {
            col.get_scheduling_states(id)
                .unwrap_or_else(|err| panic!("{what}: {err}"));
        }
        col.reschedule_cards_on_change(preset, &JobContext::none())
            .unwrap_or_else(|err| panic!("{what}: {err}"));
    }
}

/// ANALYSIS §8.3 (FSRS-MEMORY): Change Deck into a deck on such a preset moves every card, with the
/// state its history gives.
#[test]
fn change_deck_works_with_an_unusable_preset() {
    for (what, damage) in DAMAGED_PRESETS {
        let mut col = col();
        let (deck_id, _) = deck_on_damaged_preset(&mut col, damage);
        let ids = [(); 2].map(|()| add_card(&mut col, CardType::Review, CardQueue::Review).id);
        add_history(&mut col, ids[0]);
        add_history_without_learning(&mut col, ids[1]);
        let out = col
            .set_deck(&ids, deck_id)
            .unwrap_or_else(|err| panic!("{what}: {err}"));
        assert_eq!(out.output, 2, "{what}");
        for id in ids {
            assert_eq!(stored(&col, id).deck_id, deck_id, "{what}");
            assert_state_of_the_defaults(&col, id, what);
        }
    }
}

/// ANALYSIS §8.3 (FSRS-MEMORY): a new card is a first review even with a history (Anki
/// answering/mod.rs:490), as after a reset by an old version, which wrote no revlog row.
#[test]
fn a_new_card_with_a_history_is_a_first_review() {
    let mut col = col();
    let card = add_card(&mut col, CardType::New, CardQueue::New);
    add_history(&mut col, card.id);
    assert_eq!(col.memory_state_for_card(&card).unwrap(), None);
    let states = col.get_scheduling_states(card.id).unwrap();
    let CardState::Normal(NormalState::Learning(good)) = states.good else {
        panic!("good should be a learning step: {:?}", states.good);
    };
    let first = Fsrs::new(&[]).unwrap().next_states(None, 0.9, 0).unwrap();
    assert_eq!(good.memory_state, Some(first.good.memory));
}
