//! Rescheduling, per-deck retention and the simulator (P04.04). ANALYSIS §8.3 (RULE).

use super::*;
use crate::cards::CardQueue;
use crate::collection::CollectionBuilder;
use crate::decks::DeckKind;
use crate::ids::{CardId, DeckId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::scheduler::fsrs::retrievability::retrievability_at;
use crate::scheduler::fuzz::FuzzMode;
use crate::time::{FixedClock, TimestampSecs};

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

fn col(fsrs: bool) -> Collection {
    let mut col = CollectionBuilder::in_memory()
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    col.set_bool(BoolKey::Fsrs, fsrs).unwrap();
    col
}

/// A review card in deck 1 with S = `stability`, last reviewed `ago` days ago (lrt), interval
/// `ivl`.
fn add_review_card(col: &mut Collection, stability: f32, ago: i64, ivl: u32) -> CardId {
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
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let mut note = Note {
        notetype_id: nt.id,
        fields: vec!["front".into(), "back".into()],
        ..Note::default()
    };
    let mut card = Card {
        deck_id: DeckId(1),
        ctype: CardType::Review,
        queue: CardQueue::Review,
        interval: ivl,
        due: i32::try_from(today - ago + i64::from(ivl)).unwrap(),
        ease_factor: 2500,
        reps: 3,
        ..Card::default()
    };
    card.data.fsrs_stability = Some(stability);
    card.data.fsrs_difficulty = Some(5.5);
    card.data.fsrs_decay = Some(0.1542);
    card.data.last_review_time = Some(TimestampSecs(NOW - ago * DAY));
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        card.note_id = note.id;
        col.add_card(&mut card)
    })
    .unwrap();
    card.id
}

/// `add_review_card` plus a graded review in the revlog.
fn add_review(col: &mut Collection, stability: f32, ago: i64, ivl: u32) -> CardId {
    let id = add_review_card(col, stability, ago, ivl);
    add_graded_review(col, id, ago);
    id
}

/// A graded review `ago` study days before today (Anki reschedules only cards with a usable
/// revlog item, counting from the last graded review).
fn add_graded_review(col: &mut Collection, card: CardId, ago: i64) {
    let day_start = col.timing_today().unwrap().next_day_at.0 - DAY;
    let mut entry = RevlogEntry {
        id: crate::ids::RevlogId((day_start - ago * DAY + 3_600) * 1000),
        card_id: card,
        button_chosen: 3,
        interval: 5,
        ease_factor: 2500,
        review_kind: RevlogReviewKind::Review,
        ..RevlogEntry::default()
    };
    col.transact(Op::SkipUndo, |col| col.add_revlog_entry(&mut entry))
        .unwrap();
}

fn stored(col: &Collection, id: CardId) -> Card {
    col.get_card(id).unwrap().unwrap()
}

/// ANALYSIS §8.3: rescheduling gives the FSRS interval at the desired retention (I(S, 0.9) =
/// S), due counted from the last review, and writes a Rescheduled (kind 5) revlog row.
#[test]
fn reschedule_writes_interval_due_and_kind_5_revlog() {
    let mut col = col(true);
    let id = add_review(&mut col, 20.0, 3, 5);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 1);
    let card = stored(&col, id);
    assert_eq!(card.interval, 20);
    assert_eq!(i64::from(card.due), today - 3 + 20);
    let revlog = col.get_revlog_for_card(id).unwrap();
    assert_eq!(revlog.len(), 2);
    let row = &revlog[1];
    assert_eq!(row.review_kind, RevlogReviewKind::Rescheduled);
    assert_eq!(row.button_chosen, 0);
    assert_eq!((row.interval, row.last_interval), (20, 5));
    // Real Anki 26.09.4 at D=5.5 (probe .claude/tmp/RESCHED-FACTOR-TRUNC): factor 600.
    assert_eq!(row.ease_factor, 600);
}

/// Anki `log_scheduled_review` (rslib/src/revlog/mod.rs:162-165): the Rescheduled row's factor
/// is `(difficulty_shifted() * 1000.) as u16`, truncated, not rounded. Real Anki 26.09.4 at
/// D=3.5 (probe .claude/tmp/RESCHED-FACTOR-TRUNC): 377 (exact 377.78).
#[test]
fn reschedule_revlog_factor_truncates_difficulty() {
    let mut col = col(true);
    let id = add_review(&mut col, 20.0, 3, 5);
    col.transact(Op::SkipUndo, |col| {
        let mut c = col.get_card(id)?.unwrap();
        c.data.fsrs_difficulty = Some(3.5);
        col.update_card(&c)
    })
    .unwrap();
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    let revlog = col.get_revlog_for_card(id).unwrap();
    let row = &revlog[1];
    assert_eq!(row.review_kind, RevlogReviewKind::Rescheduled);
    assert_eq!(row.ease_factor, 377);
}

/// ANALYSIS §8.3: a deck's desired retention overrides the preset's; the maximum interval
/// caps the result.
#[test]
fn reschedule_uses_deck_retention_and_max_interval() {
    let mut col = col(true);
    let id = add_review(&mut col, 20.0, 0, 5);
    let mut deck = col.get_deck(DeckId(1)).unwrap().unwrap();
    if let DeckKind::Normal(n) = &mut deck.kind {
        n.desired_retention = Some(0.8);
    }
    col.update_deck(deck).unwrap();
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    let fsrs = Fsrs::new(&[]).unwrap();
    let want = fsrs.inner().next_interval(Some(20.0), 0.8, 0).round() as u32;
    assert!(want > 20);
    assert_eq!(stored(&col, id).interval, want);

    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.maximum_review_interval = 10;
    col.update_deck_config(config).unwrap();
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(stored(&col, id).interval, 10);
}

/// FSRS off → nothing is rescheduled.
#[test]
fn reschedule_is_a_no_op_without_fsrs() {
    let mut col = col(false);
    let id = add_review(&mut col, 20.0, 3, 5);
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 0);
    assert_eq!(stored(&col, id).interval, 5);
    assert_eq!(col.get_revlog_for_card(id).unwrap().len(), 1);
}

/// PARITY-FSRS2 (Anki 26.09.4): suspended cards, cards without a revlog item and learning /
/// relearning cards are not rescheduled; buried cards are; the day count comes from the last
/// graded revlog entry, not `lrt`.
#[test]
fn reschedule_skips_suspended_and_historyless_cards() {
    let mut col = col(true);
    let normal = add_review(&mut col, 20.0, 3, 5);
    let suspended = add_review(&mut col, 20.0, 3, 5);
    let buried = add_review(&mut col, 20.0, 3, 5);
    let no_history = add_review_card(&mut col, 20.0, 3, 5);
    col.transact(Op::SkipUndo, |col| {
        let mut c = col.get_card(suspended)?.unwrap();
        c.queue = CardQueue::Suspended;
        col.update_card(&c)?;
        let mut c = col.get_card(buried)?.unwrap();
        c.queue = CardQueue::UserBuried;
        col.update_card(&c)?;
        // The lrt disagrees with the revlog (60 days ago): the revlog wins.
        let mut c = col.get_card(normal)?.unwrap();
        c.data.last_review_time = Some(TimestampSecs(NOW - 60 * DAY));
        col.update_card(&c)
    })
    .unwrap();
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 2);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    assert_eq!(stored(&col, normal).interval, 20);
    assert_eq!(i64::from(stored(&col, normal).due), today - 3 + 20);
    assert_eq!(stored(&col, buried).interval, 20);
    assert_eq!(stored(&col, buried).queue, CardQueue::UserBuried);
    assert_eq!(stored(&col, suspended).interval, 5);
    assert_eq!(stored(&col, no_history).interval, 5);
}

/// The rescheduled interval puts the card's retrievability at the desired retention.
#[test]
fn rescheduled_interval_hits_desired_retention() {
    let mut col = col(true);
    let id = add_review(&mut col, 33.0, 0, 5);
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    let card = stored(&col, id);
    let memory = card.data.memory_state().unwrap();
    let r = retrievability_at(memory, card.interval * 86_400, 0.1542);
    assert!((r - 0.9).abs() < 0.005, "{r}");
}

/// A revlog row `ago` study days before today (`offset_secs` orders rows on the same day).
fn revlog_row(
    card: CardId,
    ago: i64,
    offset_secs: i64,
    button: u8,
    last_interval: i32,
    kind: RevlogReviewKind,
    ease_factor: u32,
) -> RevlogEntry {
    RevlogEntry {
        id: crate::ids::RevlogId((NOW - ago * DAY + offset_secs) * 1000),
        card_id: card,
        button_chosen: button,
        interval: 10,
        last_interval,
        ease_factor,
        review_kind: kind,
        ..RevlogEntry::default()
    }
}

/// Insert `rows` directly (same-day rows are ordered by `offset_secs`).
fn add_rows(col: &mut Collection, rows: Vec<RevlogEntry>) {
    col.transact(Op::SkipUndo, |col| {
        for mut row in rows {
            col.add_revlog_entry(&mut row)?;
        }
        Ok(())
    })
    .unwrap();
}

/// A review card with S = 9.6 (ideal interval at DR 0.9 ≈ 9.6 → rounds to 10), last graded
/// 2 days ago, with `rows` as its revlog. Returns the stored interval after rescheduling.
fn reschedule_with_rows(rows: impl Fn(CardId) -> Vec<RevlogEntry>) -> (u32, i32) {
    let mut col = col(true);
    let id = add_review_card(&mut col, 9.6, 2, 11);
    add_rows(&mut col, rows(id));
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 1);
    let revlog = col.get_revlog_for_card(id).unwrap();
    let last = revlog.last().unwrap();
    assert_eq!(last.review_kind, RevlogReviewKind::Rescheduled);
    (stored(&col, id).interval, last.interval)
}

/// ANALYSIS §8.3 (Anki fsrs/memory_state.rs:197-230): rescheduling fuzzes with minimum
/// `minimum_review_fuzz_interval(ideal, previous_interval, max).max(1)`. Fuzz off, ideal 9.6
/// (round 10), last graded row is Good with lastIvl 11: 10 ≤ 11 ≤ upper(9.6)=12 → minimum 11,
/// so the card gets 11 (and the kind-5 row logs 11). Before the fix: 10.
#[test]
fn reschedule_does_not_fuzz_below_previous_interval() {
    let (ivl, logged) = reschedule_with_rows(|id| {
        vec![revlog_row(id, 2, 0, 3, 11, RevlogReviewKind::Review, 2500)]
    });
    assert_eq!((ivl, logged), (11, 11));
}

/// ANALYSIS §8.3 (memory_state.rs:497-501): an Again answer has no previous interval (button
/// ≤ 1 → None → 0), so the minimum is 1 and the rounded ideal 10 stands.
#[test]
fn reschedule_after_again_has_no_previous_interval() {
    let (ivl, logged) = reschedule_with_rows(|id| {
        vec![
            revlog_row(id, 3, 0, 3, 4, RevlogReviewKind::Review, 2500),
            revlog_row(id, 2, 0, 1, 11, RevlogReviewKind::Review, 2500),
        ]
    });
    assert_eq!((ivl, logged), (10, 10));
}

/// ANALYSIS §8.3 (memory_state.rs:490-506): the previous interval comes from the latest graded
/// row after a reset (Manual, factor 0), not from history before it.
#[test]
fn reschedule_previous_interval_after_reset() {
    let (ivl, logged) = reschedule_with_rows(|id| {
        vec![
            revlog_row(id, 40, 0, 3, 30, RevlogReviewKind::Review, 2500),
            revlog_row(id, 20, 0, 0, 30, RevlogReviewKind::Manual, 0),
            revlog_row(id, 2, 0, 3, 11, RevlogReviewKind::Review, 2500),
        ]
    });
    assert_eq!((ivl, logged), (11, 11));
}

/// ANALYSIS §8.3: port of Anki `get_last_revlog_info`'s `previous_interval`
/// (fsrs/memory_state.rs:479-510): the last rated, non-cram row's lastIvl when its button > 1
/// and lastIvl ≥ 0; a reset clears it; `None` reads as 0.
#[test]
fn previous_interval_mirrors_last_revlog_info() {
    use RevlogReviewKind::{Filtered, Learning, Manual, Rescheduled, Review};
    let c = CardId(1);
    let row = |ago, button, last, kind, ease| revlog_row(c, ago, 0, button, last, kind, ease);
    assert_eq!(previous_interval(&[]), 0);
    // Hard / Good / Easy keep lastIvl.
    for button in [2, 3, 4] {
        assert_eq!(previous_interval(&[row(1, button, 11, Review, 2500)]), 11);
    }
    // Again → None.
    assert_eq!(previous_interval(&[row(1, 1, 11, Review, 2500)]), 0);
    // A negative lastIvl (learning, seconds) → None.
    assert_eq!(previous_interval(&[row(1, 3, -600, Learning, 0)]), 0);
    // The latest rated row wins.
    assert_eq!(
        previous_interval(&[row(3, 3, 7, Review, 2500), row(1, 3, 11, Review, 2500)]),
        11
    );
    assert_eq!(
        previous_interval(&[row(3, 3, 7, Review, 2500), row(1, 1, 11, Review, 2500)]),
        0
    );
    // Unrated rows (rescheduled, set due date) are skipped.
    assert_eq!(
        previous_interval(&[row(3, 3, 7, Review, 2500), row(1, 0, 20, Rescheduled, 2500)]),
        7
    );
    assert_eq!(
        previous_interval(&[row(3, 3, 7, Review, 2500), row(1, 0, 20, Manual, 2500)]),
        7
    );
    // Cram rows (filtered, factor 0) are skipped; an early review (factor ≠ 0) counts.
    assert_eq!(
        previous_interval(&[row(3, 3, 7, Review, 2500), row(1, 3, 20, Filtered, 0)]),
        7
    );
    assert_eq!(
        previous_interval(&[row(3, 3, 7, Review, 2500), row(1, 3, 20, Filtered, 2500)]),
        20
    );
    // A reset (Manual, factor 0) clears it.
    assert_eq!(
        previous_interval(&[row(3, 3, 7, Review, 2500), row(1, 0, 7, Manual, 0)]),
        0
    );
}

/// ANALYSIS §8.3: port of Anki `get_last_revlog_info`'s `last_reviewed_at`
/// (fsrs/memory_state.rs:479-510): the latest graded, non-cram row; unrated, Manual /
/// Rescheduled and cram rows are skipped; a reset clears it.
#[test]
fn last_revlog_info_tracks_last_review() {
    use RevlogReviewKind::{Filtered, Manual, Rescheduled, Review};
    let c = CardId(1);
    let row = |ago, button, kind, ease| revlog_row(c, ago, 0, button, 4, kind, ease);
    let last = |rows: &[RevlogEntry]| last_revlog_info(rows).last_review.map(|e| e.id);
    assert_eq!(last(&[]), None);
    let rows = [row(5, 3, Review, 2500), row(3, 1, Review, 2500)];
    assert_eq!(last(&rows), Some(rows[1].id));
    let rows = [
        row(5, 3, Review, 2500),
        row(4, 0, Rescheduled, 2500),
        row(3, 0, Manual, 2500),
        row(2, 3, Filtered, 0),
    ];
    assert_eq!(last(&rows), Some(rows[0].id));
    // An early review in a rescheduling filtered deck (factor ≠ 0) counts.
    let rows = [row(5, 3, Review, 2500), row(2, 3, Filtered, 2500)];
    assert_eq!(last(&rows), Some(rows[1].id));
    // A reset clears it; a later review sets it again.
    let rows = [row(5, 3, Review, 2500), row(3, 0, Manual, 0)];
    assert_eq!(last(&rows), None);
    let rows = [
        row(5, 3, Review, 2500),
        row(3, 0, Manual, 0),
        row(2, 3, Review, 2500),
    ];
    assert_eq!(last(&rows), Some(rows[2].id));
}

/// ANALYSIS §8.3, §7 (FSRS-RESCHED-SEED): rescheduling seeds fuzz with `card_id + reps − 1`,
/// the seed of the answer that produced the current interval (Anki `get_fuzz_seed(card, true)`,
/// answering/mod.rs:672-682, used by fsrs/memory_state.rs:220,225). Fuzz on, S = 46 (ideal 46
/// days at DR 0.9), reps 3, no previous interval.
#[test]
fn reschedule_fuzz_seed_is_previous_rep() {
    let mut col = CollectionBuilder::in_memory()
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .fuzz(FuzzMode::On)
        .build()
        .unwrap();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    col.set_bool(BoolKey::LoadBalancerEnabled, false).unwrap();
    let id = add_review(&mut col, 46.0, 3, 5);
    let reps = stored(&col, id).reps;
    assert_eq!(reps, 3);
    let max = col
        .get_deck_config(DeckConfigId::DEFAULT)
        .unwrap()
        .unwrap()
        .inner
        .maximum_review_interval;
    let ideal = Fsrs::new(&[])
        .unwrap()
        .inner()
        .next_interval(Some(46.0), 0.9, 0);
    let min = minimum_review_fuzz_interval(ideal, 0, max).max(1);
    let fuzzed = |seed_reps: u32| {
        with_review_fuzz(
            fuzz_factor(fuzz_seed(id, seed_reps, FuzzMode::On)),
            ideal,
            min,
            max,
        )
    };
    let (previous_rep, current_rep) = (fuzzed(reps - 1), fuzzed(reps));
    // Precondition: the two seeds give different intervals, so the test can tell them apart.
    assert_ne!(previous_rep, current_rep, "ideal {ideal}");
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    let card = stored(&col, id);
    assert_eq!(
        (card.interval, i64::from(card.due)),
        (previous_rep, today - 3 + i64::from(previous_rep)),
        "seed reps-1 → {previous_rep}, seed reps → {current_rep}"
    );
}

/// ANALYSIS §8.3 (FSRS-RESCHED-SEED guard): a card whose last relevant row is a reset has no
/// FSRS item, so it is never rescheduled even when a set-due-date row follows (Anki
/// `get_last_revlog_info` clears the last review at a reset, memory_state.rs:488-499, and
/// `reviews_for_fsrs` gives no item, params.rs:427-443).
#[test]
fn reschedule_skips_card_reset_after_last_review() {
    use RevlogReviewKind::{Learning, Manual, Review};
    let mut col = col(true);
    let id = add_review_card(&mut col, 20.0, 18, 4);
    add_rows(
        &mut col,
        vec![
            revlog_row(id, 21, 0, 3, -600, Learning, 0),
            revlog_row(id, 21, 1000, 3, -600, Learning, 2500),
            revlog_row(id, 18, 0, 3, 1, Review, 2500),
            revlog_row(id, 10, 0, 0, 0, Manual, 0),
            revlog_row(id, 5, 0, 0, 0, Manual, 2500),
        ],
    );
    let before = stored(&col, id);
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 0);
    let after = stored(&col, id);
    assert_eq!((after.interval, after.due), (before.interval, before.due));
    let revlog = col.get_revlog_for_card(id).unwrap();
    assert!(
        revlog
            .iter()
            .all(|e| e.review_kind != RevlogReviewKind::Rescheduled),
        "{revlog:?}"
    );
}

/// The simulator returns one finite point per retention; higher retention costs more reviews.
#[test]
fn simulate_workload_points() {
    let mut col = col(true);
    for s in [3.0, 10.0, 30.0] {
        add_review(&mut col, s, 1, 3);
    }
    let request = SimulateWorkloadRequest {
        preset_id: DeckConfigId::DEFAULT,
        params: Vec::new(),
        desired_retentions: vec![0.8, 0.95],
        days_to_simulate: 60,
    };
    let points = col.simulate_workload(request, &JobContext::none()).unwrap();
    assert_eq!(points.len(), 2);
    for p in &points {
        assert!(
            p.reviews_per_day.is_finite() && p.reviews_per_day > 0.0,
            "{p:?}"
        );
        assert!(
            p.minutes_per_day.is_finite() && p.minutes_per_day > 0.0,
            "{p:?}"
        );
        assert!(p.memorized.is_finite() && p.memorized > 0.0, "{p:?}");
    }
    assert!(points[1].reviews_per_day > points[0].reviews_per_day);
}

/// A collection with FSRS, fuzz and the load balancer on (FSRS-RESCHED-LOADBAL-b).
fn balanced_col() -> Collection {
    let mut col = CollectionBuilder::in_memory()
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .fuzz(FuzzMode::On)
        .build()
        .unwrap();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    col.set_bool(BoolKey::LoadBalancerEnabled, true).unwrap();
    col
}

/// `n` review cards of deck 1 due `offset` days from today, with no revlog (so they count in
/// the balancer's due counts but are never rescheduled themselves).
fn add_fillers(col: &mut Collection, offset: i64, n: usize) {
    let mut nt = Notetype {
        name: format!("Filler {offset}"),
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
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    col.transact(Op::SkipUndo, |col| {
        col.add_notetype_inner(&mut nt)?;
        for i in 0..n {
            let mut note = Note {
                notetype_id: nt.id,
                fields: vec![format!("filler {offset} {i}"), "back".into()],
                ..Note::default()
            };
            col.add_note_only(&mut note)?;
            let mut card = Card {
                note_id: note.id,
                deck_id: DeckId(1),
                ctype: CardType::Review,
                queue: CardQueue::Review,
                interval: 10,
                due: i32::try_from(today + offset).unwrap(),
                ease_factor: 2500,
                ..Card::default()
            };
            col.add_card(&mut card)?;
        }
        Ok(())
    })
    .unwrap();
}

/// The reschedule fuzz inputs for a card with S = 46, desired retention 0.9 and no previous
/// interval: (ideal, minimum, maximum).
fn ideal_46(col: &Collection) -> (f32, u32, u32) {
    let max = col
        .get_deck_config(DeckConfigId::DEFAULT)
        .unwrap()
        .unwrap()
        .inner
        .maximum_review_interval;
    let ideal = Fsrs::new(&[])
        .unwrap()
        .inner()
        .next_interval(Some(46.0), 0.9, 0);
    (
        ideal,
        minimum_review_fuzz_interval(ideal, 0, max).max(1),
        max,
    )
}

/// ANALYSIS §8.3, §7 (FSRS-RESCHED-LOADBAL-b; Anki fsrs/memory_state.rs:157-162, 212-237): with
/// the load balancer on, rescheduling takes `Rescheduler::find_interval` seeded with
/// `card_id + reps − 1`. Every candidate day but one is crowded with 20 due review cards: the
/// card lands on the free day, where plain fuzz would not.
#[test]
fn reschedule_load_balancer_sends_card_to_free_day() {
    use crate::scheduler::fuzz::constrained_fuzz_bounds;
    let mut col = balanced_col();
    let id = add_review(&mut col, 46.0, 3, 5);
    let (ideal, min, max) = ideal_46(&col);
    let (lower, upper) = constrained_fuzz_bounds(ideal, min, max);
    let seed = fuzz_seed(id, stored(&col, id).reps - 1, FuzzMode::On);
    let plain = with_review_fuzz(fuzz_factor(seed), ideal, min, max);
    let free = if plain == lower { upper } else { lower };
    assert_ne!(plain, free, "precondition: plain fuzz lands elsewhere");
    for ivl in (lower..=upper).filter(|&d| d != free) {
        add_fillers(&mut col, i64::from(ivl) - 3, 20);
    }
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 1);
    let card = stored(&col, id);
    assert_eq!(
        (card.interval, i64::from(card.due)),
        (free, today - 3 + i64::from(free)),
        "plain fuzz {plain}, range {lower}..={upper}"
    );
}

/// Test (c). ANALYSIS §8.3 (Anki fsrs/memory_state.rs:228-233, rescheduler.rs:80-100): cards
/// are rescheduled one at a time in ascending card id order, and each one's new due updates the
/// balancer's counts before the next card. Two cards with the same memory, both last reviewed 3
/// days ago; the lowest candidate day is free and every other one holds one due review card.
/// Card A (lower id, but the later original due) goes first and takes the free day; card B must
/// see A's new due, so it does not pick the day a stale balancer would. Processing B first
/// would give both cards other days.
#[test]
fn reschedule_load_balancer_sees_earlier_cards_new_due() {
    use crate::scheduler::fuzz::constrained_fuzz_bounds;
    let mut col = balanced_col();
    let a = add_review(&mut col, 46.0, 3, 10);
    let b = add_review(&mut col, 46.0, 3, 5);
    assert!(a < b && stored(&col, a).due > stored(&col, b).due);
    let (ideal, min, max) = ideal_46(&col);
    let (lower, upper) = constrained_fuzz_bounds(ideal, min, max);
    let free = lower;
    for ivl in lower + 1..=upper {
        add_fillers(&mut col, i64::from(ivl) - 3, 1);
    }
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    let seed = |id: CardId| fuzz_seed(id, stored(&col, id).reps - 1, FuzzMode::On);
    let preset = DeckConfigId::DEFAULT;
    // Expected: Anki's sequence through the balancer, A then B.
    let mut balancer = col.rescheduler().unwrap();
    let want_a = balancer
        .find_interval(ideal, min, max, 3, preset, seed(a))
        .unwrap();
    balancer.update_due(stored(&col, a).due, today - 3 + want_a as i32, preset);
    let want_b = balancer
        .find_interval(ideal, min, max, 3, preset, seed(b))
        .unwrap();
    let stale_b = col
        .rescheduler()
        .unwrap()
        .find_interval(ideal, min, max, 3, preset, seed(b))
        .unwrap();
    assert_ne!(
        want_b, stale_b,
        "precondition: a stale balancer gives B another day"
    );
    col.reschedule_cards_on_change(preset, &JobContext::none())
        .unwrap();
    assert_eq!(
        (stored(&col, a).interval, stored(&col, b).interval),
        (want_a, want_b),
        "stale B would be {stale_b}; free day {free}"
    );
    assert_eq!(stored(&col, b).due, today - 3 + want_b as i32);
}

/// Anki fsrs/memory_state.rs:231-235 writes the new due into `original_due` whenever it is
/// non-zero, with no original-deck check. Real Anki 26.09.4 (probes
/// .claude/tmp/SCHED-PLANS-2/p2.py, p2b.py): odue 7 / odid 0 / due 3 keeps due 3 and moves
/// odue to the new due; odue 0 moves due. Anki's day numbers differ (today 0 with history from
/// the wall clock); the shape is what is pinned.
#[test]
fn reschedule_writes_a_set_original_due_without_an_original_deck() {
    let mut col = col(true);
    let id = add_review(&mut col, 20.0, 3, 5);
    let mut card = stored(&col, id);
    card.original_due = 7;
    card.original_deck_id = DeckId(0);
    let due_before = card.due;
    col.transact(Op::SkipUndo, |col| col.update_card(&card))
        .unwrap();
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    let after = stored(&col, id);
    assert_eq!(after.interval, 20);
    assert_eq!(after.due, due_before);
    assert_eq!(i64::from(after.original_due), today - 3 + 20);
}

/// Control for the test above: `original_due` 0 moves `due`.
#[test]
fn reschedule_writes_due_when_original_due_is_zero() {
    let mut col = col(true);
    let id = add_review(&mut col, 20.0, 3, 5);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    let after = stored(&col, id);
    assert_eq!(i64::from(after.due), today - 3 + 20);
    assert_eq!(after.original_due, 0);
}

/// Values no screen offers, as an older or edited collection can hold them, still simulate.
#[test]
fn simulate_workload_with_unusual_values() {
    let request = |params: Vec<f32>| SimulateWorkloadRequest {
        preset_id: DeckConfigId::DEFAULT,
        params,
        desired_retentions: vec![0.7, 0.9],
        days_to_simulate: 365,
    };
    let check = |col: &mut Collection, params: Vec<f32>, case: &str| {
        let points = col
            .simulate_workload(request(params), &JobContext::none())
            .unwrap();
        for p in points {
            assert!(p.memorized.is_finite(), "{case}: {p:?}");
        }
    };

    let mut short = col(true);
    add_review(&mut short, 10.0, 1, 3);
    short
        .storage
        .db()
        .execute(
            "UPDATE deck_config SET config = json_set(config, '$.maximumReviewInterval', 0)",
            [],
        )
        .unwrap();
    check(&mut short, Vec::new(), "no longest interval");

    let mut weights = col(true);
    add_review(&mut weights, 1.0, 1000, 1);
    for i in 0..21 {
        for value in [-1000.0, -0.5, 0.0, 1000.0] {
            let mut params = crate::scheduler::fsrs::DEFAULT_PARAMS.to_vec();
            params[i] = value;
            check(&mut weights, params, &format!("w{i} = {value}"));
        }
    }

    for stability in [-1.0, 0.0, 1e9] {
        let mut memory = col(true);
        add_review(&mut memory, stability, 1, 1);
        check(&mut memory, Vec::new(), &format!("stability {stability}"));
    }
}
