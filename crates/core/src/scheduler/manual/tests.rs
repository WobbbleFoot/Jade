//! Manual scheduling ops (P03.08): card fields, revlog rows, OpChanges and undo.
//! ANALYSIS §3.3, §3.4, §10, §17.

use super::*;
use crate::cards::FsrsMemoryState;
use crate::config::BoolKey;
use crate::decks::{DeckKind, FilteredDeck};
use crate::error::AppErrorKind;
use crate::ids::NotetypeId;
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::OpChanges;
use crate::time::{FixedClock, TimestampSecs};

/// 2024-03-10 15:30 UTC: 12.5 h before the 04:00 rollover.
const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

fn col_at(clock: &FixedClock) -> Collection {
    Collection::new_in_memory(clock.clone()).unwrap()
}

/// SM-2: FSRS defaults to on for new collections (Q10), and set due date works by that setting.
fn sm2_col_at(clock: &FixedClock) -> Collection {
    let mut col = col_at(clock);
    col.set_bool(BoolKey::Fsrs, false).unwrap();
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
        templates: ["Card 1", "Card 2"]
            .map(|name| CardTemplate {
                name: name.into(),
                ..CardTemplate::default()
            })
            .to_vec(),
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

/// A note with one card per `(type, queue, due)` in `deck`.
fn add_note_in(
    col: &mut Collection,
    deck: DeckId,
    cards: &[(CardType, CardQueue, i32)],
) -> (NoteId, Vec<Card>) {
    let ntid = add_notetype(col);
    let mut note = Note {
        notetype_id: ntid,
        fields: vec!["front".into(), "back".into()],
        ..Note::default()
    };
    let mut added = Vec::new();
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        for (ord, &(ctype, queue, due)) in cards.iter().enumerate() {
            let review = ctype != CardType::New;
            let mut card = Card {
                note_id: note.id,
                deck_id: deck,
                template_idx: u16::try_from(ord).unwrap(),
                ctype,
                queue,
                due,
                interval: if review { 10 } else { 0 },
                ease_factor: if review { 2300 } else { 0 },
                reps: if review { 5 } else { 0 },
                lapses: if review { 2 } else { 0 },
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
    add_note_in(col, DeckId(1), &[(ctype, queue, due)])
        .1
        .remove(0)
}

fn card(col: &Collection, id: CardId) -> Card {
    col.get_card(id).unwrap().unwrap()
}

/// Writes a card as test setup (outside the op under test).
fn put(col: &mut Collection, card: &Card) {
    col.transact(Op::SetDueDate, |col| col.update_card(card))
        .unwrap();
}

fn assert_card_changes(changes: &OpChanges) {
    assert!(
        changes.cards && changes.study_queues && changes.browser_table,
        "{changes:?}"
    );
}

/// ANALYSIS §10, §3.3: suspending keeps `due`; unsuspending restores the queue from the
/// type — a (re)learning card goes to queue 1 when `due` is a unix timestamp, else 3.
#[test]
fn suspend_then_unsuspend_restores_queue_from_type() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let t = today(&col);
    let stamp = i32::try_from(NOW + 600).unwrap();
    let cases = [
        (CardType::New, CardQueue::New, 3),
        (CardType::Learn, CardQueue::Learn, stamp),
        (CardType::Learn, CardQueue::DayLearn, t),
        (CardType::Relearn, CardQueue::Learn, stamp),
        (CardType::Relearn, CardQueue::DayLearn, t + 1),
        (CardType::Review, CardQueue::Review, t + 4),
    ];
    let cards: Vec<Card> = cases
        .iter()
        .map(|&(ctype, queue, due)| add_card(&mut col, ctype, queue, due))
        .collect();
    let ids: Vec<CardId> = cards.iter().map(|c| c.id).collect();

    let out = col
        .bury_or_suspend_cards(&ids, BuryOrSuspendMode::Suspend)
        .unwrap();
    assert_eq!(out.output, 6);
    assert_eq!(out.op, Op::Suspend);
    assert_card_changes(&out.changes);
    for before in &cards {
        let after = card(&col, before.id);
        assert_eq!(after.queue, CardQueue::Suspended);
        assert_eq!(after.due, before.due);
        assert_eq!(after.usn, Usn::PENDING);
    }
    // Already suspended: nothing to do.
    let again = col
        .bury_or_suspend_cards(&ids, BuryOrSuspendMode::Suspend)
        .unwrap();
    assert_eq!(again.output, 0);

    let out = col.unsuspend_cards(&ids).unwrap();
    assert_eq!(out.output, 6);
    assert_eq!(out.op, Op::Unsuspend);
    assert_card_changes(&out.changes);
    for (before, &(_, queue, _)) in cards.iter().zip(&cases) {
        assert_eq!(card(&col, before.id).queue, queue, "{:?}", before.ctype);
    }
    // Unsuspending a card that isn't hidden is a no-op.
    assert_eq!(col.unsuspend_cards(&ids).unwrap().output, 0);
}

/// ANALYSIS §10: manual bury is −3, sibling bury −2; suspended cards are never buried
/// (that would unsuspend them) but buried cards can be suspended; bury_notes buries every
/// card of the note.
#[test]
fn bury_modes_and_bury_notes() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let a = add_card(&mut col, CardType::New, CardQueue::New, 1);
    let b = add_card(&mut col, CardType::Review, CardQueue::Review, 5);
    let suspended = add_card(&mut col, CardType::Review, CardQueue::Suspended, 5);

    let out = col
        .bury_or_suspend_cards(&[a.id, suspended.id], BuryOrSuspendMode::BuryUser)
        .unwrap();
    assert_eq!((out.output, out.op.clone()), (1, Op::Bury));
    assert_eq!(card(&col, a.id).queue, CardQueue::UserBuried);
    assert_eq!(card(&col, suspended.id).queue, CardQueue::Suspended);

    let out = col
        .bury_or_suspend_cards(&[b.id], BuryOrSuspendMode::BurySched)
        .unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(card(&col, b.id).queue, CardQueue::SchedBuried);

    col.bury_or_suspend_cards(&[b.id], BuryOrSuspendMode::Suspend)
        .unwrap();
    assert_eq!(card(&col, b.id).queue, CardQueue::Suspended);

    let (note, cards) = add_note_in(
        &mut col,
        DeckId(1),
        &[
            (CardType::New, CardQueue::New, 2),
            (CardType::Review, CardQueue::Review, 3),
        ],
    );
    let out = col.bury_notes(&[note]).unwrap();
    assert_eq!((out.output, out.op.clone()), (2, Op::Bury));
    assert_card_changes(&out.changes);
    for c in cards {
        assert_eq!(card(&col, c.id).queue, CardQueue::UserBuried);
    }
}

/// ANALYSIS §10: unburying a deck covers its children (and cards whose home deck matches)
/// and honours the mode; other decks stay buried.
#[test]
fn unbury_deck_respects_mode_and_children() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let parent = col.add_deck("Parent").unwrap().output;
    let child = col.add_deck("Parent::Child").unwrap().output;
    let other = col.add_deck("Other").unwrap().output;
    let sched = add_note_in(
        &mut col,
        parent,
        &[(CardType::New, CardQueue::SchedBuried, 1)],
    )
    .1[0]
        .clone();
    let user = add_note_in(
        &mut col,
        child,
        &[(CardType::Review, CardQueue::UserBuried, 9)],
    )
    .1[0]
        .clone();
    let outside = add_note_in(
        &mut col,
        other,
        &[(CardType::New, CardQueue::UserBuried, 2)],
    )
    .1[0]
        .clone();

    let out = col.unbury_deck(parent, UnburyDeckMode::SchedOnly).unwrap();
    assert_eq!((out.output, out.op.clone()), (1, Op::Unbury));
    assert_card_changes(&out.changes);
    assert_eq!(card(&col, sched.id).queue, CardQueue::New);
    assert_eq!(card(&col, user.id).queue, CardQueue::UserBuried);

    assert_eq!(
        col.unbury_deck(parent, UnburyDeckMode::UserOnly)
            .unwrap()
            .output,
        1
    );
    assert_eq!(card(&col, user.id).queue, CardQueue::Review);
    assert_eq!(card(&col, outside.id).queue, CardQueue::UserBuried);
    assert_eq!(
        col.unbury_deck(parent, UnburyDeckMode::All).unwrap().output,
        0
    );
}

fn set_last_unburied(col: &mut Collection, day: i64) {
    col.transact(Op::UpdateConfig, |col| {
        col.set_config(ConfigKey::LastUnburiedDay, &day)
    })
    .unwrap();
}

/// ANALYSIS §10: buried cards come back once the study day rolls over (`lastUnburied`
/// behind today) or when `lastUnburied` is more than 7 days ahead; the cards are not marked
/// modified and no undo entry is made.
#[test]
fn unbury_if_day_rolled_over_uses_last_unburied() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    clock.advance_secs(3 * DAY);
    let t = i64::from(today(&col));
    assert!(t >= 3);
    let buried = add_card(&mut col, CardType::Review, CardQueue::UserBuried, 5);
    let sibling = add_card(&mut col, CardType::New, CardQueue::SchedBuried, 5);

    for day in [t, t + 7] {
        set_last_unburied(&mut col, day);
        assert!(
            !col.unbury_if_day_rolled_over().unwrap(),
            "lastUnburied {day}"
        );
        assert_eq!(card(&col, buried.id).queue, CardQueue::UserBuried);
    }

    set_last_unburied(&mut col, t - 1);
    let undo_before = col.undo_status();
    clock.advance_secs(60);
    assert!(col.unbury_if_day_rolled_over().unwrap());
    let after = card(&col, buried.id);
    assert_eq!(after.queue, CardQueue::Review);
    assert_eq!((after.mtime, after.usn), (buried.mtime, buried.usn));
    assert_eq!(card(&col, sibling.id).queue, CardQueue::New);
    assert_eq!(
        col.get_config::<i64>(ConfigKey::LastUnburiedDay).unwrap(),
        Some(t)
    );
    assert_eq!(col.undo_status(), undo_before);
    // Same day again: nothing runs.
    assert!(!col.unbury_if_day_rolled_over().unwrap());

    // A day far in the future (wrong clock) is reset to today.
    let reburied = add_card(&mut col, CardType::New, CardQueue::UserBuried, 6);
    set_last_unburied(&mut col, t + 8);
    assert!(col.unbury_if_day_rolled_over().unwrap());
    assert_eq!(card(&col, reburied.id).queue, CardQueue::New);
    assert_eq!(
        col.get_config::<i64>(ConfigKey::LastUnburiedDay).unwrap(),
        Some(t)
    );
}

/// ANALYSIS §17: `0`, `1-7`, `5!`; reversed ranges are swapped; anything else is invalid.
#[test]
fn parse_due_date_strings() {
    let spec = |min, max, force_reset| DueDateSpecifier {
        min,
        max,
        force_reset,
    };
    assert_eq!(parse_due_date_str("0").unwrap(), spec(0, 0, false));
    assert_eq!(parse_due_date_str("1-7").unwrap(), spec(1, 7, false));
    assert_eq!(parse_due_date_str("5!").unwrap(), spec(5, 5, true));
    assert_eq!(parse_due_date_str("7-1!").unwrap(), spec(1, 7, true));
    for bad in [
        "",
        "!",
        "a",
        "-1",
        "1-",
        "-",
        "1!!",
        "1-2-3",
        "+3",
        " 3",
        "99999999999",
    ] {
        let err = parse_due_date_str(bad).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput, "{bad:?}");
    }
}

/// ANALYSIS §17, §3.4: a new card set to "0" becomes a review card due today with interval
/// 1 and the preset's initial ease, remembers its position, and logs a Manual revlog row.
#[test]
fn set_due_date_on_new_card_logs_manual_entry() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = sm2_col_at(&clock);
    let t = today(&col);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 42);

    let out = col.set_due_date(&[new.id], "0").unwrap();
    assert_eq!((out.output, out.op.clone()), (1, Op::SetDueDate));
    assert_card_changes(&out.changes);
    let after = card(&col, new.id);
    assert_eq!(
        (after.ctype, after.queue),
        (CardType::Review, CardQueue::Review)
    );
    assert_eq!((after.due, after.interval, after.ease_factor), (t, 1, 2500));
    assert_eq!(after.data.original_position, Some(42));
    assert_eq!(after.reps, 0);

    let revlog = col.get_revlog_for_card(new.id).unwrap();
    assert_eq!(revlog.len(), 1);
    let entry = &revlog[0];
    assert_eq!(entry.review_kind, RevlogReviewKind::Manual);
    assert_eq!(
        (entry.button_chosen, entry.interval, entry.last_interval),
        (0, 1, 0)
    );
    assert_eq!((entry.ease_factor, entry.taken_millis), (2500, 0));
    assert!(entry.id.0 >= NOW * 1000, "revlog id is the op time in ms");
}

/// ANALYSIS §17: a review card keeps its interval (and ease) unless `!` is given, in which
/// case the interval becomes the delay.
#[test]
fn set_due_date_keeps_interval_unless_bang() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = sm2_col_at(&clock);
    let t = today(&col);
    let review = add_card(&mut col, CardType::Review, CardQueue::Review, t + 3);

    col.set_due_date(&[review.id], "5").unwrap();
    let after = card(&col, review.id);
    assert_eq!(
        (after.due, after.interval, after.ease_factor),
        (t + 5, 10, 2300)
    );

    col.set_due_date(&[review.id], "5!").unwrap();
    let after = card(&col, review.id);
    assert_eq!((after.due, after.interval), (t + 5, 5));
    let revlog = col.get_revlog_for_card(review.id).unwrap();
    assert_eq!(revlog.len(), 2);
    assert_eq!((revlog[0].interval, revlog[0].last_interval), (10, 10));
    assert_eq!((revlog[1].interval, revlog[1].last_interval), (5, 10));
    assert_eq!(revlog[1].ease_factor, 2300);

    // "0!" still gives an interval of at least one day.
    col.set_due_date(&[review.id], "0!").unwrap();
    let after = card(&col, review.id);
    assert_eq!((after.due, after.interval), (t, 1));
}

/// ANALYSIS §17: a range spreads cards over the days (inclusive); a learning card becomes
/// a review card; a card in a filtered deck goes home.
#[test]
fn set_due_date_range_learning_and_filtered() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = sm2_col_at(&clock);
    let t = today(&col);
    let cards: Vec<Card> = (0..20)
        .map(|_| add_card(&mut col, CardType::Review, CardQueue::Review, t))
        .collect();
    let ids: Vec<CardId> = cards.iter().map(|c| c.id).collect();
    assert_eq!(col.set_due_date(&ids, "7-1").unwrap().output, 20);
    let dues: HashSet<i32> = ids.iter().map(|&id| card(&col, id).due).collect();
    assert!(dues.iter().all(|d| (t + 1..=t + 7).contains(d)), "{dues:?}");
    assert!(dues.len() > 1, "a range should spread cards: {dues:?}");

    let learning = add_card(
        &mut col,
        CardType::Learn,
        CardQueue::Learn,
        i32::try_from(NOW + 60).unwrap(),
    );
    col.set_due_date(&[learning.id], "3").unwrap();
    let after = card(&col, learning.id);
    assert_eq!(
        (after.ctype, after.queue),
        (CardType::Review, CardQueue::Review)
    );
    assert_eq!((after.due, after.interval), (t + 3, 3));

    let filtered = col.add_deck("Filtered").unwrap().output;
    let kind = DeckKind::Filtered(FilteredDeck {
        reschedule: true,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    });
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&kind).unwrap(), filtered.0],
        )
        .unwrap();
    let mut borrowed = add_card(&mut col, CardType::New, CardQueue::New, 17);
    borrowed.original_deck_id = borrowed.deck_id;
    borrowed.original_due = borrowed.due;
    borrowed.deck_id = filtered;
    borrowed.due = -100_000;
    put(&mut col, &borrowed);
    col.set_due_date(&[borrowed.id], "2").unwrap();
    let after = card(&col, borrowed.id);
    assert_eq!(
        (after.deck_id, after.original_deck_id),
        (DeckId(1), DeckId(0))
    );
    assert_eq!((after.due, after.original_due), (t + 2, 0));
    assert_eq!(after.data.original_position, Some(17));
}

/// ANALYSIS §17 (Anki reviews.rs:38-43, fsrs/memory_state.rs:417): with FSRS on, a never-studied
/// card keeps interval 0 however often it is moved, so its first answer starts from the
/// initial stability instead of a state made up from the days typed.
#[test]
fn set_due_date_with_fsrs_leaves_a_new_card_without_an_interval() {
    use crate::scheduler::states::{CardState, NormalState};
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let t = today(&col);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 42);
    let first_good = |col: &mut Collection| match col.get_scheduling_states(new.id).unwrap().good {
        CardState::Normal(NormalState::Review(good)) => good.scheduled_days,
        other => panic!("{other:?}"),
    };

    for days in ["30", "60!", "0"] {
        col.set_due_date(&[new.id], days).unwrap();
        let after = card(&col, new.id);
        assert_eq!(
            (after.ctype, after.queue, after.interval, after.ease_factor),
            (CardType::Review, CardQueue::Review, 0, 2500),
            "{days}"
        );
        assert_eq!(col.memory_state_for_card(&after).unwrap(), None, "{days}");
        // Initial Good stability 2.3065 at 90 %: 2 days (fuzz may add one, never weeks).
        assert!(first_good(&mut col) <= 3, "{days}");
    }
    assert_eq!(card(&col, new.id).due, t);
    let revlog = col.get_revlog_for_card(new.id).unwrap();
    assert!(
        revlog
            .iter()
            .all(|e| (e.interval, e.last_interval) == (0, 0)),
        "{revlog:?}"
    );
}

/// ANALYSIS §17 (Anki reviews.rs:38-68): whether FSRS is on decides, not the card's data. On: a
/// review card without a stored state shifts its interval with the due date. Off: a card that
/// still carries one keeps its interval.
#[test]
fn set_due_date_follows_the_fsrs_setting_not_the_card_data() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let t = today(&col);
    let review = add_card(&mut col, CardType::Review, CardQueue::Review, t + 2);
    col.set_due_date(&[review.id], "7").unwrap();
    assert_eq!(card(&col, review.id).interval, 10 + 5);

    let mut carried = add_card(&mut col, CardType::Review, CardQueue::Review, t + 2);
    carried.data.fsrs_stability = Some(12.0);
    carried.data.fsrs_difficulty = Some(5.5);
    put(&mut col, &carried);
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    col.set_due_date(&[carried.id], "7").unwrap();
    assert_eq!(card(&col, carried.id).interval, 10);
}

/// ANALYSIS §17, §3.4: with FSRS memory the interval becomes the days since the last
/// review plus the delay; the revlog factor holds the difficulty scaled to 100–1100.
#[test]
fn set_due_date_fsrs_interval_from_last_review() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let t = today(&col);
    let mut review = add_card(&mut col, CardType::Review, CardQueue::Review, t + 2);
    review.data.fsrs_stability = Some(12.0);
    review.data.fsrs_difficulty = Some(5.5);
    // Reviewed 4 days and 12.5 hours before the next day starts.
    let next_day_at = col.timing_today().unwrap().next_day_at.0;
    review.data.last_review_time = Some(TimestampSecs(next_day_at - 4 * DAY - 45_000));
    put(&mut col, &review);

    col.set_due_date(&[review.id], "3").unwrap();
    let after = card(&col, review.id);
    assert_eq!((after.due, after.interval), (t + 3, 4 + 3));
    assert_eq!(
        after.data.memory_state(),
        Some(FsrsMemoryState {
            stability: 12.0,
            difficulty: 5.5
        })
    );
    let entry = col.get_revlog_for_card(review.id).unwrap().remove(0);
    assert_eq!(entry.ease_factor, 600);
}

/// Anki `log_scheduled_review` (rslib/src/revlog/mod.rs:162-165): the Manual row's factor is
/// the shifted difficulty × 1000, truncated. Real Anki 26.09.4 at D=3.5 (probe
/// .claude/tmp/RESCHED-FACTOR-TRUNC): 377 (exact 377.78).
#[test]
fn set_due_date_revlog_factor_truncates_difficulty() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let t = today(&col);
    let mut review = add_card(&mut col, CardType::Review, CardQueue::Review, t + 2);
    review.data.fsrs_stability = Some(10.0);
    review.data.fsrs_difficulty = Some(3.5);
    put(&mut col, &review);

    col.set_due_date(&[review.id], "7").unwrap();
    let entry = col.get_revlog_for_card(review.id).unwrap().remove(0);
    assert_eq!(entry.review_kind, RevlogReviewKind::Manual);
    assert_eq!(entry.ease_factor, 377);
}

/// ANALYSIS §17: invalid strings fail before anything is written.
#[test]
fn set_due_date_rejects_invalid_input() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 1);
    let err = col.set_due_date(&[new.id], "soon").unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(card(&col, new.id), new);
    assert!(col.get_revlog_for_card(new.id).unwrap().is_empty());
}

/// ANALYSIS §17, §3.4: forgetting resets a card to new (interval, ease and memory state
/// cleared), restores the remembered position or takes the next one, optionally resets
/// reps/lapses, and logs a Manual row with interval 0 and factor 0.
#[test]
fn forget_cards_resets_to_new() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let t = today(&col);
    let mut remembered = add_card(&mut col, CardType::Review, CardQueue::Review, t + 3);
    remembered.data.original_position = Some(7);
    remembered.data.fsrs_stability = Some(3.0);
    remembered.data.fsrs_difficulty = Some(4.0);
    remembered.flags = 2;
    put(&mut col, &remembered);
    let unknown = add_card(&mut col, CardType::Relearn, CardQueue::DayLearn, t);
    col.transact(Op::UpdateConfig, |col| {
        col.set_config(ConfigKey::NextNewCardPosition, &50u32)
    })
    .unwrap();

    let out = col
        .forget_cards(
            &[remembered.id, unknown.id],
            ForgetOptions {
                restore_position: true,
                reset_counts: false,
            },
        )
        .unwrap();
    assert_eq!((out.output, out.op.clone()), (2, Op::Forget));
    assert_card_changes(&out.changes);
    let a = card(&col, remembered.id);
    assert_eq!(
        (a.ctype, a.queue, a.due),
        (CardType::New, CardQueue::New, 7)
    );
    assert_eq!((a.interval, a.ease_factor), (0, 0));
    assert_eq!((a.reps, a.lapses, a.flags), (5, 2, 2));
    assert_eq!(a.data.original_position, None);
    assert_eq!(a.data.memory_state(), None);
    let b = card(&col, unknown.id);
    assert_eq!((b.queue, b.due), (CardQueue::New, 50));
    assert_eq!(
        col.get_config::<u32>(ConfigKey::NextNewCardPosition)
            .unwrap(),
        Some(51)
    );
    let entry = col.get_revlog_for_card(remembered.id).unwrap().remove(0);
    assert_eq!(entry.review_kind, RevlogReviewKind::Manual);
    assert_eq!(
        (
            entry.button_chosen,
            entry.interval,
            entry.last_interval,
            entry.ease_factor
        ),
        (0, 0, 10, 0)
    );

    // Without restoring, the position is the next one; counts reset on request.
    col.forget_cards(
        &[remembered.id],
        ForgetOptions {
            restore_position: false,
            reset_counts: true,
        },
    )
    .unwrap();
    let a = card(&col, remembered.id);
    assert_eq!((a.due, a.reps, a.lapses), (51, 0, 0));
}

/// Anki's `last_position` wraps a new card's due `as u32` (rslib/src/scheduler/new.rs:31-37)
/// and `schedule_as_new` writes it back `as i32` (:50). 26.09.4 probe, new card due −5:
/// forget(restore) → due −5, nextPos untouched; set_due_date "3" → `{"pos":4294967291}`;
/// forget(restore) again → −5.
#[test]
fn negative_new_due_round_trips_through_last_position() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let new = add_card(&mut col, CardType::New, CardQueue::New, -5);
    col.transact(Op::UpdateConfig, |col| {
        col.set_config(ConfigKey::NextNewCardPosition, &6u32)
    })
    .unwrap();
    let restore = ForgetOptions {
        restore_position: true,
        reset_counts: false,
    };
    col.forget_cards(&[new.id], restore).unwrap();
    assert_eq!(card(&col, new.id).due, -5);
    assert_eq!(
        col.get_config::<u32>(ConfigKey::NextNewCardPosition)
            .unwrap(),
        Some(6)
    );

    col.set_due_date(&[new.id], "3").unwrap();
    assert_eq!(
        card(&col, new.id).data.original_position,
        Some(4_294_967_291)
    );

    col.forget_cards(&[new.id], restore).unwrap();
    let after = card(&col, new.id);
    assert_eq!(
        (after.ctype, after.queue, after.due),
        (CardType::New, CardQueue::New, -5)
    );
}

fn reposition(col: &mut Collection, ids: &[CardId], start: u32, step: u32, shift: bool) -> u32 {
    col.reposition_new_cards(
        ids,
        RepositionOptions {
            start,
            step,
            randomize: false,
            shift_existing: shift,
        },
    )
    .unwrap()
    .output
}

/// ANALYSIS §17: repositioning numbers notes (siblings share a position) in their current
/// order from `start` by `step`; non-new cards are skipped; `shift_existing` moves the other
/// new cards at or after `start` out of the way. Notes are numbered in the SUPPLIED order
/// (first appearance), never by due: spec correction (master-approved, 26.09.4 probe p2.py;
/// anki-ref service/mod.rs:177-195, scheduler/new.rs:136-150). A non-new card still takes a slot.
#[test]
fn reposition_new_cards_numbers_notes_in_supplied_order_and_shares_sibling_positions() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let (_, pair) = add_note_in(
        &mut col,
        DeckId(1),
        &[
            (CardType::New, CardQueue::New, 5),
            (CardType::New, CardQueue::New, 5),
        ],
    );
    let first = add_card(&mut col, CardType::New, CardQueue::New, 3);
    let last = add_card(&mut col, CardType::New, CardQueue::New, 9);
    let review = add_card(&mut col, CardType::Review, CardQueue::Review, 9);
    let bystander = add_card(&mut col, CardType::New, CardQueue::New, 11);
    let below = add_card(&mut col, CardType::New, CardQueue::New, 4);

    let ids = [last.id, pair[0].id, review.id, first.id, pair[1].id];
    let out = col
        .reposition_new_cards(
            &ids,
            RepositionOptions {
                start: 10,
                step: 2,
                randomize: false,
                shift_existing: true,
            },
        )
        .unwrap();
    assert_eq!((out.output, out.op.clone()), (4, Op::RepositionNew));
    assert_card_changes(&out.changes);
    assert_eq!(card(&col, last.id).due, 10);
    assert_eq!(card(&col, pair[0].id).due, 12);
    assert_eq!(card(&col, pair[1].id).due, 12);
    assert_eq!(card(&col, first.id).due, 16);
    assert_eq!(card(&col, review.id).due, 9);
    // Shifted by step × number of ids (2 × 5).
    assert_eq!(card(&col, bystander.id).due, 21);
    assert_eq!(card(&col, below.id).due, 4);

    // Without shifting, other cards stay where they are.
    assert_eq!(reposition(&mut col, &[below.id], 1, 1, false), 1);
    assert_eq!(card(&col, below.id).due, 1);
    assert_eq!(card(&col, bystander.id).due, 21);
}

/// ANALYSIS §17, probe p2.py (26.09.4): ids [n3a,n2a,n1a] whose dues are n3=1,n1=2,n2=3 →
/// n3=1, n2=2, n1=3: the supplied order wins over due.
#[test]
fn reposition_reverse_due_ids_keep_supplied_order() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let n1 = add_card(&mut col, CardType::New, CardQueue::New, 2);
    let n2 = add_card(&mut col, CardType::New, CardQueue::New, 3);
    let n3 = add_card(&mut col, CardType::New, CardQueue::New, 1);
    assert_eq!(reposition(&mut col, &[n3.id, n2.id, n1.id], 1, 1, false), 3);
    assert_eq!(card(&col, n3.id).due, 1);
    assert_eq!(card(&col, n2.id).due, 2);
    assert_eq!(card(&col, n1.id).due, 3);
}

/// Probe p2.py "mixed siblings": [n2a,n1b,n2b,n1a] → n2 cards = start, n1 cards = start+step
/// (notes in order of first appearance; new.rs:136-150), although n1 is due first.
#[test]
fn reposition_mixed_siblings_follow_first_appearance() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let (_, n1) = add_note_in(
        &mut col,
        DeckId(1),
        &[
            (CardType::New, CardQueue::New, 2),
            (CardType::New, CardQueue::New, 2),
        ],
    );
    let (_, n2) = add_note_in(
        &mut col,
        DeckId(1),
        &[
            (CardType::New, CardQueue::New, 3),
            (CardType::New, CardQueue::New, 3),
        ],
    );
    let ids = [n2[0].id, n1[1].id, n2[1].id, n1[0].id];
    assert_eq!(reposition(&mut col, &ids, 5, 3, false), 4);
    assert_eq!(card(&col, n2[0].id).due, 5);
    assert_eq!(card(&col, n2[1].id).due, 5);
    assert_eq!(card(&col, n1[0].id).due, 8);
    assert_eq!(card(&col, n1[1].id).due, 8);
}

/// A non-new card in the middle still consumes a note slot (new.rs:136-150 counts notes).
#[test]
fn reposition_non_new_card_in_the_middle_consumes_a_position() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let a = add_card(&mut col, CardType::New, CardQueue::New, 9);
    let mid = add_card(&mut col, CardType::Review, CardQueue::Review, 4);
    let b = add_card(&mut col, CardType::New, CardQueue::New, 1);
    assert_eq!(reposition(&mut col, &[a.id, mid.id, b.id], 1, 1, false), 2);
    assert_eq!(card(&col, a.id).due, 1);
    assert_eq!(card(&col, mid.id).due, 4);
    assert_eq!(card(&col, b.id).due, 3);
}

/// ANALYSIS §17: randomised repositioning assigns each note one of the same positions.
#[test]
fn reposition_randomized_is_a_permutation() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let cards: Vec<Card> = (0..6)
        .map(|i| add_card(&mut col, CardType::New, CardQueue::New, i))
        .collect();
    let ids: Vec<CardId> = cards.iter().map(|c| c.id).collect();
    let out = col
        .reposition_new_cards(
            &ids,
            RepositionOptions {
                start: 100,
                step: 10,
                randomize: true,
                shift_existing: false,
            },
        )
        .unwrap();
    assert_eq!(out.output, 6);
    let mut dues: Vec<i32> = ids.iter().map(|&id| card(&col, id).due).collect();
    dues.sort_unstable();
    assert_eq!(dues, vec![100, 110, 120, 130, 140, 150]);
}

/// ANALYSIS §10: flags live in the low 3 bits; setting one keeps the other bits and the
/// mtime, marks the card for sync and counts only real changes.
#[test]
fn set_card_flag_sets_low_bits_only() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let mut flagged = add_card(&mut col, CardType::New, CardQueue::New, 1);
    flagged.flags = 0b1000_0011;
    put(&mut col, &flagged);
    let flagged = card(&col, flagged.id);
    let plain = add_card(&mut col, CardType::Review, CardQueue::Review, 1);
    clock.advance_secs(100);

    let out = col
        .set_card_flag(&[flagged.id, plain.id], Flag::Purple)
        .unwrap();
    assert_eq!((out.output, out.op.clone()), (2, Op::SetFlag));
    assert!(out.changes.cards && out.changes.browser_table);
    let after = card(&col, flagged.id);
    assert_eq!(after.flags, 0b1000_0111);
    assert_eq!(after.flag(), Flag::Purple);
    assert_eq!((after.mtime, after.usn), (flagged.mtime, Usn::PENDING));
    assert_eq!(card(&col, plain.id).flag(), Flag::Purple);

    assert_eq!(
        col.set_card_flag(&[flagged.id], Flag::Purple)
            .unwrap()
            .output,
        0
    );
    col.set_card_flag(&[flagged.id], Flag::None).unwrap();
    assert_eq!(card(&col, flagged.id).flags, 0b1000_0000);
}

/// ADR-0003: every op is one undo entry; undo restores the card rows and removes the
/// revlog rows it wrote.
#[test]
fn manual_ops_undo_cleanly() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let t = today(&col);
    let review = add_card(&mut col, CardType::Review, CardQueue::Review, t + 3);
    let new = add_card(&mut col, CardType::New, CardQueue::New, 8);
    let ids = [review.id, new.id];

    col.bury_or_suspend_cards(&ids, BuryOrSuspendMode::Suspend)
        .unwrap();
    let undone = col.undo().unwrap();
    assert_eq!(undone.op, Op::Suspend);
    assert!(undone.changes.cards);
    assert_eq!(card(&col, review.id), review);

    col.set_due_date(&ids, "4!").unwrap();
    col.undo().unwrap();
    assert_eq!(card(&col, review.id), review);
    assert_eq!(card(&col, new.id), new);
    assert!(col.get_revlog_for_card(review.id).unwrap().is_empty());

    col.forget_cards(
        &ids,
        ForgetOptions {
            restore_position: true,
            reset_counts: true,
        },
    )
    .unwrap();
    let next_pos: Option<u32> = col.get_config(ConfigKey::NextNewCardPosition).unwrap();
    col.undo().unwrap();
    assert_eq!(card(&col, review.id), review);
    assert!(col.get_revlog_for_card(review.id).unwrap().is_empty());
    assert_ne!(
        col.get_config::<u32>(ConfigKey::NextNewCardPosition)
            .unwrap(),
        next_pos
    );

    col.reposition_new_cards(
        &[new.id],
        RepositionOptions {
            start: 1,
            step: 1,
            randomize: false,
            shift_existing: true,
        },
    )
    .unwrap();
    col.set_card_flag(&ids, Flag::Red).unwrap();
    assert_eq!(col.undo().unwrap().op, Op::SetFlag);
    assert_eq!(col.undo().unwrap().op, Op::RepositionNew);
    assert_eq!(card(&col, new.id), new);
    assert_eq!(card(&col, review.id), review);
}

/// REPOSITION-WRAP (rslib/src/scheduler/new.rs:66-79; 26.09.4 probe: a filtered new card at
/// odue 1 repositioned to 4294967291 → due −100000 unchanged, odue −5; a suspended new card
/// at due 2 → −4; a plain new card at due 3 → −3, count 3). The position is written `as i32`,
/// a new card in a filtered deck keeps its position in `original_due`, and a suspended new
/// card (type new) moves and is counted.
#[test]
fn reposition_wraps_keeps_filtered_original_due_and_moves_suspended() {
    let clock = FixedClock::at_secs(NOW);
    let mut col = col_at(&clock);
    let mut filtered = add_card(&mut col, CardType::New, CardQueue::New, -100_000);
    filtered.original_deck_id = DeckId(1);
    filtered.original_due = 1;
    put(&mut col, &filtered);
    let suspended = add_card(&mut col, CardType::New, CardQueue::Suspended, 2);
    let plain = add_card(&mut col, CardType::New, CardQueue::New, 3);

    let ids = [filtered.id, suspended.id, plain.id];
    assert_eq!(reposition(&mut col, &ids, 4_294_967_291, 1, false), 3);
    let f = card(&col, filtered.id);
    assert_eq!((f.due, f.original_due), (-100_000, -5));
    assert_eq!(card(&col, suspended.id).due, -4);
    assert_eq!(card(&col, plain.id).due, -3);
}
