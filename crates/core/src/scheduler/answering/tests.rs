//! Answering a card (P03.07): card fields, revlog rows, deck counters, leeches, sibling
//! burying, undo and stale-state conflicts. ANALYSIS §3.4, §6.6 (RULE), §10, §18.

use super::*;
use crate::decks::{DeckCommon, DeckKind, FilteredDeck};
use crate::error::AppErrorKind;
use crate::ids::{DeckConfigId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::scheduler::fuzz::FuzzMode;
use crate::scheduler::states::SchedulingStates;
use crate::time::{FixedClock, TimestampSecs};

/// 2024-03-10 15:30 UTC: 12.5 h before the 04:00 rollover.
const NOW: i64 = 1_710_084_600;
const TAKEN: u32 = 5_000;

fn col_at(clock: &FixedClock) -> Collection {
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    // SM-2 fixture: FSRS defaults to on for new collections (Q10).
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    col
}

fn today(col: &Collection) -> i32 {
    i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap()
}

fn add_notetype(col: &mut Collection) -> NotetypeId {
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
    nt.id
}

/// A note with one card per `(type, queue, due)`, all in deck 1.
fn add_note(col: &mut Collection, cards: &[(CardType, CardQueue, i32)]) -> (NoteId, Vec<Card>) {
    let ntid = add_notetype(col);
    let mut note = Note {
        notetype_id: ntid,
        fields: vec!["front".into(), "back".into()],
        tags: vec!["Zebra".into()],
        ..Note::default()
    };
    let mut added = Vec::new();
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        col.register_tags(&note.tags)?;
        for (ord, &(ctype, queue, due)) in cards.iter().enumerate() {
            let review = ctype != CardType::New;
            let mut card = Card {
                note_id: note.id,
                deck_id: DeckId(1),
                template_idx: u16::try_from(ord).unwrap(),
                ctype,
                queue,
                due,
                interval: if review { 10 } else { 0 },
                ease_factor: if review { 2500 } else { 0 },
                reps: if review { 5 } else { 0 },
                remaining_steps: if ctype == CardType::Learn { 1 } else { 0 },
                ..Card::default()
            };
            col.add_card(&mut card)?;
            added.push(card);
        }
        Ok(())
    })
    .unwrap();
    (note.id, added)
}

fn add_card(col: &mut Collection, ctype: CardType, queue: CardQueue, due: i32) -> Card {
    add_note(col, &[(ctype, queue, due)]).1.remove(0)
}

fn pick(states: &SchedulingStates, rating: Rating) -> CardState {
    match rating {
        Rating::Again => states.again,
        Rating::Hard => states.hard,
        Rating::Good => states.good,
        Rating::Easy => states.easy,
    }
}

fn answer_for(col: &mut Collection, card_id: CardId, rating: Rating) -> CardAnswer {
    let states = col.get_scheduling_states(card_id).unwrap();
    CardAnswer {
        card_id,
        current_state: states.current,
        new_state: pick(&states, rating),
        rating,
        answered_at: col.now_millis(),
        milliseconds_taken: TAKEN,
        custom_data: None,
    }
}

fn answer(col: &mut Collection, card_id: CardId, rating: Rating) -> OpOutput<AnswerResult> {
    let answer = answer_for(col, card_id, rating);
    col.answer_card(&answer).unwrap()
}

fn card(col: &Collection, id: CardId) -> Card {
    col.get_card(id).unwrap().unwrap()
}

fn last_revlog(col: &Collection, id: CardId) -> RevlogEntry {
    col.get_revlog_for_card(id).unwrap().pop().unwrap()
}

fn deck_common(col: &Collection, id: DeckId) -> DeckCommon {
    col.get_deck(id).unwrap().unwrap().common
}

fn set_preset(col: &mut Collection, edit: impl FnOnce(&mut DeckConfigInner)) {
    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    edit(&mut config.inner);
    col.update_deck_config(config).unwrap();
}

fn make_filtered(col: &mut Collection, reschedule: bool) -> DeckId {
    let id = col.add_deck("Filtered").unwrap().output;
    let kind = DeckKind::Filtered(FilteredDeck {
        reschedule,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    });
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&kind).unwrap(), id.0],
        )
        .unwrap();
    id
}

fn move_to_filtered(col: &mut Collection, card: &Card, filtered: DeckId) {
    let mut moved = card.clone();
    moved.original_deck_id = moved.deck_id;
    moved.original_due = moved.due;
    moved.deck_id = filtered;
    col.transact(Op::SetDueDate, |col| col.update_card(&moved))
        .unwrap();
}

/// Anki rounds `dr` to 2 places and `decay` to 3 when it writes card data
/// (rslib/src/storage/card/data.rs:93-112). 26.09.4 probe, answer with preset DR 0.873456:
/// `"dr":0.87,"decay":0.154`.
#[test]
fn fsrs_answer_stores_dr_and_decay_rounded_like_anki() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    col.set_bool(crate::config::BoolKey::Fsrs, true).unwrap();
    set_preset(&mut col, |c| c.desired_retention = 0.873_456);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 1);
    answer(&mut col, new.id, Rating::Good);
    let data: String = col
        .storage
        .db()
        .query_row("SELECT data FROM cards WHERE id = ?", [new.id.0], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(data.contains(r#""dr":0.87,"decay":0.154"#), "{data}");
}

/// ANALYSIS §3.6: a deck's own desired retention outside 0.7-0.99 counts as not set, so every
/// answer gives what the preset's retention gives. The stored deck stays as it is.
#[test]
fn a_decks_own_retention_out_of_range_counts_as_not_set() {
    let outcome = |own: Option<f32>, ctype: CardType, rating: Rating| {
        let clock = FixedClock::at_secs(NOW);
        let mut col = col_at(&clock);
        col.set_bool(crate::config::BoolKey::Fsrs, true).unwrap();
        set_preset(&mut col, |c| {
            c.learn_steps = Vec::new();
            c.relearn_steps = Vec::new();
            c.desired_retention = 0.85;
        });
        let mut deck = col.get_deck(DeckId(1)).unwrap().unwrap();
        if let DeckKind::Normal(normal) = &mut deck.kind {
            normal.desired_retention = own;
        }
        col.update_deck(deck).unwrap();
        let (queue, due) = match ctype {
            CardType::New => (CardQueue::New, 1),
            _ => (CardQueue::Review, today(&col)),
        };
        let id = add_card(&mut col, ctype, queue, due).id;
        answer(&mut col, id, rating);
        let kept = match col.get_deck(DeckId(1)).unwrap().unwrap().kind {
            DeckKind::Normal(normal) => normal.desired_retention,
            DeckKind::Filtered(_) => None,
        };
        assert_eq!(kept, own);
        let card = card(&col, id);
        let dr = card.data.fsrs_desired_retention;
        (card.ctype, card.queue, card.interval, card.due, dr)
    };
    for ctype in [CardType::New, CardType::Review] {
        for rating in [Rating::Again, Rating::Hard, Rating::Good, Rating::Easy] {
            let preset = outcome(None, ctype, rating);
            assert_eq!(preset.4, Some(0.85));
            for own in [0.0, -1.0, 0.69, 1.0, 5.0, 1e30] {
                let got = outcome(Some(own), ctype, rating);
                assert_eq!(got, preset, "{own} {ctype:?} {rating:?}");
            }
            // In range it applies.
            assert_eq!(outcome(Some(0.99), ctype, rating).4, Some(0.99));
        }
    }
}

/// ANALYSIS §6.6, §3.4: New → Good writes an intraday learning step; the revlog logs a
/// learning answer from interval 0 to −600 s; the deck's new counter and time go up.
#[test]
fn new_card_good_enters_intraday_learning() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 7);
    let out = answer(&mut col, new.id, Rating::Good);
    assert!(out.changes.cards);
    assert!(
        !out.changes.study_queues,
        "the session updates its queue itself"
    );

    let card = card(&col, new.id);
    assert_eq!(
        (
            card.ctype,
            card.queue,
            card.due,
            card.remaining_steps,
            card.reps
        ),
        (CardType::Learn, CardQueue::Learn, (NOW + 600) as i32, 1, 1)
    );
    assert_eq!(card.data.original_position, Some(7));
    assert_eq!(card.data.last_review_time, Some(TimestampSecs(NOW)));
    assert_eq!(card.usn, Usn::PENDING);

    let log = last_revlog(&col, new.id);
    assert_eq!(
        log,
        RevlogEntry {
            id: RevlogId(NOW * 1000),
            card_id: new.id,
            usn: Usn::PENDING,
            button_chosen: 3,
            interval: -600,
            last_interval: 0,
            ease_factor: 0,
            taken_millis: TAKEN,
            review_kind: RevlogReviewKind::Learning,
        }
    );
    let common = deck_common(&col, DeckId(1));
    assert_eq!(common.last_day_studied, today(&col) as u32);
    assert_eq!(
        (
            common.new_studied,
            common.review_studied,
            common.milliseconds_studied
        ),
        (1, 0, TAKEN as i32)
    );
}

/// ANALYSIS §6.6: Easy on a new card graduates: queue 2, due = today + 4, ease 2500.
#[test]
fn new_card_easy_graduates_to_review() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 3);
    answer(&mut col, new.id, Rating::Easy);
    let card = card(&col, new.id);
    assert_eq!(
        (card.ctype, card.queue, card.interval, card.ease_factor),
        (CardType::Review, CardQueue::Review, 4, 2500)
    );
    assert_eq!(card.due, today(&col) + 4);
    assert_eq!(card.data.original_position, Some(3));
    let log = last_revlog(&col, new.id);
    assert_eq!(
        (
            log.button_chosen,
            log.interval,
            log.last_interval,
            log.ease_factor
        ),
        (4, 4, 0, 2500)
    );
    assert_eq!(log.review_kind, RevlogReviewKind::Learning);
}

/// ANALYSIS §4, §6.6: a step reaching the rollover becomes interday learning (queue 3, day
/// number) and the revlog logs it in days.
#[test]
fn learning_step_past_the_rollover_is_a_day_number() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let until_rollover = col.timing_today().unwrap().secs_until_rollover();
    clock.advance_secs(i64::from(until_rollover) - 300);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 1);
    answer(&mut col, new.id, Rating::Good);
    let card = card(&col, new.id);
    assert_eq!(
        (card.queue, card.due),
        (CardQueue::DayLearn, today(&col) + 1)
    );
    let log = last_revlog(&col, new.id);
    assert_eq!((log.interval, log.last_interval), (1, 0));
}

/// ANALYSIS §6.3, §6.6, §3.4: a lapse → relearning (type 3, queue 1), ease −0.2, lapses +1;
/// revlog kind Review, `lastIvl` = old days, `ivl` = −relearn step, factor = new ease.
#[test]
fn review_again_lapses_into_relearning() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let day = today(&col);
    let rev = add_card(&mut col, CardType::Review, CardQueue::Review, day);
    answer(&mut col, rev.id, Rating::Again);
    let card = card(&col, rev.id);
    assert_eq!(
        (card.ctype, card.queue, card.due, card.remaining_steps),
        (CardType::Relearn, CardQueue::Learn, (NOW + 600) as i32, 1)
    );
    assert_eq!(
        (card.lapses, card.ease_factor, card.interval, card.reps),
        (1, 2300, 1, 6)
    );
    assert_eq!(card.data.original_position, None);
    let log = last_revlog(&col, rev.id);
    assert_eq!(
        (
            log.button_chosen,
            log.interval,
            log.last_interval,
            log.ease_factor
        ),
        (1, -600, 10, 2300)
    );
    assert_eq!(log.review_kind, RevlogReviewKind::Review);
    let common = deck_common(&col, DeckId(1));
    assert_eq!((common.new_studied, common.review_studied), (0, 1));

    // Relearning → Good graduates; logged as a relearning answer from −600 s to 1 day.
    clock.advance_secs(600);
    answer(&mut col, rev.id, Rating::Good);
    let card = self::card(&col, rev.id);
    assert_eq!(
        (card.ctype, card.queue, card.due),
        (CardType::Review, CardQueue::Review, day + 1)
    );
    let log = last_revlog(&col, rev.id);
    assert_eq!(
        (
            log.interval,
            log.last_interval,
            log.ease_factor,
            log.review_kind
        ),
        (1, -600, 2300, RevlogReviewKind::Relearning)
    );
}

/// ANALYSIS §6.3: an on-time review → Good writes the new interval and due; kind Review.
#[test]
fn review_good_writes_interval_and_due() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let day = today(&col);
    let rev = add_card(&mut col, CardType::Review, CardQueue::Review, day);
    answer(&mut col, rev.id, Rating::Good);
    let card = card(&col, rev.id);
    assert_eq!(
        (card.interval, card.due, card.ease_factor),
        (25, day + 25, 2500)
    );
    let log = last_revlog(&col, rev.id);
    assert_eq!(
        (
            log.interval,
            log.last_interval,
            log.ease_factor,
            log.review_kind
        ),
        (25, 10, 2500, RevlogReviewKind::Review)
    );
}

/// ANALYSIS §3.4: answer time is capped by the preset's maximum answer seconds.
#[test]
fn answer_time_is_capped() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    set_preset(&mut col, |c| c.cap_answer_time_to_secs = 20);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 1);
    let mut answer = answer_for(&mut col, new.id, Rating::Again);
    answer.milliseconds_taken = 95_000;
    col.answer_card(&answer).unwrap();
    assert_eq!(last_revlog(&col, new.id).taken_millis, 20_000);
    assert_eq!(deck_common(&col, DeckId(1)).milliseconds_studied, 20_000);
}

/// ANALYSIS §7, §6.6: with fuzz on, the intraday due uses the seed card id + reps (before the
/// answer), and the next current state replays it exactly (elapsed 0 right after).
#[test]
fn learning_due_fuzz_is_replayed_by_the_next_current_state() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = crate::collection::CollectionBuilder::in_memory()
        .clock(std::sync::Arc::new(clock.clone()))
        .fuzz(FuzzMode::On)
        .build()
        .unwrap();
    let new = add_card(&mut col, CardType::New, CardQueue::New, 1);
    answer(&mut col, new.id, Rating::Good);
    let expected = NOW
        + i64::from(learning_ivl_with_fuzz(
            fuzz_seed(new.id, 0, FuzzMode::On),
            600,
        ));
    assert_eq!(i64::from(card(&col, new.id).due), expected);
    let states = col.get_scheduling_states(new.id).unwrap();
    match states.current {
        CardState::Normal(NormalState::Learning(state)) => assert_eq!(state.elapsed_secs, 0),
        other => panic!("not learning: {other:?}"),
    }
}

/// ANALYSIS §6.4, §10: reaching the leech threshold tags the note `leech` and, with
/// LeechAction::Suspend, suspends the card. The queues are not rebuilt: the answered card only
/// leaves them, as in Anki (scheduler/queue/mod.rs:210-229).
#[test]
fn leech_is_tagged_and_suspended() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    set_preset(&mut col, |c| c.leech_action = LeechAction::Suspend);
    let day = today(&col);
    let (nid, cards) = add_note(&mut col, &[(CardType::Review, CardQueue::Review, day)]);
    let mut rev = cards[0].clone();
    rev.lapses = 7;
    col.transact(Op::SetDueDate, |col| col.update_card(&rev))
        .unwrap();

    let out = answer(&mut col, rev.id, Rating::Again);
    assert_eq!(out.output, AnswerResult { leeched: true });
    assert!(!out.changes.study_queues);
    assert!(out.changes.notes);
    let card = card(&col, rev.id);
    assert_eq!(
        (card.queue, card.ctype, card.lapses),
        (CardQueue::Suspended, CardType::Relearn, 8)
    );
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.tags, vec!["leech".to_owned(), "Zebra".to_owned()]);
    assert!(col.all_tags().unwrap().iter().any(|t| t.name == "leech"));
}

/// ANALYSIS §6.4: the default "tag only" action tags but keeps the card in its queue.
#[test]
fn leech_tag_only_keeps_the_card_studyable() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let day = today(&col);
    let (nid, cards) = add_note(&mut col, &[(CardType::Review, CardQueue::Review, day)]);
    let mut rev = cards[0].clone();
    rev.lapses = 7;
    col.transact(Op::SetDueDate, |col| col.update_card(&rev))
        .unwrap();
    let out = answer(&mut col, rev.id, Rating::Again);
    assert!(out.output.leeched);
    assert!(!out.changes.study_queues);
    assert_eq!(card(&col, rev.id).queue, CardQueue::Learn);
    assert!(
        col.get_note(nid)
            .unwrap()
            .unwrap()
            .tags
            .contains(&"leech".to_owned())
    );
}

/// ANALYSIS §6.4 (CCR-12): `answer_card` reports `leeched` exactly when the new lapse count
/// meets the threshold or a halfway repeat after it (threshold 8 → lapses 8, 12, 16), never
/// for passing answers, and never with threshold 0.
#[test]
fn answer_result_reports_leeches_at_threshold_and_halfway_repeats() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let day = today(&col);
    let (_, cards) = add_note(&mut col, &[(CardType::Review, CardQueue::Review, day)]);
    let id = cards[0].id;
    let mut leeched_at = Vec::new();
    for lapses_before in 5..17 {
        let mut rev = card(&col, id);
        (rev.ctype, rev.queue, rev.due, rev.interval) =
            (CardType::Review, CardQueue::Review, day, 10);
        rev.lapses = lapses_before;
        col.transact(Op::SetDueDate, |col| col.update_card(&rev))
            .unwrap();
        if answer(&mut col, id, Rating::Again).output.leeched {
            leeched_at.push(lapses_before + 1);
        }
    }
    assert_eq!(leeched_at, vec![8, 12, 16]);

    // A passing answer at the threshold is no leech.
    let mut rev = card(&col, id);
    (rev.ctype, rev.queue, rev.due, rev.lapses) = (CardType::Review, CardQueue::Review, day, 8);
    col.transact(Op::SetDueDate, |col| col.update_card(&rev))
        .unwrap();
    assert!(!answer(&mut col, id, Rating::Good).output.leeched);

    // Threshold 0 reads as the default of 8 (Anki deckconfig/mod.rs:291-296).
    set_preset(&mut col, |c| c.leech_threshold = 0);
    let mut rev = card(&col, id);
    (rev.ctype, rev.queue, rev.due, rev.lapses) = (CardType::Review, CardQueue::Review, day, 7);
    col.transact(Op::SetDueDate, |col| col.update_card(&rev))
        .unwrap();
    assert!(answer(&mut col, id, Rating::Again).output.leeched);
}

/// ANALYSIS §9.1, §9.2 (RULE): an interday learning answer uses the review limit, so a rebuilt
/// queue holds one review less (Anki answering/mod.rs:432; fixture `answer_effects`).
#[test]
fn interday_learning_answer_uses_the_review_limit() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    set_preset(&mut col, |c| c.reviews_per_day = 2);
    let day = today(&col);
    let learning = add_card(&mut col, CardType::Learn, CardQueue::DayLearn, day);
    for _ in 0..3 {
        add_card(&mut col, CardType::Review, CardQueue::Review, day);
    }
    let counts = col.get_queued_cards(10, false).unwrap().counts;
    assert_eq!((counts.learning, counts.review), (1, 1));
    col.clear_study_queues();

    answer(&mut col, learning.id, Rating::Good);
    let common = deck_common(&col, DeckId(1));
    assert_eq!((common.new_studied, common.review_studied), (0, 1));
    let counts = col.get_queued_cards(10, false).unwrap().counts;
    assert_eq!((counts.learning, counts.review), (0, 1));
}

/// ANALYSIS §10: siblings that are new / review / interday learning are buried (queue −2)
/// per the preset's bury options, except in the queues gathered before the answered card's
/// (Anki bury_and_suspend.rs:132-165; fixture `answer_effects`): a new card never buries
/// reviews or interday learning.
#[test]
fn siblings_are_buried_per_preset() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    set_preset(&mut col, |c| {
        c.bury_new = true;
        c.bury_reviews = true;
    });
    let day = today(&col);
    let (_, cards) = add_note(
        &mut col,
        &[
            (CardType::New, CardQueue::New, 1),
            (CardType::New, CardQueue::New, 2),
            (CardType::Review, CardQueue::Review, day + 3),
            (CardType::Learn, CardQueue::DayLearn, day),
            (CardType::Learn, CardQueue::Learn, (NOW + 60) as i32),
        ],
    );
    let out = answer(&mut col, cards[0].id, Rating::Good);
    // Anki never rebuilds the queues for an answer (scheduler/queue/mod.rs:210-214).
    assert!(!out.changes.study_queues);
    let queues: Vec<CardQueue> = cards.iter().map(|c| card(&col, c.id).queue).collect();
    assert_eq!(
        queues,
        [
            CardQueue::Learn,
            CardQueue::SchedBuried,
            CardQueue::Review,
            CardQueue::DayLearn,
            CardQueue::Learn,
        ]
    );

    // Interday learning only.
    let mut col = col_at(&clock);
    set_preset(&mut col, |c| c.bury_interday_learning = true);
    let (_, cards) = add_note(
        &mut col,
        &[
            (CardType::New, CardQueue::New, 1),
            (CardType::New, CardQueue::New, 2),
            (CardType::Learn, CardQueue::DayLearn, day),
        ],
    );
    answer(&mut col, cards[0].id, Rating::Good);
    assert_eq!(card(&col, cards[1].id).queue, CardQueue::New);
    assert_eq!(card(&col, cards[2].id).queue, CardQueue::DayLearn);
}

/// Every bury option on, one sibling per queue: what survives depends on the answered card's
/// queue (learning 0, interday learning 1, review 2, new 3; Anki bury_and_suspend.rs:146-165).
#[test]
fn earlier_gathered_siblings_are_not_buried() {
    use CardQueue::{DayLearn, Learn, New, Review, SchedBuried};
    let clock = FixedClock::at_secs(NOW);
    for (ctype, queue, day_learn, review) in [
        (CardType::Learn, Learn, SchedBuried, SchedBuried),
        (CardType::Learn, DayLearn, SchedBuried, SchedBuried),
        (CardType::Review, Review, DayLearn, SchedBuried),
        (CardType::New, New, DayLearn, Review),
    ] {
        let mut col = col_at(&clock);
        set_preset(&mut col, |c| {
            c.bury_new = true;
            c.bury_reviews = true;
            c.bury_interday_learning = true;
        });
        let day = today(&col);
        let due = if queue == Learn { NOW as i32 } else { day };
        let (_, cards) = add_note(
            &mut col,
            &[
                (ctype, queue, due),
                (CardType::New, New, 1),
                (CardType::Learn, DayLearn, day),
                (CardType::Review, Review, day),
            ],
        );
        answer(&mut col, cards[0].id, Rating::Good);
        let queues: Vec<CardQueue> = cards[1..].iter().map(|c| card(&col, c.id).queue).collect();
        assert_eq!(
            queues,
            [SchedBuried, day_learn, review],
            "{queue:?} answered"
        );
    }
}

/// ADR-0003, ANALYSIS §6.6: one undo restores the card, siblings, note tags, revlog and
/// deck counters; redo re-applies them.
#[test]
fn undo_restores_card_revlog_and_counters() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    set_preset(&mut col, |c| {
        c.bury_reviews = true;
        c.leech_action = LeechAction::Suspend;
    });
    let day = today(&col);
    let (nid, cards) = add_note(
        &mut col,
        &[
            (CardType::Review, CardQueue::Review, day),
            (CardType::Review, CardQueue::Review, day + 2),
        ],
    );
    let mut rev = cards[0].clone();
    rev.lapses = 7;
    col.transact(Op::SetDueDate, |col| col.update_card(&rev))
        .unwrap();
    let snapshot = |col: &Collection| {
        (
            card(col, cards[0].id),
            card(col, cards[1].id),
            col.get_note(nid).unwrap().unwrap(),
            col.get_revlog_for_card(rev.id).unwrap(),
            deck_common(col, DeckId(1)),
        )
    };
    let before = snapshot(&col);
    answer(&mut col, rev.id, Rating::Again);
    let after = snapshot(&col);
    assert_ne!(before, after);
    assert_eq!(after.1.queue, CardQueue::SchedBuried);
    assert_eq!(col.undo_status().undo, Some(Op::AnswerCard));

    let undone = col.undo().unwrap();
    assert_eq!(undone.op, Op::AnswerCard);
    assert_eq!(snapshot(&col), before);
    col.redo().unwrap();
    assert_eq!(snapshot(&col), after);
}

/// ANALYSIS §6.6: a stale current state (the card changed since the states were computed)
/// is a Conflict and writes nothing; learning time that merely passed is tolerated.
#[test]
fn stale_state_conflicts_but_elapsed_learning_time_is_fine() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let day = today(&col);
    let rev = add_card(&mut col, CardType::Review, CardQueue::Review, day);
    let stale = answer_for(&mut col, rev.id, Rating::Good);
    let mut changed = card(&col, rev.id);
    changed.interval = 20;
    col.transact(Op::SetDueDate, |col| col.update_card(&changed))
        .unwrap();
    let err = col.answer_card(&stale).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(card(&col, rev.id), changed);
    assert!(col.get_revlog_for_card(rev.id).unwrap().is_empty());
    assert_eq!(col.undo_status().undo, Some(Op::SetDueDate));

    // Learning card: states computed, then 30 s pass before the answer.
    let new = add_card(&mut col, CardType::New, CardQueue::New, 1);
    answer(&mut col, new.id, Rating::Good);
    clock.advance_secs(500);
    let late = answer_for(&mut col, new.id, Rating::Good);
    clock.advance_secs(30);
    col.answer_card(&late).unwrap();
    assert_eq!(card(&col, new.id).ctype, CardType::Review);

    let err = col
        .answer_card(&CardAnswer {
            card_id: CardId(999),
            ..late
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}

/// STUDY-OPTIONS-LIVE: the learning steps change while a learning card is on screen. The answer
/// with the states from before is refused and writes nothing; the states read again from the queue
/// are accepted. The study screen's re-read after a save depends on both.
#[test]
fn learning_steps_changed_under_a_shown_card_need_its_states_read_again() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    set_preset(&mut col, |inner| inner.learn_steps = vec![1.0, 10.0]);
    let id = add_card(&mut col, CardType::New, CardQueue::New, 1).id;
    answer(&mut col, id, Rating::Again);
    clock.advance_secs(120);
    let good = |states: &SchedulingStates| CardAnswer {
        card_id: id,
        current_state: states.current,
        new_state: states.good,
        rating: Rating::Good,
        answered_at: TimestampMillis((NOW + 120) * 1000),
        milliseconds_taken: TAKEN,
        custom_data: None,
    };
    let shown = col.get_queued_cards(1, false).unwrap().cards.remove(0);
    assert_eq!(shown.card.id, id);
    let old = shown.states;
    assert_eq!(old.current.learn_state().unwrap().scheduled_secs, 60);

    set_preset(&mut col, |inner| inner.learn_steps = vec![5.0, 20.0]);
    let before = card(&col, id);
    let err = col.answer_card(&good(&old)).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(card(&col, id), before);
    assert_eq!(col.get_revlog_for_card(id).unwrap().len(), 1);
    assert_eq!(col.undo_status().undo, Some(Op::UpdateDeckConfig));

    let head = col.get_queued_cards(1, false).unwrap().cards.remove(0);
    assert_eq!(head.card.id, id);
    assert!(head.answerable);
    let fresh = head.states;
    assert_eq!(fresh.current.learn_state().unwrap().scheduled_secs, 300);
    col.answer_card(&good(&fresh)).unwrap();
    // On to the new second step: 20 minutes.
    assert_eq!(last_revlog(&col, id).interval, -1200);
    assert_eq!(col.get_revlog_for_card(id).unwrap().len(), 2);
}

/// P14.02 / Anki `validate_custom_data`: custom data must be a small JSON object.
#[test]
fn custom_data_is_validated_and_stored() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 1);
    let mut answer = answer_for(&mut col, new.id, Rating::Good);
    answer.custom_data = Some("[1]".into());
    assert_eq!(
        col.answer_card(&answer).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
    answer.custom_data = Some(r#"{"toolongkey":1}"#.into());
    assert_eq!(
        col.answer_card(&answer).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
    answer.custom_data = Some(r#"{"v":1}"#.into());
    col.answer_card(&answer).unwrap();
    assert_eq!(
        card(&col, new.id).data.custom_data.as_deref(),
        Some(r#"{"v":1}"#)
    );
}

/// ANALYSIS §18, §6.5: in a rescheduling filtered deck an answered review returns home and
/// is rescheduled; the counters go to the filtered deck (and its ancestors).
#[test]
fn rescheduling_filtered_review_returns_home() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let filtered = make_filtered(&mut col, true);
    let day = today(&col);
    let rev = add_card(&mut col, CardType::Review, CardQueue::Review, day);
    move_to_filtered(&mut col, &rev, filtered);
    answer(&mut col, rev.id, Rating::Good);
    let card = card(&col, rev.id);
    assert_eq!(
        (card.deck_id, card.original_deck_id, card.original_due),
        (DeckId(1), DeckId(0), 0)
    );
    assert_eq!((card.interval, card.due), (25, day + 25));
    assert_eq!(
        last_revlog(&col, rev.id).review_kind,
        RevlogReviewKind::Review
    );
    assert_eq!(deck_common(&col, filtered).review_studied, 1);
    assert_eq!(deck_common(&col, DeckId(1)).review_studied, 0);
}

/// ANALYSIS §18: preview answers don't count as reps; Again repeats after the preview delay
/// (queue 4); a 0 delay sends the card home with its original due and queue. Revlog kind 3.
#[test]
fn preview_answers_repeat_or_return_home() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let filtered = make_filtered(&mut col, false);
    let day = today(&col);
    let rev = add_card(&mut col, CardType::Review, CardQueue::Review, day + 5);
    move_to_filtered(&mut col, &rev, filtered);

    answer(&mut col, rev.id, Rating::Again);
    let card = card(&col, rev.id);
    assert_eq!(
        (card.queue, card.due, card.reps, card.deck_id),
        (CardQueue::PreviewRepeat, (NOW + 60) as i32, 5, filtered)
    );
    assert_eq!(card.data.last_review_time, None);
    let log = last_revlog(&col, rev.id);
    assert_eq!(
        (
            log.interval,
            log.last_interval,
            log.ease_factor,
            log.review_kind
        ),
        (-60, -60, 0, RevlogReviewKind::Filtered)
    );

    answer(&mut col, rev.id, Rating::Good);
    let card = self::card(&col, rev.id);
    assert_eq!(
        (
            card.queue,
            card.due,
            card.deck_id,
            card.original_deck_id,
            card.original_due
        ),
        (CardQueue::Review, day + 5, DeckId(1), DeckId(0), 0)
    );
    assert_eq!((card.interval, card.reps), (10, 5));
}

/// ANALYSIS §3.4: revlog kinds come from the state before the answer; early reviews and
/// previews log as Filtered (3).
#[test]
fn revlog_kind_per_state() {
    let review = |elapsed_days| ReviewState {
        scheduled_days: 10,
        elapsed_days,
        ease_factor: 2.5,
        lapses: 0,
        leeched: false,
        memory_state: None,
    };
    let learn = LearnState {
        remaining_steps: 1,
        scheduled_secs: 60,
        elapsed_secs: 0,
        memory_state: None,
    };
    let normal = |state| CardState::Normal(state);
    let cases = [
        (
            normal(NormalState::New(NewState { position: 1 })),
            RevlogReviewKind::Learning,
        ),
        (
            normal(NormalState::Learning(learn)),
            RevlogReviewKind::Learning,
        ),
        (
            normal(NormalState::Review(review(10))),
            RevlogReviewKind::Review,
        ),
        (
            normal(NormalState::Review(review(4))),
            RevlogReviewKind::Filtered,
        ),
        (
            normal(NormalState::Relearning(RelearnState {
                learning: learn,
                review: review(0),
            })),
            RevlogReviewKind::Relearning,
        ),
        (
            CardState::Filtered(FilteredState::Preview(PreviewState {
                scheduled_secs: 60,
                finished: false,
            })),
            RevlogReviewKind::Filtered,
        ),
        (
            CardState::Filtered(FilteredState::Rescheduling(
                crate::scheduler::states::ReschedulingFilterState {
                    original_state: NormalState::Learning(learn),
                },
            )),
            RevlogReviewKind::Learning,
        ),
    ];
    for (state, kind) in cases {
        assert_eq!(state.revlog_kind(), kind, "{state:?}");
    }
}

/// Anki answering/learning.rs:25 writes `next.position as i32`, so a scheduled new position past
/// i32::MAX wraps (4294967291 → −5) instead of clamping. Real Anki 26.09.4 answer_card with a
/// custom new state (probe .claude/tmp/SCHED-PLANS-2/p3.py): due −5, type 0, queue 0.
#[test]
fn scheduled_new_position_wraps_as_the_reference() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let id = add_card(&mut col, CardType::New, CardQueue::New, 1).id;
    let mut answer = answer_for(&mut col, id, Rating::Again);
    answer.new_state = CardState::Normal(NormalState::New(NewState {
        position: 4_294_967_291,
    }));
    col.answer_card(&answer).unwrap();
    let stored = card(&col, id);
    assert_eq!(stored.due, -5);
    assert_eq!(stored.ctype, CardType::New);
    assert_eq!(stored.queue, CardQueue::New);
}
